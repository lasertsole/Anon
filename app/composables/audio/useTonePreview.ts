/**
 * 编辑器预览音（P1：取代 `usePianoPlayer.ts`）。
 *
 * 两个用途共用一个 `Tone.Synth` 单音：
 *  1) `playNote()`：键盘按键 / 点击谱面音符 / 新增音符的即时发声；
 *  2) `play()`：编辑器里示例旋律（`ScoreNote[]` + 反复记号）的试听。
 *
 * 与旧实现保持一致的对外契约（5 个使用点只改 import 路径）：
 *  - 具名导出 `playNote` / `play` / `stop`；
 *  - `useTonePreview()` 返回 `{ isPlaying, currentNoteId, lastPlayedMidi, play, stop, playNote }`。
 *
 * 反复记号仍然交给 `buildPlaybackOrder()`（数据层）；延音线合并逻辑原样保留：
 * 播放顺序里紧邻、同音高、前一个带 tieToNext 时只击弦一次、时值相加。
 */
import { readonly, ref } from 'vue';
import { DURATION_BEATS, type NoteDuration, type RepeatMark, type ScoreNote } from '../score.ts';
import { buildPreviewTimeline, DEFAULT_PREVIEW_BPM, type PreviewEvent } from './previewTimeline.ts';
import { loadTone, type ToneModule } from './toneClient.ts';
import { buildDrumPreviewEvents, drumPreviewDuration } from '../drum/drumPlayback.ts';
import { DRUM_MIDI, type DrumKind, type DrumScore } from '../drum/drumModel.ts';
import { createDrumKit, type DrumKit } from './drumVoices.ts';
import {
  BASS_BASE_URL,
  BASS_SAMPLE_FILES,
  GUITAR_BASE_URL,
  GUITAR_SAMPLE_FILES,
  instrumentSamplerUrls
} from './instrumentSamples.ts';

/** 预览音量（0..1 的 Tone velocity）。 */
const PREVIEW_VELOCITY = 0.72;
/** 预览旋律的默认速度（编辑器 BPM 由调用方传入）。 */
const DEFAULT_BPM = DEFAULT_PREVIEW_BPM;

/**
 * 预览音色：钢琴（三角波）/ 吉他（原声吉他采样）/ 贝斯（电贝斯采样）/ 鼓（原声鼓采样）/ 人声（合成近似）。
 *
 * 五者共用同一条排程（`playPreviewEvents`），区别只在「事件里的 midi 喂给谁」。
 * 吉他 / 贝斯 / 鼓都优先用本地采样，缺文件时回退合成器；人声没有采样，用带
 * 轻微颤音的正弦复音近似，绝不静音。
 */
export type PreviewVoiceName = 'synth' | 'guitar' | 'bass' | 'drum' | 'vocal';

const isPlaying = ref<boolean>(false);
const currentNoteId = ref<string | null>(null);
/** 最近一次发声的 MIDI（键盘弹奏/播放共用），供 UI 显示音名。 */
const lastPlayedMidi = ref<number | null>(null);

/**
 * 预览播放模式：`once` 播到结尾停止（历史行为）；`loop` 播到结尾从头继续。
 * 与 `useTonePlayback` 各自持一份（编辑器预览与 /score 是不同场景），
 * 但共用同一个 localStorage key，重启后两处都记得上次选择。
 */
export type PreviewLoopMode = 'once' | 'loop';

const LOOP_STORAGE_KEY = 'anon:playbackLoop';

/** localStorage 在 SSR / generate 阶段不可用，读写都要判环境。 */
function loadLoopMode(): PreviewLoopMode {
  if (import.meta.server) return 'once';
  try {
    return localStorage.getItem(LOOP_STORAGE_KEY) === 'loop' ? 'loop' : 'once';
  } catch {
    return 'once';
  }
}

function persistLoopMode(mode: PreviewLoopMode): void {
  if (import.meta.server) return;
  try {
    localStorage.setItem(LOOP_STORAGE_KEY, mode);
  } catch {
    // 隐私模式 / 配额不足：保持内存状态即可
  }
}

