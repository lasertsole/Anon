/**
 * 共享乐谱状态（composable 单例）。
 * 谱面渲染、拖动编辑、键盘弹奏、播放都读写同一份音符数组。
 * 每份乐谱有自己的 BPM（随谱面持久化到 localStorage）。
 */
import { readonly, ref, type Ref } from 'vue';
import {
  SCALE,
  createSampleMelody,
  nextMarkId,
  nextNoteId,
  type NoteDuration,
  type RepeatEnding,
  type RepeatMark,
  type RepeatMarkType,
  type ScoreNote
} from './score.ts';
import { playNote } from './audio/useTonePreview.ts';
import { canonEditorContent, SCORE_FILE_BPM_MAX, SCORE_FILE_BPM_MIN, type EditorScoreContent } from './scoreFile.ts';

const DEFAULT_BPM = 120;
const BPM_STORAGE_KEY = 'anon-score-bpm';
/** 与示例旋律一同保存的音符快照 key，用于刷新后恢复谱面。 */
const SCORE_STORAGE_KEY = 'anon-score-notes';
/** 反复记号的快照 key。 */
const MARKS_STORAGE_KEY = 'anon-score-marks';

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

/**
 * 读回上次编辑的谱面。
 *
 * 没有存档 / 存档坏了都返回空谱：edition 是编辑工作台，不预填示范旋律
 * （示例谱只从谱文件库打开；想听示例可以按播放条的 reset）。
 */
function loadNotes(): ScoreNote[] {
  try {
    const parsed: unknown = JSON.parse(storageGet(SCORE_STORAGE_KEY) ?? 'null');
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.every(
      (n): n is ScoreNote =>
        typeof n === 'object' &&
        n !== null &&
        typeof n.id === 'string' &&
        typeof n.midi === 'number' &&
        typeof n.duration === 'string'
    );
    return valid ? parsed : [];
  } catch {
    return [];
  }
}

const VALID_MARK_TYPES: RepeatMarkType[] = [
  'repeatStart',
  'repeatEnd',
  'volta',
  'segno',
  'coda',
  'toCoda',
  'fine',
  'dc',
  'ds'
];

/** 读取持久化的反复记号，过滤掉字段缺失/类型非法的脏数据。 */
function loadMarks(): RepeatMark[] {
  try {
    const parsed: unknown = JSON.parse(storageGet(MARKS_STORAGE_KEY) ?? 'null');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (m): m is RepeatMark =>
        typeof m === 'object' &&
        m !== null &&
        typeof (m as RepeatMark).id === 'string' &&
        typeof (m as RepeatMark).index === 'number' &&
        VALID_MARK_TYPES.includes((m as RepeatMark).type)
    );
  } catch {
    return [];
  }
}

const notes = ref<ScoreNote[]>(loadNotes());
/** 谱面上的反复记号（导航路标）。 */
const marks = ref<RepeatMark[]>(loadMarks());
/** 当前乐谱的速度（每分钟拍数），与谱面一起持久化。 */
const bpm = ref<number>(loadBpm());
const selectedId = ref<string | null>(null);
/** 弹奏模式的默认值：键盘按键时同时把音符加入谱面。 */
const DEFAULT_KEYBOARD_ADDS_NOTE = true;
/** 新增音符的默认时值。 */
const DEFAULT_SELECTED_DURATION: NoteDuration = 'quarter';
/** 弹奏模式：键盘按键时是否同时把音符加入谱面。 */
const keyboardAddsNote = ref<boolean>(DEFAULT_KEYBOARD_ADDS_NOTE);
/** 新增音符使用的时值。 */
const selectedDuration = ref<NoteDuration>(DEFAULT_SELECTED_DURATION);

function persist(): void {
  storageSet(SCORE_STORAGE_KEY, JSON.stringify(notes.value));
  storageSet(BPM_STORAGE_KEY, String(bpm.value));
  storageSet(MARKS_STORAGE_KEY, JSON.stringify(marks.value));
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
  bpm.value = Math.min(SCORE_FILE_BPM_MAX, Math.max(SCORE_FILE_BPM_MIN, next));
  storageSet(BPM_STORAGE_KEY, String(bpm.value));
}

/** 在谱面末尾添加一个音符（可指定音高/时值），并即时发声。 */
function addNote(midi: number = 60, duration?: NoteDuration): ScoreNote {
  const note: ScoreNote = {
    id: nextNoteId(),
    midi: clampMidi(midi),
    duration: duration ?? selectedDuration.value
  };
  notes.value.push(note);
  selectedId.value = note.id;
  playNote(note.midi, note.duration);
  persist();
  return note;
}

/** 删除音符。 */
function removeNote(id: string): void {
  const index = notes.value.findIndex(n => n.id === id);
  if (index < 0) return;
  notes.value.splice(index, 1);
  // 若删除的是连音起点/终点，清掉上游残留的连音标记
  if (index > 0) delete notes.value[index - 1]!.tieToNext;
  // 反复记号是位置锚点：被删音符之后的记号整体左移一格
  marks.value.forEach(mark => {
    if (mark.index > index) mark.index = Math.max(0, mark.index - 1);
  });
  if (selectedId.value === id) selectedId.value = null;
  persist();
}

/** 更新音符音高（拖动用）。 */
function setNoteMidi(id: string, midi: number): void {
  const note = notes.value.find(n => n.id === id);
  if (!note) return;
  note.midi = clampMidi(midi);
  normalizeTies();
  persist();
}

/** 更新音符时值。 */
function setNoteDuration(id: string, duration: NoteDuration): void {
  const note = notes.value.find(n => n.id === id);
  if (note) {
    note.duration = duration;
    persist();
  }
}

