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
/**
 * 当前时刻「正在发声」的全部谱面事件 id（和弦 / 左右手齐奏会同时有多个）。
 * 播放高亮用它；`currentEventId` 保留给文案 / `activeMeasure` 等单值消费者。
 */
const currentEventIds = ref<string[]>([]);
const activeMeasure = ref<number | null>(null);

/**
 * 播放模式：`once` 播到结尾停止（历史行为）；`loop` 播到结尾从曲首继续，直到手动停止。
 *
 * 状态是模块级单例（和 `isPlaying` 等一样），`/score` 与编辑器看到同一份；
 * 持久化到 localStorage，重启后保持上次选择。
 */
export type PlaybackLoopMode = 'once' | 'loop';

const LOOP_STORAGE_KEY = 'anon:playbackLoop';

/** localStorage 在 SSR / generate 阶段不可用，读写都要判环境。 */
function loadLoopMode(): PlaybackLoopMode {
  if (import.meta.server) return 'once';
  try {
    return localStorage.getItem(LOOP_STORAGE_KEY) === 'loop' ? 'loop' : 'once';
  } catch {
    return 'once';
  }
}

function persistLoopMode(mode: PlaybackLoopMode): void {
  if (import.meta.server) return;
  try {
    localStorage.setItem(LOOP_STORAGE_KEY, mode);
  } catch {
    // 隐私模式 / 配额不足：保持内存状态即可
  }
}

const loopMode = ref<PlaybackLoopMode>(loadLoopMode());

/** 切换播放模式并持久化（UI 在播放中禁用下拉，避免边播边切）。 */
export function setLoopMode(mode: PlaybackLoopMode): void {
  loopMode.value = mode;
  persistLoopMode(mode);
}

/**
 * 采样器 `loaded` 状态的「变化版本号」。
 *
 * Tone 的 `Sampler.loaded` 是普通布尔字段（`get loaded() { return this._buffers.loaded }`），
 * 不是 Vue 响应式对象，`computed` 追不到它。所以每次 onload / onerror / dispose 时
 * 递增这个版本号，让下面的 `samplesReady` 重新读取真实值 —— 只有 `Sampler.loaded`
 * 是真相源，`samplesReady` 永远是它的派生值，不再有两份状态。
 */
const samplerStateVersion = ref(0);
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
/** 引擎「代号」：dispose 后递增，用来识别仍在飞行中的旧初始化。 */
let engineGeneration = 0;

/**
 * 采样器是否真的加载完成（唯一真相源是 Tone 的 `Sampler.loaded`）。
 * 触发路径与对外暴露的 `samplesReady` 都走这里，避免「UI 说就绪、实际走合成器」。
 */
function samplerLoadedNow(): boolean {
  return engine?.sampler.loaded === true;
}

/** 采样器 loaded 可能变化了 —— 让派生的 `samplesReady` 重新读一次。 */
function bumpSamplerState(): void {
  samplerStateVersion.value += 1;
}

/**
 * 对外：Salamander 采样是否已全部就绪（false 时走合成器兜底）。
 * 派生自 `Sampler.loaded` + `samplerStateVersion`，不保存第二份状态。
 */
const samplesReady = computed(() => {
  // 读取版本号建立依赖；真实值仍然来自 Sampler。
  void samplerStateVersion.value;
  return samplerLoadedNow();
});

/** 建（或复用）Tone 乐器图。 */
function ensureEngine(): Promise<ToneEngine> {
  if (engine) return Promise.resolve(engine);
  if (!enginePromise) {
    const generation = engineGeneration;
    enginePromise = (async () => {
      const Tone = await loadTone();
      // 母带音量：给复音和留 headroom（旧引擎每音峰值 0.5，10 音和弦会顶到 0 dB）
      const master = new Tone.Volume(-4).toDestination();

      // 兜底合成器：三角波 + 长衰减，尽量接近「击弦」而不是「电子音」
      const synth = new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.004, decay: 1.8, sustain: 0.06, release: 1.1 }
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
          // 采样加载完成：真相源是 sampler.loaded，这里只通知派生值重读
          bumpSamplerState();
        },
        onerror: () => {
          // 采样加载失败就继续用合成器；不抛错、不静音
          bumpSamplerState();
        }
      });
      sampler.connect(master);

      const transport = Tone.getTransport();
      transport.loop = false;

      // 初始化期间可能已经被 dispose（组件卸载 / HMR）：扔掉刚建好的节点，别复活引擎
      if (generation !== engineGeneration) {
        try {
          sampler.dispose();
          synth.dispose();
          master.dispose();
        } catch {
          // 上下文已关闭时忽略
        }
        throw new Error('tone engine was disposed during initialization');
      }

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