const loopMode = ref<PreviewLoopMode>(loadLoopMode());

/** 切换预览播放模式并持久化（UI 在播放中禁用下拉，避免边播边切）。 */
export function setLoopMode(mode: PreviewLoopMode): void {
  loopMode.value = mode;
  persistLoopMode(mode);
}

type ToneSynth = InstanceType<ToneModule['Synth']>;
type ToneMonoSynth = InstanceType<ToneModule['MonoSynth']>;
type TonePart = InstanceType<ToneModule['Part']>;
type ToneTransport = ReturnType<ToneModule['getTransport']>;

let synth: ToneSynth | null = null;
let synthPromise: Promise<{ Tone: ToneModule; synth: ToneSynth }> | null = null;
/** 与 synth 配对的 Tone 模块（避免每次触发都 await）。和 `synth` 同时建立、同时释放。 */
let synthTone: ToneModule | null = null;

/** 常驻附加声部（吉他 / 贝斯的采样声部 + 人声合成声部），统一在 disposePreviewSynth 里释放。 */
const sampledVoices: PreviewVoice[] = [];
let guitarPromise: Promise<PreviewVoice> | null = null;
let bassPromise: Promise<PreviewVoice> | null = null;
let vocalPromise: Promise<PreviewVoice> | null = null;

/** 鼓组（原声采样优先，失败回退合成）：按需懒建。 */
let drumKit: DrumKit | null = null;
let drumPromise: Promise<{ Tone: ToneModule; kit: DrumKit }> | null = null;
let drumTone: ToneModule | null = null;

/** 合成器「代号」：dispose 后递增，用来识别仍在飞行中的旧初始化。 */
let synthGeneration = 0;

/** 懒建单音合成器（只建一次，停止播放不销毁）。 */
function ensureSynth(): Promise<{ Tone: ToneModule; synth: ToneSynth }> {
  if (synth && synthTone) return Promise.resolve({ Tone: synthTone, synth });
  if (!synthPromise) {
    const generation = synthGeneration;
    synthPromise = (async () => {
      const Tone = await loadTone();
      const created = new Tone.Synth({
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.004, decay: 0.7, sustain: 0.06, release: 0.8 }
      });
      created.volume.value = -6;
      created.toDestination();
      // 初始化期间可能已经被 dispose（组件卸载 / HMR）：扔掉刚建好的节点
      if (generation !== synthGeneration) {
        try {
          created.dispose();
        } catch {
          // 上下文已关闭时忽略
        }
        throw new Error('tone preview synth was disposed during initialization');
      }
      synth = created;
      synthTone = Tone;
      return { Tone, synth: created };
    })().catch((error: unknown) => {
      synthPromise = null;
      throw error;
    });
  }
  return synthPromise;
}

type ToneSampler = InstanceType<ToneModule['Sampler']>;
type TonePolySynth = InstanceType<ToneModule['PolySynth']>;

/** 采样加载失败时使用的合成兜底声部。 */
interface FallbackVoice {
  trigger(event: PreviewEvent, time?: number, velocity?: number): void;
  release(): void;
  dispose(): void;
}

/** 吉他兜底：轻拨弦包络的复音三角波（采样未就绪时才听到）。 */
function makeGuitarFallback(Tone: ToneModule): FallbackVoice {
  const node: TonePolySynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'triangle' },
    envelope: { attack: 0.002, decay: 0.55, sustain: 0.05, release: 0.45 }
  });
  node.volume.value = -7;
  node.toDestination();
  return {
    trigger(event, time, velocity = PREVIEW_VELOCITY) {
      node.triggerAttackRelease(Tone.Frequency(event.midi, 'midi'), event.durationSec, time, velocity);
    },
    release() {
      node.releaseAll();
    },
    dispose() {
      node.dispose();
    }
  };
}

