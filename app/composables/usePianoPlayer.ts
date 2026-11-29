/**
 * 钢琴音色播放引擎（Web Audio API，无外部音源依赖）
 *
 * 用振荡器叠加 + ADSR 包络合成近似钢琴音色，按 BPM/时值调度一段谱面音符。
 * 播放时通过 currentNoteId 暴露当前音符，供谱面高亮。
 */
import { DURATION_BEATS, midiToFrequency, type NoteDuration, type ScoreNote } from '@/composables/score';
import { emit } from '@/composables/mitt';

/** 播放时触发的事件名（mitt）。payload 为当前音符 id。 */
export const PLAYER_NOTE_EVENT = 'player:note';
/** 播放状态变化事件名。payload 为 boolean。 */
export const PLAYER_STATE_EVENT = 'player:state';

// 模块级单例状态，保证多个组件看到同一播放状态。
const isPlaying = ref<boolean>(false);
const currentNoteId = ref<string | null>(null);
/** 最近一次发声的 MIDI（键盘弹奏/播放共用），供 UI 显示音名。 */
const lastPlayedMidi = ref<number | null>(null);

let audioContext: AudioContext | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const activeOscillators = new Set<OscillatorNode>();

function getContext(): AudioContext {
  if (!audioContext) {
    audioContext = new AudioContext();
  }
  return audioContext;
}

/**
 * 合成一个钢琴音色音符。
 * 基频(triangle) + 2/3 次泛音(sine)，指数衰减包络模拟钢琴击弦。
 */
function playTone(ctx: AudioContext, midi: number, durationSec: number): void {
  const now = ctx.currentTime;
  const frequency = midiToFrequency(midi);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.28, now + 0.008); // 快速起音
  master.gain.exponentialRampToValueAtTime(0.12, now + Math.min(0.3, durationSec * 0.5));
  master.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  master.connect(ctx.destination);

  const partials: Array<{ mul: number; type: OscillatorType; level: number }> = [
    { mul: 1, type: 'triangle', level: 1 },
    { mul: 2, type: 'sine', level: 0.32 },
    { mul: 3, type: 'sine', level: 0.12 },
  ];

  for (const partial of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = partial.type;
    osc.frequency.value = frequency * partial.mul;
    gain.gain.value = partial.level;
    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + durationSec + 0.05);
    activeOscillators.add(osc);
    osc.onended = () => {
      activeOscillators.delete(osc);
      osc.disconnect();
      gain.disconnect();
    };
  }
}

function clearTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

function silence(): void {
  for (const osc of activeOscillators) {
    try {
      osc.stop();
    } catch {
      // 已停止的振荡器忽略
    }
  }
  activeOscillators.clear();
}

/**
 * 即时弹奏单个音符（键盘/拖动/点击触发）。
 * 不会打断正在进行的序列播放调度。
 */
export function playNote(midi: number, duration: NoteDuration = 'quarter'): void {
  const ctx = getContext();
  void ctx.resume();
  lastPlayedMidi.value = midi;
  const durationSec = DURATION_BEATS[duration] * (60 / 120);
  playTone(ctx, midi, Math.max(0.25, Math.min(durationSec, 1.2)));
}

/** 停止播放并复位状态。 */
export function stop(): void {
  clearTimer();
  silence();
  isPlaying.value = false;
  currentNoteId.value = null;
  lastPlayedMidi.value = null;
  emit(PLAYER_STATE_EVENT, false);
  emit(PLAYER_NOTE_EVENT, null);
}

/**
 * 播放一段谱面音符。
 * @param notes 音符序列
 * @param bpm 速度（每分钟拍数），默认 120
 */
export function play(notes: ScoreNote[], bpm = 120): void {
  stop();
  if (notes.length === 0) return;

  const ctx = getContext();
  void ctx.resume();
  isPlaying.value = true;
  emit(PLAYER_STATE_EVENT, true);

  const beatSec = 60 / bpm;

  const step = (index: number): void => {
    if (!isPlaying.value || index >= notes.length) {
      stop();
      return;
    }
    const note = notes[index]!;
    const nextNote = notes[index + 1];
    /**
     * 连音：当前音符带 tieToNext 且下一个同音高时，把两者时值相加，
     * 只击弦一次并跳过下一个音符（连音的第二个音符不重新击弦）。
     */
    const tied =
      Boolean(note.tieToNext) && Boolean(nextNote) && nextNote!.midi === note.midi;
    let durationSec = DURATION_BEATS[note.duration] * beatSec;
    if (tied) {
      durationSec += DURATION_BEATS[nextNote!.duration] * beatSec;
    }

    currentNoteId.value = note.id;
    lastPlayedMidi.value = note.midi;
    emit(PLAYER_NOTE_EVENT, note.id);
    const gap = durationSec * 0.08; // 连音不额外留缝，普通音留一点间隙
    playTone(ctx, note.midi, durationSec - gap);

    timer = setTimeout(() => step(tied ? index + 2 : index + 1), durationSec * 1000);
  };

  step(0);
}

export function usePianoPlayer() {
  return {
    isPlaying: readonly(isPlaying),
    currentNoteId: readonly(currentNoteId),
    lastPlayedMidi: readonly(lastPlayedMidi),
    play,
    stop,
    playNote,
  };
}
