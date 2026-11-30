/**
 * Tone.js 播放引擎（P1：取代 `useScorePlayback.ts` + `ScoreScheduler` + `pianoVoice` + `pianoSamples`）。
 *
 * 链路：
 *   `buildPlaybackPlan()`（纯计算，见 playbackPlan.ts）
 *     → `Tone.Part`（绝对秒数事件表）
 *     → `Tone.Sampler`（Salamander 采样，缺音自动变调）
 *     → `Tone.Volume` → `Tone.Destination`
 *
 * 采样未就绪 / 加载失败时用 `Tone.PolySynth(Tone.Synth)` 兜底（绝不静音）。
 * 调度交给 Tone `Transport`，进度用 50ms 轮询 `transport.seconds` 回写 Vue 状态。
 *
 * 与旧实现的对应关系（听感对齐点）：
 *  - 力度：`velocityToGain()`（旧 `pianoEnvelopePeak` 的曲线，去掉绝对幅度）；
 *  - 断奏 / 踏板 / 延长记号：`playbackDamperSec()`（旧 `pianoDamperTime` 的语义）；
 *  - 和弦：同一 `startSec` 的音在同一 `Part` 时刻触发，天然齐响；
 *  - 停止：`transport.stop()` + `releaseAll()`（不逐个 stop，不会有「咔」）。
 *
 * 本模块只在浏览器侧真正加载 Tone（见 toneClient.ts），SSR 安全。
 */
import type { PlaybackNote, PlaybackPlan } from './playbackPlan';
import { playbackDamperSec, velocityToGain } from './playbackPlan';
import { SALAMANDER_BASE_URL, samplerUrls } from './salamanderSamples';
import { loadTone, type ToneModule } from './toneClient';

/** 播放状态（模块级单例，多个组件看到同一份）。 */
const isPlaying = ref(false);
const positionSec = ref(0);
const currentEventId = ref<string | null>(null);
const activeMeasure = ref<number | null>(null);
/** Salamander 采样是否已全部就绪（false 时走合成器兜底）。 */
const samplesReady = ref(false);
/** 本次播放已经触发过的音符数（诊断 / 自动化验收用）。 */
let triggeredNotes = 0;

type ToneVolume = InstanceType<ToneModule['Volume']>;
type ToneSampler = InstanceType<ToneModule['Sampler']>;
type TonePolySynth = InstanceType<ToneModule['PolySynth']>;
type TonePart = InstanceType<ToneModule['Part']>;
type ToneTransport = ReturnType<ToneModule['getTransport']>;

/** 常驻乐器图（只建一次；停止播放不销毁，避免每次重播都重新解码采样）。 */
interface ToneEngine {
  Tone: ToneModule;
  master: ToneVolume;
  sampler: ToneSampler;
  synth: TonePolySynth;
  transport: ToneTransport;
}

let engine: ToneEngine | null = null;
let enginePromise: Promise<ToneEngine> | null = null;

/** 建（或复用）Tone 乐器图。 */
function ensureEngine(): Promise<ToneEngine> {
  if (engine) return Promise.resolve(engine);
  if (!enginePromise) {
    enginePromise = (async () => {
      const Tone = await loadTone();
      // 母带音量：给复音和留 headroom（旧引擎每音峰值 0.5，10 音和弦会顶到 0 dB）
      const master = new Tone.Volume(-4).toDestination();

      // 兜底合成器：三角波 + 长衰减，尽量接近「击弦」而不是「电子音」
      const synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.004, decay: 1.8, sustain: 0.06, release: 1.1 },
      });
      synth.maxPolyphony = 48;
      synth.volume.value = -6;
      synth.connect(master);

      // 采样器：22 个采样点覆盖 A0–C6，Tone 负责「最近采样 + 变调」
      const sampler = new Tone.Sampler({
        urls: samplerUrls(),
        baseUrl: SALAMANDER_BASE_URL,
        attack: 0.002,
        release: 0.4,
        onload: () => {
          samplesReady.value = true;
        },
        onerror: () => {
          // 采样加载失败就继续用合成器；不抛错、不静音
          samplesReady.value = false;
        },
      });
      sampler.connect(master);

      const transport = Tone.getTransport();
      transport.loop = false;

      engine = { Tone, master, sampler, synth, transport };
      return engine;
    })().catch((error: unknown) => {
      // 加载失败时清掉缓存的 promise，下一次播放可以重试
      enginePromise = null;
      throw error;
    });
  }
  return enginePromise;
}

/** 一次播放的运行期状态。 */
interface ActivePlayback {
  part: TonePart;
  ticker: ReturnType<typeof setInterval>;
  /** 本次播放的起点（秒，相对曲首）。 */
  fromSec: number;
  /** 从起点到曲尾还剩多少秒（用于判断结束）。 */
  remainingSec: number;
  /** 进度指针：最后一个已经「进入播放位置」的音。 */
  cursor: number;
  plan: PlaybackPlan;
}

let active: ActivePlayback | null = null;

/** 触发一个音：采样优先，未就绪时用 PolySynth。 */
function triggerNote(note: PlaybackNote, time: number): void {
  if (!engine) return;
  const durationSec = Math.max(0.03, playbackDamperSec(note));
  const velocity = velocityToGain(note.velocity);
  const pitch = engine.Tone.Frequency(note.midi, 'midi');
  triggeredNotes += 1;
  try {
    if (engine.sampler.loaded) {
      engine.sampler.triggerAttackRelease(pitch, durationSec, time, velocity);
    } else {
      engine.synth.triggerAttackRelease(pitch, durationSec, time, velocity);
    }
  } catch {
    // 单个音触发失败不影响整曲（例如上下文被系统挂起）
  }
}