/** 贝斯兜底：经典锯齿 + 低通合成贝斯（采样未就绪时才听到）。 */
function makeBassFallback(Tone: ToneModule): FallbackVoice {
  const node: ToneMonoSynth = new Tone.MonoSynth({
    oscillator: { type: 'sawtooth' },
    filter: { type: 'lowpass', Q: 1, rolloff: -24 },
    filterEnvelope: {
      attack: 0.005,
      decay: 0.18,
      sustain: 0.35,
      release: 0.4,
      baseFrequency: 110,
      octaves: 2.4
    },
    envelope: { attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.25 }
  });
  node.volume.value = -8;
  node.toDestination();
  return {
    trigger(event, time, velocity = PREVIEW_VELOCITY) {
      node.triggerAttackRelease(Tone.Frequency(event.midi, 'midi'), event.durationSec, time, velocity);
    },
    release() {
      node.triggerRelease();
    },
    dispose() {
      node.dispose();
    }
  };
}

/** 采样优先、合成兜底的声部；加载失败只降级，绝不静音。 */
async function createSampledVoice(
  Tone: ToneModule,
  urls: Record<string, string>,
  baseUrl: string,
  fallback: FallbackVoice
): Promise<PreviewVoice> {
  let sampler: ToneSampler | null = null;
  try {
    sampler = await new Promise<ToneSampler>((resolve, reject) => {
      const created: ToneSampler = new Tone.Sampler({
        urls,
        baseUrl,
        onload: () => resolve(created),
        onerror: (error: Error) => reject(error)
      });
      // 缓存命中时 onload 可能已经同步触发
      if (created.loaded) resolve(created);
    });
    sampler.toDestination();
  } catch {
    try {
      sampler?.dispose();
    } catch {
      // 上下文已关闭时忽略
    }
    sampler = null;
  }

  const voice: PreviewVoice = {
    Tone,
    trigger(event, time, velocity = PREVIEW_VELOCITY) {
      try {
        if (sampler) {
          sampler.triggerAttackRelease(Tone.Frequency(event.midi, 'midi'), event.durationSec, time, velocity);
          return;
        }
      } catch {
        // 采样触发失败（上下文挂起 / 缓冲失效）时改用兜底
      }
      fallback.trigger(event, time, velocity);
    },
    release: fallback.release,
    dispose() {
      try {
        sampler?.dispose();
      } catch {
        // 上下文已关闭时忽略
      }
      fallback.dispose();
    }
  };
  sampledVoices.push(voice);
  return voice;
}

function disposeSampledVoice(voice: PreviewVoice): void {
  const index = sampledVoices.indexOf(voice);
  if (index >= 0) sampledVoices.splice(index, 1);
  try {
    voice.dispose?.();
  } catch {
    // 上下文已关闭时忽略
  }
}

/** 懒建原声吉他采样声部（只建一次，停止播放不销毁）。 */
function ensureGuitar(): Promise<PreviewVoice> {
  if (!guitarPromise) {
    const generation = synthGeneration;
    guitarPromise = (async () => {
      const Tone = await loadTone();
      const voice = await createSampledVoice(
        Tone,
        instrumentSamplerUrls(GUITAR_SAMPLE_FILES),
        GUITAR_BASE_URL,
        makeGuitarFallback(Tone)
      );
      if (generation !== synthGeneration) {
        disposeSampledVoice(voice);
        throw new Error('tone guitar voice was disposed during initialization');
      }
      return voice;
    })().catch((error: unknown) => {
      guitarPromise = null;
      throw error;
    });
  }
  return guitarPromise;
}

/** 懒建电贝斯采样声部（只建一次，停止播放不销毁）。 */
function ensureBass(): Promise<PreviewVoice> {
  if (!bassPromise) {
    const generation = synthGeneration;
    bassPromise = (async () => {
      const Tone = await loadTone();
      const voice = await createSampledVoice(
        Tone,
        instrumentSamplerUrls(BASS_SAMPLE_FILES),
        BASS_BASE_URL,
        makeBassFallback(Tone)
      );
      if (generation !== synthGeneration) {
        disposeSampledVoice(voice);
        throw new Error('tone bass voice was disposed during initialization');
      }
      return voice;
    })().catch((error: unknown) => {
      bassPromise = null;
      throw error;
    });
  }
  return bassPromise;
}