/**
 * 释放常驻乐器图（`Sampler` 的采样缓冲、`PolySynth`、母带 `Volume` 节点）。
 *
 * 由 `useTonePlayback()` 的 scope 销毁时自动调用（引用计数归零），也可以手动调用。
 * `Transport` 是 Tone 的全局单例，不能 dispose，只清空排程。
 * 下一次 `play()` 会重新 `ensureEngine()`，所以释放不影响再次播放。
 */
export function disposeEngine(): void {
  const current = engine;
  if (!current) {
    // 连初始化都没完成：仍要作废在飞的那次初始化
    engineGeneration += 1;
    enginePromise = null;
    return;
  }
  // 先停播放（清理 Part / ticker / 排程），再拆节点
  stop();
  engine = null;
  engineGeneration += 1;
  enginePromise = null;
  bumpSamplerState();
  try {
    current.sampler.dispose();
  } catch {
    // 上下文已关闭时忽略
  }
  try {
    current.synth.dispose();
  } catch {
    // 上下文已关闭时忽略
  }
  try {
    current.master.dispose();
  } catch {
    // 上下文已关闭时忽略
  }
  try {
    current.transport.cancel();
  } catch {
    // transport 已不可用时忽略
  }
}

/** 当前有多少个 composable scope 正在使用这个模块级引擎。 */
let engineUsers = 0;

/**
 * 把一个 scope 挂到引擎生命周期上：scope 销毁时释放引擎。
 *
 * 模块级单例被多个组件共享，所以用引用计数：最后一个使用者离开时才 dispose，
 * 避免 A 组件卸载把 B 组件的播放一起掐掉。没有活跃 scope（脚本 / 探针 / SSR
 * 之外的一次性调用）时不计入，由调用方自己负责。
 */
function retainEngine(): void {
  if (!getCurrentScope()) return;
  engineUsers += 1;
  onScopeDispose(() => {
    engineUsers = Math.max(0, engineUsers - 1);
    if (engineUsers === 0) disposeEngine();
  });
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
  /** 本次播放是否为循环模式（循环时 transport 位置 = 曲内绝对秒数）。 */
  loop: boolean;
  /** 上一 tick 的曲内位置，用于识别循环回卷（位置倒退）。 */
  lastPosition: number;
  plan: PlaybackPlan;
}

let active: ActivePlayback | null = null;

