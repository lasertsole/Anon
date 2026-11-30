/**
 * 编辑器预览音（P1：取代 `usePianoPlayer.ts`）。
 *
 * 两个用途共用一个 `Tone.Synth` 单音：
 *  1) `playNote()`：键盘按键 / 点击谱面音符 / 新增音符的即时发声；
 *  2) `play()`：编辑器里示例旋律（`ScoreNote[]` + 反复记号）的试听。
 *
 * 与旧实现保持一致的对外契约（5 个使用点只改 import 路径）：
 *  - 具名导出 `playNote` / `play` / `stop`；
 *  - `PLAYER_NOTE_EVENT` / `PLAYER_STATE_EVENT`（mitt 事件，旧代码没人监听，保留兼容）；
 *  - `useTonePreview()` 返回 `{ isPlaying, currentNoteId, lastPlayedMidi, play, stop, playNote }`。
 *
 * 反复记号仍然交给 `buildPlaybackOrder()`（数据层）；延音线合并逻辑原样保留：
 * 播放顺序里紧邻、同音高、前一个带 tieToNext 时只击弦一次、时值相加。
 */
import { DURATION_BEATS, type NoteDuration, type RepeatMark, type ScoreNote } from '@/composables/score';
import { emit } from '@/composables/mitt';
import { buildPreviewTimeline, DEFAULT_PREVIEW_BPM, type PreviewEvent } from './previewTimeline';
import { loadTone, type ToneModule } from './toneClient';

/** 播放时触发的事件名（mitt）。payload 为当前音符 id。 */
export const PLAYER_NOTE_EVENT = 'player:note';
/** 播放状态变化事件名。payload 为 boolean。 */
export const PLAYER_STATE_EVENT = 'player:state';

/** 预览音量（0..1 的 Tone velocity）。 */
const PREVIEW_VELOCITY = 0.72;
/** 预览旋律的默认速度（编辑器 BPM 由调用方传入）。 */
const DEFAULT_BPM = DEFAULT_PREVIEW_BPM;

const isPlaying = ref<boolean>(false);
const currentNoteId = ref<string | null>(null);
/** 最近一次发声的 MIDI（键盘弹奏/播放共用），供 UI 显示音名。 */
const lastPlayedMidi = ref<number | null>(null);

type ToneSynth = InstanceType<ToneModule['Synth']>;
type TonePart = InstanceType<ToneModule['Part']>;
type ToneTransport = ReturnType<ToneModule['getTransport']>;

let synth: ToneSynth | null = null;
let synthPromise: Promise<{ Tone: ToneModule; synth: ToneSynth }> | null = null;

/** 懒建单音合成器（只建一次，停止播放不销毁）。 */
function ensureSynth(): Promise<{ Tone: ToneModule; synth: ToneSynth }> {
  if (synth) return Promise.resolve({ Tone: synthTone!, synth });
  if (!synthPromise) {
    synthPromise = (async () => {
      const Tone = await loadTone();
      const created = new Tone.Synth({
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.004, decay: 0.7, sustain: 0.06, release: 0.8 },
      });
      created.volume.value = -6;
      created.toDestination();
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

/** 与 synth 配对的 Tone 模块（避免每次触发都 await）。 */
let synthTone: ToneModule | null = null;

/** 一次预览旋律播放的运行期状态。 */
interface ActivePreview {
  part: TonePart;
  transport: ToneTransport;
  ticker: ReturnType<typeof setInterval>;
  timeline: PreviewEvent[];
  totalSec: number;
  cursor: number;
}

/** 预览旋律里的一个发声事件（秒，相对序列起点）。 */
interface PreviewEvent {
  time: number;
  midi: number;
  durationSec: number;
  /** 高亮用的音符 id。 */
  noteId: string;
}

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
    transportSeconds: active ? active.transport.seconds : -1,
    totalSec: active ? active.totalSec : -1,
  });
}

/**
 * 即时弹奏单个音符（键盘/拖动/点击触发）。
 * 不会打断正在进行的序列播放调度（Tone 的触发是排到时间轴上的）。
 */
export function playNote(midi: number, duration: NoteDuration = 'quarter'): void {
  installDiagnostics();
  lastPlayedMidi.value = midi;
  previewVoices += 1;
  const beats = DURATION_BEATS[duration] ?? DURATION_BEATS.quarter;
  const durationSec = Math.max(0.25, Math.min(beats * (60 / DEFAULT_BPM), 1.2));
  void (async () => {
    try {
      const { Tone, synth: voice } = await ensureSynth();
      await Tone.start();
      voice.triggerAttackRelease(Tone.Frequency(midi, 'midi'), durationSec, undefined, PREVIEW_VELOCITY);
    } catch {
      // 音频上下文不可用时静默降级（不阻断谱面编辑）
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
      current.transport.cancel(0);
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
  isPlaying.value = false;
  currentNoteId.value = null;
  lastPlayedMidi.value = null;
  emit(PLAYER_STATE_EVENT, false);
  emit(PLAYER_NOTE_EVENT, null);
}

/**
 * 播放一段谱面音符（编辑器示例旋律）。
 *
 * @param notes 音符序列
 * @param bpm 速度（每分钟拍数），默认 120
 * @param marks 谱面上的反复记号，默认没有
 */
export function play(notes: ScoreNote[], bpm = DEFAULT_BPM, marks: RepeatMark[] = []): void {
  stop();
  if (notes.length === 0) return;

  const { events, totalSec } = buildPreviewTimeline(notes, bpm, marks);
  if (events.length === 0) return;

  installDiagnostics();
  previewVoices = 0;
  lastStopReason = 'none';
  isPlaying.value = true;
  emit(PLAYER_STATE_EVENT, true);

  void (async () => {
    try {
      const { Tone, synth: voice } = await ensureSynth();
      await Tone.start();
      if (!isPlaying.value) return;

      const transport = Tone.getTransport();
      transport.stop();
      transport.cancel(0);

      const part = new Tone.Part<{ time: number; event: PreviewEvent }>((time, value) => {
        previewVoices += 1;
        voice.triggerAttackRelease(
          Tone.Frequency(value.event.midi, 'midi'),
          value.event.durationSec,
          time,
          PREVIEW_VELOCITY,
        );
      }, events.map((event) => ({ time: event.time, event })));
      part.start(0);
      transport.start('+0.05');

      const ticker = setInterval(() => {
        const current = active;
        if (!current) return;
        const elapsed = current.transport.seconds;
        let index = current.cursor;
        while (index + 1 < current.timeline.length && current.timeline[index + 1]!.time <= elapsed) {
          index += 1;
        }
        if (index !== current.cursor && index >= 0) {
          current.cursor = index;
          const event = current.timeline[index]!;
          currentNoteId.value = event.noteId;
          lastPlayedMidi.value = event.midi;
          emit(PLAYER_NOTE_EVENT, event.noteId);
        }
        if (elapsed >= current.totalSec + 0.2) stop(`end(elapsed=${elapsed.toFixed(2)}, total=${current.totalSec.toFixed(2)})`);
      }, 40);

      active = { part, transport, ticker, timeline: events, totalSec, cursor: -1 };
    } catch (error) {
      // Tone 加载失败：复位状态，不把 UI 卡在「播放中」
      lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      isPlaying.value = false;
      currentNoteId.value = null;
      emit(PLAYER_STATE_EVENT, false);
    }
  })();
}

export function useTonePreview() {
  return {
    isPlaying: readonly(isPlaying),
    currentNoteId: readonly(currentNoteId),
    lastPlayedMidi: readonly(lastPlayedMidi),
    play,
    stop,
    playNote,
  };
}