/**
 * 人声近似：柔和的正弦复音 + 5Hz 轻微颤音。
 *
 * 仓库里没有人声采样源，所以这是「听得出旋律线」的占位音色，不冒充真实演唱。
 * 手指弹琴的 attack 太硬，这里用更慢的起音 / 更高的 sustain 贴近持续唱音。
 */
function makeVocalVoice(Tone: ToneModule): PreviewVoice {
  const node: TonePolySynth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: 'sine' },
    envelope: { attack: 0.06, decay: 0.18, sustain: 0.75, release: 0.35 }
  });
  const vibrato = new Tone.Vibrato({ frequency: 5.2, depth: 0.06 });
  node.volume.value = -5;
  node.connect(vibrato);
  vibrato.toDestination();
  return {
    Tone,
    trigger(event, time, velocity = PREVIEW_VELOCITY) {
      node.triggerAttackRelease(Tone.Frequency(event.midi, 'midi').toFrequency(), event.durationSec, time, velocity);
    },
    release() {
      node.releaseAll();
    },
    dispose() {
      node.dispose();
      vibrato.dispose();
    }
  };
}

/** 懒建人声近似音色（只建一次，停止播放不销毁）。 */
function ensureVocal(): Promise<PreviewVoice> {
  if (!vocalPromise) {
    const generation = synthGeneration;
    vocalPromise = (async () => {
      const Tone = await loadTone();
      const voice = makeVocalVoice(Tone);
      if (generation !== synthGeneration) {
        voice.dispose?.();
        throw new Error('tone vocal voice was disposed during initialization');
      }
      sampledVoices.push(voice);
      return voice;
    })().catch((error: unknown) => {
      vocalPromise = null;
      throw error;
    });
  }
  return vocalPromise;
}

/** 懒建鼓组（只建一次，停止播放不销毁）。 */
function ensureDrumKit(): Promise<{ Tone: ToneModule; kit: DrumKit }> {
  if (drumKit && drumTone) return Promise.resolve({ Tone: drumTone, kit: drumKit });
  if (!drumPromise) {
    const generation = synthGeneration;
    drumPromise = (async () => {
      const Tone = await loadTone();
      const kit = await createDrumKit(Tone);
      if (generation !== synthGeneration) {
        try {
          kit.dispose();
        } catch {
          // 上下文已关闭时忽略
        }
        throw new Error('tone drum kit was disposed during initialization');
      }
      drumKit = kit;
      drumTone = Tone;
      return { Tone, kit };
    })().catch((error: unknown) => {
      drumPromise = null;
      throw error;
    });
  }
  return drumPromise;
}

/**
 * 释放常驻预览合成器（`Tone.Synth` 节点及其到 Destination 的连接）。
 *
 * 由 `useTonePreview()` 的 scope 销毁时自动调用（引用计数归零），也可以手动调用。
 * 下一次 `playNote()` / `play()` 会重新 `ensureSynth()`，不影响再次发声。
 */
export function disposePreviewSynth(): void {
  const current = synth;
  const currentKit = drumKit;
  const currentVoices = [...sampledVoices];
  // 先停播放（清理 Part / ticker），再拆节点
  stop();
  synth = null;
  synthTone = null;
  drumKit = null;
  drumTone = null;
  sampledVoices.length = 0;
  synthGeneration += 1;
  synthPromise = null;
  guitarPromise = null;
  bassPromise = null;
  vocalPromise = null;
  drumPromise = null;
  if (current) {
    try {
      current.dispose();
    } catch {
      // 上下文已关闭时忽略
    }
  }
  for (const voice of currentVoices) {
    try {
      voice.dispose?.();
    } catch {
      // 上下文已关闭时忽略
    }
  }
  if (currentKit) {
    try {
      currentKit.dispose();
    } catch {
      // 上下文已关闭时忽略
    }
  }
}