/**
 * 浏览器端诊断钩子：`window.__ANON_TONE_PLAYBACK__()` 返回当前播放器的内部状态。
 *
 * 只用于验收/自动化（探针脚本用它确认「真的触发了音」而不只是按钮变了），
 * 不参与播放逻辑；同一个页面只装一次。
 */
function installDiagnostics(): void {
  if (typeof window === 'undefined') return;
  const target = window as unknown as { __ANON_TONE_PLAYBACK__?: unknown };
  if (target.__ANON_TONE_PLAYBACK__) return;
  target.__ANON_TONE_PLAYBACK__ = () => ({
    isPlaying: isPlaying.value,
    positionSec: positionSec.value,
    currentEventId: currentEventId.value,
    activeMeasure: activeMeasure.value,
    samplesReady: samplesReady.value,
    samplerLoaded: engine?.sampler.loaded ?? false,
    triggeredNotes,
    transportSeconds: engine ? engine.transport.seconds : -1,
    source: engine ? (engine.sampler.loaded ? 'sampler' : 'synth') : 'none',
  });
}

/** 停止播放并复位高亮。 */
export function stop(): void {
  const current = active;
  active = null;
  if (current) {
    clearInterval(current.ticker);
    try {
      current.part.stop();
      current.part.dispose();
    } catch {
      // Part 已销毁时忽略
    }
    try {
      engine?.transport.stop();
      engine?.transport.cancel(0);
    } catch {
      // transport 已停止时忽略
    }
  }
  if (engine) {
    try {
      engine.synth.releaseAll();
      engine.sampler.releaseAll();
    } catch {
      // 上下文已关闭时忽略
    }
  }
  isPlaying.value = false;
  currentEventId.value = null;
  activeMeasure.value = null;
}

/**
 * 播放一个已构建好的播放计划。
 *
 * @param plan buildPlaybackPlan 的产物
 * @param fromSec 从第几秒开始（默认 0；/score 从当前页第一个小节开始）
 */
export async function play(plan: PlaybackPlan, fromSec = 0): Promise<void> {
  stop();
  if (plan.notes.length === 0) return;

  const start = Math.max(0, Math.min(fromSec, plan.durationSec));
  installDiagnostics();
  triggeredNotes = 0;
  isPlaying.value = true;
  positionSec.value = start;

  try {
    const tone = await ensureEngine();
    // 浏览器要求用户手势后才能出声：play() 由按钮点击触发，这里复位上下文
    await tone.Tone.start();
    // 等待期间用户可能已经点了停止
    if (!isPlaying.value) return;

    const transport = tone.transport;
    transport.stop();
    transport.cancel(0);

    // 只把「还没过去」的音放进 Part，时间相对本次起点（避免依赖 Transport offset 语义）
    const events = plan.notes
      .filter((note) => note.startSec >= start - 1e-6)
      .map((note) => ({ time: Math.max(0, note.startSec - start), note }));
    if (events.length === 0) {
      stop();
      return;
    }

    const part = new tone.Tone.Part<{ time: number; note: PlaybackNote }>((time, value) => {
      triggerNote(value.note, time);
    }, events);
    part.start(0);
    transport.start('+0.05');

    const remainingSec = Math.max(0.1, plan.durationSec - start);
    const cursorBase = plan.notes.findIndex((note) => note.startSec >= start - 1e-6);
    const ticker = setInterval(() => {
      const current = active;
      if (!current) return;
      const elapsed = transport.seconds;
      const position = current.fromSec + elapsed;
      positionSec.value = position;

      // 高亮：推进到「最后一个起点 <= 当前位置」的音
      let index = current.cursor;
      while (index + 1 < current.plan.notes.length && current.plan.notes[index + 1]!.startSec <= position) {
        index += 1;
      }
      if (index !== current.cursor) {
        current.cursor = index;
        const note = current.plan.notes[index];
        currentEventId.value = note?.eventId ?? null;
        activeMeasure.value = note?.measureIndex ?? null;
      }

      if (elapsed >= current.remainingSec + 0.2) stop();
    }, 50);

    active = {
      part,
      ticker,
      fromSec: start,
      remainingSec,
      cursor: cursorBase < 0 ? -1 : cursorBase,
      plan,
    };
  } catch {
    // Tone 加载 / 启动失败：保持静音但不要把 UI 卡在「播放中」
    stop();
  }
}

/**
 * 预加载采样（可选；不调用也会在第一次 play 时加载）。
 *
 * Tone `Sampler` 没有暴露「加载完成」的 Promise，只有 `loaded` 标志和 `onload`
 * 回调，所以这里短轮询等待（默认最多 15 秒）。超时返回 false —— 调用方继续
 * 用合成器兜底即可，不是错误。
 */
export async function preloadSamples(timeoutMs = 15000): Promise<boolean> {
  try {
    const tone = await ensureEngine();
    if (tone.sampler.loaded) return true;
    const started = Date.now();
    while (!tone.sampler.loaded && Date.now() - started < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return tone.sampler.loaded;
  } catch {
    return false;
  }
}

/** 组件用的播放状态与操作。 */
export function useTonePlayback() {
  return {
    isPlaying: readonly(isPlaying),
    positionSec: readonly(positionSec),
    currentEventId: readonly(currentEventId),
    activeMeasure: readonly(activeMeasure),
    samplesReady: readonly(samplesReady),
    play,
    stop,
    preloadSamples,
  };
}