/** 把音符移动到指定下标（左右拖动改顺序）。 */
function moveNote(id: string, toIndex: number): void {
  const from = notes.value.findIndex(n => n.id === id);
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
  const index = notes.value.findIndex(n => n.id === id);
  if (index < 0) return false;
  const note = notes.value[index]!;
  const next = notes.value[index + 1];
  return Boolean(next && next.midi === note.midi);
}

/** 切换连音：只有相邻同音高才允许，返回是否成功。 */
function toggleTie(id: string): boolean {
  if (!canToggleTie(id)) return false;
  const note = notes.value.find(n => n.id === id)!;
  if (note.tieToNext) delete note.tieToNext;
  else note.tieToNext = true;
  persist();
  return true;
}

/**
 * 单实例记号：整份乐谱里只保留一个（重复添加会替换旧位置）。
 * ‖: / :‖ 与房子则可以有多组。
 */
const SINGLETON_MARKS: RepeatMarkType[] = ['segno', 'coda', 'toCoda', 'fine', 'dc', 'ds'];

/** 把位置夹到合法区间（0..音符数）。 */
function clampMarkIndex(index: number): number {
  const value = Math.round(index);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(notes.value.length, value));
}

/** 添加一个反复记号，返回新记号。 */
function addMark(input: {
  type: RepeatMarkType;
  index: number;
  value?: number;
  ending?: RepeatEnding;
  times?: number;
}): RepeatMark {
  const mark: RepeatMark = {
    id: nextMarkId(),
    type: input.type,
    index: clampMarkIndex(input.index)
  };
  if (input.type === 'volta') mark.value = Math.max(1, Math.round(input.value ?? 1));
  if (input.type === 'dc' || input.type === 'ds') {
    if (input.ending) mark.ending = input.ending;
  }
  if (input.type === 'repeatEnd') mark.times = Math.max(2, Math.round(input.times ?? 2));
  marks.value.push(mark);
  persist();
  return mark;
}

/** 删除指定 id 的记号。 */
function removeMark(id: string): void {
  const index = marks.value.findIndex(m => m.id === id);
  if (index < 0) return;
  marks.value.splice(index, 1);
  persist();
}

/** 清除全部反复记号。 */
function clearMarks(): void {
  if (marks.value.length === 0) return;
  marks.value = [];
  persist();
}

/**
 * 在指定位置切换一个记号：已有同类型（房子还要求同房号）就删除，否则添加。
 * 单实例记号会先清掉同类型的旧记号，保证「一个 Segno / 一个 Coda」。
 */
function toggleMark(
  type: RepeatMarkType,
  index: number,
  extra: { value?: number; ending?: RepeatEnding; times?: number } = {}
): RepeatMark | null {
  const target = clampMarkIndex(index);
  const sameKind = marks.value.filter(
    m => m.type === type && (type !== 'volta' || (m.value ?? 1) === Math.max(1, extra.value ?? 1))
  );
  const hit = sameKind.find(m => m.index === target);
  if (hit) {
    removeMark(hit.id);
    return null;
  }
  if (SINGLETON_MARKS.includes(type)) {
    for (const old of sameKind) removeMark(old.id);
  }
  return addMark({ type, index: target, ...extra });
}

/** 重置为示例旋律，BPM / 弹奏模式 / 时值都回到默认。 */
function reset(): void {
  notes.value = createSampleMelody();
  marks.value = [];
  selectedId.value = null;
  bpm.value = DEFAULT_BPM;
  keyboardAddsNote.value = DEFAULT_KEYBOARD_ADDS_NOTE;
  selectedDuration.value = DEFAULT_SELECTED_DURATION;
  persist();
}

/**
 * 当前谱的可序列化快照（深拷贝）。
 *
 * 用途：保存成谱文件前先拿一份「不会跟着后续编辑一起变」的副本。
 * 音符 / 记号的每个字段都显式复制，可选字段为空时整键省略，
 * 保证 `snapshot()` 的输出能直接 `JSON.stringify` 成稳定文本。
 */
function snapshot(): EditorScoreContent {
  return {
    notes: notes.value.map(note => ({
      id: note.id,
      midi: note.midi,
      duration: note.duration,
      ...(note.tieToNext !== undefined ? { tieToNext: note.tieToNext } : {})
    })),
    marks: marks.value.map(mark => ({
      id: mark.id,
      type: mark.type,
      index: mark.index,
      ...(mark.value !== undefined ? { value: mark.value } : {}),
      ...(mark.ending !== undefined ? { ending: mark.ending } : {}),
      ...(mark.times !== undefined ? { times: mark.times } : {})
    })),
    bpm: bpm.value
  };
}

/**
 * 用一份快照整体替换当前谱（打开谱文件用）。
 *
 * 先走 scoreFile 的同一套校验（脏数据一律拒绝，返回 false，当前谱保持不动），
 * 再整体替换 + persist —— 不做「逐条合并」，否则旧谱残留的音符会混进新谱。
 */
function restore(input: unknown): boolean {
  let content: EditorScoreContent;
  try {
    content = canonEditorContent(input);
  } catch {
    return false;
  }
  notes.value = content.notes;
  marks.value = content.marks;
  bpm.value = Math.min(SCORE_FILE_BPM_MAX, Math.max(SCORE_FILE_BPM_MIN, Math.round(content.bpm)));
  selectedId.value = null;
  persist();
  return true;
}

export function useScore() {
  return {
    notes: readonly(notes) as Ref<ScoreNote[]>,
    marks: readonly(marks) as Ref<RepeatMark[]>,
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
    addMark,
    removeMark,
    toggleMark,
    clearMarks,
    reset,
    snapshot,
    restore
  };
}