/** 当前有多少个 composable scope 正在使用这个模块级合成器。 */
let previewUsers = 0;

/** 把一个 scope 挂到合成器生命周期上：最后一个使用者销毁时释放。 */
function retainSynth(): void {
  if (!getCurrentScope()) return;
  previewUsers += 1;
  onScopeDispose(() => {
    previewUsers = Math.max(0, previewUsers - 1);
    if (previewUsers === 0) disposePreviewSynth();
  });
}

/** 一次预览旋律播放的运行期状态。 */
interface ActivePreview {
  part: TonePart;
  transport: ToneTransport;
  ticker: ReturnType<typeof setInterval>;
  timeline: PreviewEvent[];
  totalSec: number;
  cursor: number;
  /** 本次播放是否为循环模式（循环时 transport 会回卷，永不自然结束）。 */
  loop: boolean;
  /** 上一 tick 的 transport 位置，用于识别循环回卷（位置倒退）。 */
  lastElapsed: number;
}

/** 当前正在进行的预览播放（无播放时为 null）。 */
let active: ActivePreview | null = null;
/** 已经发声的次数（诊断 / 自动化验收用）。 */
let previewVoices = 0;
/** 最近一次停止的原因（诊断用）。 */
let lastStopReason = 'none';
/** 预览引擎最近一次异常（诊断用）。 */
let lastError = '';

/**
 * 浏览器端诊断钩子：`window.__ANON_TONE_PREVIEW__()` 返回预览引擎状态。
 * 只用于验收/自动化，不参与播放逻辑。
 */
function installDiagnostics(): void {
  if (typeof window === 'undefined') return;
  const target = window as unknown as { __ANON_TONE_PREVIEW__?: unknown };
  if (target.__ANON_TONE_PREVIEW__) return;
  target.__ANON_TONE_PREVIEW__ = () => ({
    isPlaying: isPlaying.value,
    currentNoteId: currentNoteId.value,
    lastPlayedMidi: lastPlayedMidi.value,
    previewVoices,
    hasSynth: synth !== null,
    lastStopReason,
    lastError,
    loopMode: loopMode.value,
    transportSeconds: active ? active.transport.seconds : -1,
    totalSec: active ? active.totalSec : -1
  });
}

/**
 * 即时弹奏单个音符（键盘/拖动/点击触发）。
 * 不会打断正在进行的序列播放调度（Tone 的触发是排到时间轴上的）。
 *
 * @param midi MIDI 音高
 * @param duration 时值（只决定试听长度）
 * @param voice 音色：`'synth'`（钢琴，默认）/ `'guitar'` / `'bass'`
 * @param velocity 力度（0..1 的 Tone velocity）；省略时用试听默认值
 * @param durationSec 直接给时长（秒，总谱齐奏用真实时值）；省略时按 `duration` 换算
 */
export function playNote(
  midi: number,
  duration: NoteDuration = 'quarter',
  voice: Exclude<PreviewVoiceName, 'drum'> = 'synth',
  velocity = PREVIEW_VELOCITY,
  durationSec?: number
): void {
  installDiagnostics();
  lastPlayedMidi.value = midi;
  const beats = DURATION_BEATS[duration] ?? DURATION_BEATS.quarter;
  const seconds =
    durationSec !== undefined && Number.isFinite(durationSec)
      ? Math.max(0.05, durationSec)
      : Math.max(0.25, Math.min(beats * (60 / DEFAULT_BPM), 1.2));
  const gain = Math.max(0.01, Math.min(1, velocity));
  void (async () => {
    try {
      const player = await ensureVoice(voice);
      await player.Tone.start();
      player.trigger({ time: 0, midi, durationSec: seconds, noteId: '' }, undefined, gain);
      // 只有真的发声成功才计数
      previewVoices += 1;
    } catch {
      // 音频上下文不可用时静默降级（不阻断谱面编辑）
    }
  })();
}