/** 触发一个音：采样优先，未就绪时用 PolySynth。 */
function triggerNote(note: PlaybackNote, time: number): void {
  if (!engine) return;
  const durationSec = Math.max(0.03, playbackDamperSec(note));
  const velocity = velocityToGain(note.velocity);
  const pitch = engine.Tone.Frequency(note.midi, 'midi');
  try {
    if (samplerLoadedNow()) {
      engine.sampler.triggerAttackRelease(pitch, durationSec, time, velocity);
    } else {
      engine.synth.triggerAttackRelease(pitch, durationSec, time, velocity);
    }
    // 只有真的触发成功才计数（抛错被 catch 时不能虚报）
    triggeredNotes += 1;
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
    currentEventIds: currentEventIds.value,
    activeMeasure: activeMeasure.value,
    samplesReady: samplesReady.value,
    samplerLoaded: samplerLoadedNow(),
    triggeredNotes,
    loopMode: loopMode.value,
    transportSeconds: engine ? engine.transport.seconds : -1,
    source: engine ? (samplerLoadedNow() ? 'sampler' : 'synth') : 'none'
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
      // 清掉循环设置：Transport 是全局单例，不止本模块在用（编辑器预览共用）
      // 注意：可选链不能作为赋值目标，必须先判空再写 loop。
      if (engine) engine.transport.loop = false;
      // cancel() 不带参数 = 从当前位置清空全部排程（不依赖「0 在过去」的隐含行为）
      engine?.transport.cancel();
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
  currentEventIds.value = [];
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
    // 同上：cancel() 清空历史排程，而不是靠 cancel(0) 的「0 已在过去」语义
    transport.cancel();

    // 循环模式：直接用 Tone Transport 的循环区间（全曲 0 → durationSec），
    // Part 事件挂在 transport 时间轴上，回卷时会自然重放，无需自造重启逻辑。
    const loop = loopMode.value === 'loop';
    transport.loop = loop;
    if (loop) {
      // 「从头循环」：循环区间总是整曲，从 fromSec 起播时先播到结尾再回到 0
      transport.loopStart = 0;
      transport.loopEnd = Math.max(0.1, plan.durationSec);
    }

    // 单次：只把「还没过去」的音放进 Part，时间相对本次起点（避免依赖 Transport offset 语义）
    // 循环：放全曲事件并用 Transport offset 从起点开始，回卷后才能从曲首重放
    const events = loop
      ? plan.notes.map(note => ({ time: note.startSec, note }))
      : plan.notes
          .filter(note => note.startSec >= start - 1e-6)
          .map(note => ({ time: Math.max(0, note.startSec - start), note }));
    if (events.length === 0) {
      stop();
      return;
    }

    const part = new tone.Tone.Part<{ time: number; note: PlaybackNote }>((time, value) => {
      triggerNote(value.note, time);
    }, events);
    part.start(0);
    transport.start('+0.05', loop ? start : 0);

    const remainingSec = Math.max(0.1, plan.durationSec - start);
    const cursorBase = plan.notes.findIndex(note => note.startSec >= start - 1e-6);
    const ticker = setInterval(() => {
      const current = active;
      if (!current) return;
      const elapsed = transport.seconds;
      // 循环模式下 transport 从起点开始计时（含 offset），位置即曲内绝对秒数
      const position = current.loop ? elapsed : current.fromSec + elapsed;
      positionSec.value = position;

      // 循环回卷：位置倒退说明已回到曲首，高亮指针复位（下一轮从头高亮）
      if (current.loop && position + 1e-3 < current.lastPosition) {
        current.cursor = -1;
        currentEventId.value = null;
        activeMeasure.value = null;
      }
      current.lastPosition = position;

      // 高亮：当前时刻正在发声的全部事件（和弦的多个音指向同一 eventId，去重）
      // plan.notes 已按 startSec 升序；O(n) 每 tick（n≈2.4k，20 tick/s）足够快。
      const activeIds: string[] = [];
      const seenEvents = new Set<string>();
      for (const note of current.plan.notes) {
        if (note.startSec > position) break;
        if (position < note.startSec + note.durationSec && !seenEvents.has(note.eventId)) {
          seenEvents.add(note.eventId);
          activeIds.push(note.eventId);
        }
      }
      // 只在集合真的变化时写入，避免空转重绘（但仍保证停止/换音时正确回落）
      const previousIds = currentEventIds.value;
      if (previousIds.length !== activeIds.length || activeIds.some((id, index) => id !== previousIds[index])) {
        currentEventIds.value = activeIds;
      }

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

      // 循环模式由 Transport 回卷接管，永不自然结束；单次播到结尾停
      if (!current.loop && elapsed >= current.remainingSec + 0.2) stop();
    }, 50);

    active = {
      part,
      ticker,
      fromSec: start,
      remainingSec,
      cursor: cursorBase < 0 ? -1 : cursorBase,
      loop,
      lastPosition: start,
      plan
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
    await ensureEngine();
    if (samplerLoadedNow()) return true;
    const started = Date.now();
    while (!samplerLoadedNow() && Date.now() - started < timeoutMs) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    // 轮询期间 loaded 可能已经变了：通知派生值重读
    bumpSamplerState();
    return samplerLoadedNow();
  } catch {
    return false;
  }
}

/** 组件用的播放状态与操作。 */
export function useTonePlayback() {
  // 把模块级引擎挂到当前 scope：最后一个使用者销毁时自动释放 AudioContext 节点
  retainEngine();
  return {
    isPlaying: readonly(isPlaying),
    positionSec: readonly(positionSec),
    currentEventId: readonly(currentEventId),
    currentEventIds: readonly(currentEventIds),
    activeMeasure: readonly(activeMeasure),
    samplesReady: readonly(samplesReady),
    loopMode: readonly(loopMode),
    setLoopMode,
    play,
    stop,
    preloadSamples,
    disposeEngine
  };
}
