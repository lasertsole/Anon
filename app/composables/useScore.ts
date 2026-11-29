/**
 * 共享乐谱状态（composable 单例）。
 * 谱面渲染、拖动编辑、键盘弹奏、播放都读写同一份音符数组。
 * 每份乐谱有自己的 BPM（随谱面持久化到 localStorage）。
 */
import {
  SCALE,
  createSampleMelody,
  nextNoteId,
  type NoteDuration,
  type ScoreNote,
} from '@/composables/score';
import { playNote } from '@/composables/usePianoPlayer';

const DEFAULT_BPM = 120;
const BPM_STORAGE_KEY = 'anon-score-bpm';
/** 与示例旋律一同保存的音符快照 key，用于刷新后恢复谱面。 */
const SCORE_STORAGE_KEY = 'anon-score-notes';

/** localStorage 在 SSR / generate 阶段不可用，读写都要判环境。 */
function storageGet(key: string): string | null {
  if (import.meta.server) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  if (import.meta.server) return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // 隐私模式 / 配额不足时静默降级为内存状态
  }
}

function loadBpm(): number {
  const raw = Number(storageGet(BPM_STORAGE_KEY));
  return Number.isFinite(raw) && raw >= 40 && raw <= 300 ? raw : DEFAULT_BPM;
}

function loadNotes(): ScoreNote[] {
  try {
    const parsed: unknown = JSON.parse(storageGet(SCORE_STORAGE_KEY) ?? 'null');
    if (!Array.isArray(parsed)) return createSampleMelody();
    const valid = parsed.every(
      (n): n is ScoreNote =>
        typeof n === 'object' &&
        n !== null &&
        typeof n.id === 'string' &&
        typeof n.midi === 'number' &&
        typeof n.duration === 'string',
    );
    return valid ? parsed : createSampleMelody();
  } catch {
    return createSampleMelody();
  }
}

const notes = ref<ScoreNote[]>(loadNotes());
/** 当前乐谱的速度（每分钟拍数），与谱面一起持久化。 */
const bpm = ref<number>(loadBpm());
const selectedId = ref<string | null>(null);
/** 弹奏模式：键盘按键时是否同时把音符加入谱面。 */
const keyboardAddsNote = ref<boolean>(true);
/** 新增音符使用的时值。 */
const selectedDuration = ref<NoteDuration>('quarter');

function persist(): void {
  storageSet(SCORE_STORAGE_KEY, JSON.stringify(notes.value));
  storageSet(BPM_STORAGE_KEY, String(bpm.value));
}

function clampMidi(midi: number): number {
  return Math.min(SCALE[SCALE.length - 1]!, Math.max(SCALE[0]!, midi));
}

/** 选中音符。 */
function select(id: string | null): void {
  selectedId.value = id;
}

/** 设置当前乐谱 BPM（自动夹到 40..300 并持久化）。 */
function setBpm(value: number): void {
  const next = Math.round(value);
  if (!Number.isFinite(next)) return;
  bpm.value = Math.min(300, Math.max(40, next));
  storageSet(BPM_STORAGE_KEY, String(bpm.value));
}

/** 在谱面末尾添加一个音符（可指定音高/时值），并即时发声。 */
function addNote(midi: number = 60, duration?: NoteDuration): ScoreNote {
  const note: ScoreNote = {
    id: nextNoteId(),
    midi: clampMidi(midi),
    duration: duration ?? selectedDuration.value,
  };
  notes.value.push(note);
  selectedId.value = note.id;
  playNote(note.midi, note.duration);
  persist();
  return note;
}

/** 删除音符。 */
function removeNote(id: string): void {
  const index = notes.value.findIndex((n) => n.id === id);
  if (index < 0) return;
  notes.value.splice(index, 1);
  // 若删除的是连音起点/终点，清掉上游残留的连音标记
  if (index > 0) delete notes.value[index - 1]!.tieToNext;
  if (selectedId.value === id) selectedId.value = null;
  persist();
}

/** 更新音符音高（拖动用）。 */
function setNoteMidi(id: string, midi: number): void {
  const note = notes.value.find((n) => n.id === id);
  if (!note) return;
  note.midi = clampMidi(midi);
  normalizeTies();
  persist();
}

/** 更新音符时值。 */
function setNoteDuration(id: string, duration: NoteDuration): void {
  const note = notes.value.find((n) => n.id === id);
  if (note) {
    note.duration = duration;
    persist();
  }
}

/** 把音符移动到指定下标（左右拖动改顺序）。 */
function moveNote(id: string, toIndex: number): void {
  const from = notes.value.findIndex((n) => n.id === id);
  if (from < 0) return;
  const target = Math.max(0, Math.min(notes.value.length - 1, toIndex));
  if (from === target) return;
  const [note] = notes.value.splice(from, 1);
  if (!note) return;
  notes.value.splice(target, 0, note);
  normalizeTies();
  persist();
}

/**
 * 连音只在「相邻 + 同音高」时成立。任何改音高/换序/删除后都重新校验，
 * 避免拖动后留下指向不同音高的悬空连音线。
 */
function normalizeTies(): void {
  notes.value.forEach((note, index) => {
    const next = notes.value[index + 1];
    if (note.tieToNext && (!next || next.midi !== note.midi)) delete note.tieToNext;
  });
}

/** 当前音符能否与后一个音符连音（相邻且同音高）。 */
function canToggleTie(id: string): boolean {
  const index = notes.value.findIndex((n) => n.id === id);
  if (index < 0) return false;
  const note = notes.value[index]!;
  const next = notes.value[index + 1];
  return Boolean(next && next.midi === note.midi);
}

/** 切换连音：只有相邻同音高才允许，返回是否成功。 */
function toggleTie(id: string): boolean {
  if (!canToggleTie(id)) return false;
  const note = notes.value.find((n) => n.id === id)!;
  if (note.tieToNext) delete note.tieToNext;
  else note.tieToNext = true;
  persist();
  return true;
}

/** 重置为示例旋律，BPM 跟随该谱恢复默认。 */
function reset(): void {
  notes.value = createSampleMelody();
  selectedId.value = null;
  bpm.value = DEFAULT_BPM;
  persist();
}

export function useScore() {
  return {
    notes: readonly(notes) as Ref<ScoreNote[]>,
    bpm: readonly(bpm) as Ref<number>,
    selectedId: readonly(selectedId),
    keyboardAddsNote,
    selectedDuration,
    select,
    setBpm,
    addNote,
    removeNote,
    setNoteMidi,
    setNoteDuration,
    moveNote,
    canToggleTie,
    toggleTie,
    reset,
  };
}