/** 即时敲一下某件鼓（编辑器鼓视图点格子 / 试听）。 */
export function playDrumHit(drum: DrumKind, velocity = 0.9): void {
  installDiagnostics();
  lastPlayedMidi.value = DRUM_MIDI[drum];
  void (async () => {
    try {
      const { Tone, kit } = await ensureDrumKit();
      await Tone.start();
      kit.trigger(DRUM_MIDI[drum], undefined, velocity);
      previewVoices += 1;
    } catch {
      // 音频上下文不可用时静默降级
    }
  })();
}

/** 停止播放并复位状态。 */
export function stop(reason = 'manual'): void {
  if (isPlaying.value) lastStopReason = reason;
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
      current.transport.stop();
      // 清掉循环设置：Transport 是全局单例，不止本模块在用（/score 播放共用）
      current.transport.loop = false;
      // cancel() 不带参数 = 清空全部排程（与 useTonePlayback 一致，不依赖 cancel(0) 的隐含语义）
      current.transport.cancel();
    } catch {
      // transport 已停止时忽略
    }
  }
  if (synth) {
    try {
      synth.releaseAll();
    } catch {
      // 上下文已关闭时忽略
    }
  }
  for (const voice of sampledVoices) {
    try {
      voice.release?.();
    } catch {
      // 上下文已关闭时忽略
    }
  }
  if (drumKit) {
    try {
      drumKit.releaseAll();
    } catch {
      // 上下文已关闭时忽略
    }
  }
  isPlaying.value = false;
  currentNoteId.value = null;
  lastPlayedMidi.value = null;
}

/** 一个音色的触发句柄：统一成「给一个事件 + 时间，发一次声」。 */
interface PreviewVoice {
  Tone: ToneModule;
  trigger: (event: PreviewEvent, time?: number, velocity?: number) => void;
  /** 停止时释放仍在响的音（可选）。 */
  release?: () => void;
  /** 组件卸载时释放常驻节点（可选）。 */
  dispose?: () => void;
}

/** 按名字取（必要时懒建）一个音色句柄。 */
async function ensureVoice(name: PreviewVoiceName): Promise<PreviewVoice> {
  if (name === 'drum') {
    const { Tone, kit } = await ensureDrumKit();
    return { Tone, trigger: (event, time) => kit.trigger(event.midi, time, PREVIEW_VELOCITY) };
  }
  if (name === 'bass') return ensureBass();
  if (name === 'guitar') return ensureGuitar();
  if (name === 'vocal') return ensureVocal();
  const { Tone, synth: node } = await ensureSynth();
  return {
    Tone,
    trigger: (event, time, velocity = PREVIEW_VELOCITY) =>
      node.triggerAttackRelease(Tone.Frequency(event.midi, 'midi'), event.durationSec, time, velocity)
  };
}

/** 播放选项：选音色（默认钢琴）。 */
export interface PreviewPlaybackOptions {
  voice?: PreviewVoiceName;
}

/**
 * 播放一串已经算好的预览事件。
 *
 * 与 `play()` 共用同一套 Tone 排程，区别只在时间轴从哪来：`play()` 读钢琴
 * `notes`，这里读吉他谱适配器 `tabToPreviewEvents()` 的产物。两条入口都落到
 * 本函数，保证「谱面显示什么就弹什么」而不必复制一份播放器。
 *
 * @param events 绝对秒数的发声事件（按时间升序）
 * @param totalSec 总时长；省略时按最后一个事件的尾端推算
 * @param options 音色（钢琴 / 贝斯 / 鼓）
 */
export function playPreviewEvents(
  events: PreviewEvent[],
  totalSec?: number,
  options: PreviewPlaybackOptions = {}
): void {
  stop();
  if (events.length === 0) return;

  const total = totalSec ?? events.reduce((max, event) => Math.max(max, event.time + event.durationSec), 0);
  const voiceName = options.voice ?? 'synth';

  installDiagnostics();
  previewVoices = 0;
  lastStopReason = 'none';
  isPlaying.value = true;

  void (async () => {
    try {
      const voice = await ensureVoice(voiceName);
      const Tone = voice.Tone;
      await Tone.start();
      if (!isPlaying.value) return;

      const transport = Tone.getTransport();
      transport.stop();
      transport.cancel();

      // 循环模式：Tone Transport 原生循环 [0, totalSec]，Part 事件随回卷重放
      const loop = loopMode.value === 'loop';
      transport.loop = loop;
      if (loop) {
        transport.loopStart = 0;
        transport.loopEnd = Math.max(0.1, total);
      }

      const part = new Tone.Part<{ time: number; event: PreviewEvent }>(
        (time, value) => {
          voice.trigger(value.event, time);
          // 排到时间轴上且没抛错才算一次发声
          previewVoices += 1;
        },
        events.map(event => ({ time: event.time, event }))
      );
      part.start(0);
      transport.start('+0.05');

      const ticker = setInterval(() => {
        const current = active;
        if (!current) return;
        const elapsed = current.transport.seconds;
        // 循环回卷：位置倒退说明已回到开头，高亮指针复位（下一轮从头高亮）
        if (current.loop && elapsed + 1e-3 < current.lastElapsed) {
          current.cursor = -1;
          currentNoteId.value = null;
        }
        current.lastElapsed = elapsed;
        let index = current.cursor;
        while (index + 1 < current.timeline.length && current.timeline[index + 1]!.time <= elapsed) {
          index += 1;
        }
        if (index !== current.cursor && index >= 0) {
          current.cursor = index;
          const event = current.timeline[index]!;
          currentNoteId.value = event.noteId;
          lastPlayedMidi.value = event.midi;
        }
        // 循环模式由 Transport 回卷接管，永不自然结束
        if (!current.loop && elapsed >= current.totalSec + 0.2)
          stop(`end(elapsed=${elapsed.toFixed(2)}, total=${current.totalSec.toFixed(2)})`);
      }, 40);

      active = { part, transport, ticker, timeline: events, totalSec: total, cursor: -1, loop, lastElapsed: 0 };
    } catch (error) {
      // Tone 加载失败：复位状态，不把 UI 卡在「播放中」
      lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      isPlaying.value = false;
      currentNoteId.value = null;
    }
  })();
}

/**
 * 播放一段谱面音符（编辑器钢琴示例旋律）。
 *
 * @param notes 音符序列
 * @param bpm 速度（每分钟拍数），默认 120
 * @param marks 谱面上的反复记号，默认没有
 */
export function play(notes: ScoreNote[], bpm = DEFAULT_BPM, marks: RepeatMark[] = []): void {
  const { events, totalSec } = buildPreviewTimeline(notes, bpm, marks);
  playPreviewEvents(events, totalSec, { voice: 'synth' });
}

/**
 * 播放一段贝斯声部（同一个 `ScoreNote[]` 模型，只换音色）。
 *
 * 贝斯视图与钢琴视图共享 `notes / marks / bpm`：切换视图不复制数据，播放差异只在音色。
 */
export function playBass(notes: ScoreNote[], bpm = DEFAULT_BPM, marks: RepeatMark[] = []): void {
  const { events, totalSec } = buildPreviewTimeline(notes, bpm, marks);
  playPreviewEvents(events, totalSec, { voice: 'bass' });
}

/** 播放一份鼓谱（事件里的 midi 是鼓 key，由鼓组按 key 发声）。 */
export function playDrum(score: DrumScore): void {
  const events = buildDrumPreviewEvents(score);
  playPreviewEvents(events, drumPreviewDuration(events), { voice: 'drum' });
}

export function useTonePreview() {
  // 把模块级合成器挂到当前 scope：最后一个使用者销毁时自动释放 AudioContext 节点
  retainSynth();
  return {
    isPlaying: readonly(isPlaying),
    currentNoteId: readonly(currentNoteId),
    lastPlayedMidi: readonly(lastPlayedMidi),
    loopMode: readonly(loopMode),
    setLoopMode,
    play,
    playBass,
    playDrum,
    stop,
    playNote,
    playDrumHit,
    playPreviewEvents,
    disposePreviewSynth
  };
}
