/**
 * 共享乐谱状态（composable 单例）。
 *
 * 真值从旧的扁平 `ScoreNote[]` 迁到 [EditorDocument](./editor/editorDocument.ts)
 * （`NoteEvent` 模型：和弦 / 休止 / 附点 / 连音 / 倚音 / slur / 演奏法 / 力度 /
 * 谱号变更 / 多声部）。对外的 `notes` / `marks` / `bpm` 是**派生视图**：
 * 选中、拖动、播放高亮、反复记号仍按「一个音一个 id」工作，渲染与存档走文档。
 *
 * 旧存档（`anon-score-notes`）在读取时转换成文档，旧 `kind:'editor'` 谱文件由
 * `restore()` 走同一套转换——旧文件不需要迁移也能打开。
 */
import { computed, readonly, ref } from 'vue';
import {
  SCALE,
  createSampleMelody,
  nextMarkId,
  type NoteDuration,
  type RepeatEnding,
  type RepeatMark,
  type RepeatMarkType,
  type ScoreNote
} from './score.ts';
import { playNote } from './audio/useTonePreview.ts';
import { canonEditorContent, SCORE_FILE_BPM_MAX, SCORE_FILE_BPM_MIN, type EditorScoreContent } from './scoreFile.ts';
import {
  addChordTone,
  addClefChange,
  addDynamic,
  createEditorDocument,
  setEventAccidental,
  setEventBeamGroup,
  createNoteEvent,
  createRestEvent,
  documentFromNotes,
  documentToNotes,
  durationFraction,
  findEvent,
  insertEvent,
  moveEvent,
  parseEditorDocument,
  removeChordTone,
  removeDynamic,
  removeEvent,
  setEventDuration,
  setEventGrace,
  setEventPitches,
  setEventStaff,
  setEventVoice,
  setKeySignature,
  setSlur,
  setTimeSignature,
  toggleArticulation,
  type DurationSpec,
  type EditorDocument
} from './editor/editorDocument.ts';
import type { Accidental, Articulation, ClefLike, DynamicLevel, TimeSignature } from './scoreModel.ts';

const DEFAULT_BPM = 120;
const BPM_STORAGE_KEY = 'anon-score-bpm';
/** 文档快照（新真值）。 */
const DOCUMENT_STORAGE_KEY = 'anon-editor-document';
/** 旧模型的音符 / 记号快照 key（只读兼容 + 写入镜像，旧版本刷新回来仍能读）。 */
const SCORE_STORAGE_KEY = 'anon-score-notes';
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

/** 读回旧模型的音符快照（没有文档存档时的迁移来源）。 */
function loadLegacyNotes(): ScoreNote[] {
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

/** 读取旧的反复记号快照。 */
function loadLegacyMarks(): RepeatMark[] {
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

/** 读回文档；没有新存档就把旧音符流迁移成文档。 */
function loadDocument(): EditorDocument {
  const raw = storageGet(DOCUMENT_STORAGE_KEY);
  if (raw) {
    try {
      const parsed = parseEditorDocument(JSON.parse(raw));
      if (parsed) return parsed;
    } catch {
      // 存档坏了：退回旧模型 / 空谱
    }
  }
  return documentFromNotes(loadLegacyNotes(), { marks: loadLegacyMarks(), bpm: loadBpm() });
}

/** 编辑器的真值文档。 */
const doc = ref<EditorDocument>(loadDocument());
/** 派生视图：发声事件 -> 旧 `ScoreNote`（选中 / 拖动 / 高亮用）。 */
const notes = computed<ScoreNote[]>(() => documentToNotes(doc.value));
/** 反复记号（存在文档里，视图只读）。 */
const marks = computed<RepeatMark[]>(() => doc.value.marks);
/** 当前乐谱的速度。 */
const bpm = computed<number>(() => doc.value.bpm);
const selectedId = ref<string | null>(null);
const DEFAULT_KEYBOARD_ADDS_NOTE = true;
const DEFAULT_SELECTED_DURATION: NoteDuration = 'quarter';
const keyboardAddsNote = ref<boolean>(DEFAULT_KEYBOARD_ADDS_NOTE);
const selectedDuration = ref<NoteDuration>(DEFAULT_SELECTED_DURATION);

/**
 * 写盘：文档是主存档；同时镜像一份旧键，旧版本打开同一浏览器时仍能读到谱面。
 */
function persist(): void {
  storageSet(DOCUMENT_STORAGE_KEY, JSON.stringify(doc.value));
  storageSet(BPM_STORAGE_KEY, String(doc.value.bpm));
  storageSet(SCORE_STORAGE_KEY, JSON.stringify(documentToNotes(doc.value)));
  storageSet(MARKS_STORAGE_KEY, JSON.stringify(doc.value.marks));
}

/** 提交一份新文档（纯函数式替换 + 持久化）。 */
function commit(next: EditorDocument): void {
  doc.value = next;
  persist();
}

function clampMidi(midi: number): number {
  return Math.min(SCALE[SCALE.length - 1]!, Math.max(SCALE[0]!, Math.round(midi)));
}

/** 选中音符。 */
function select(id: string | null): void {
  selectedId.value = id;
}

/** 设置当前乐谱 BPM（自动夹到 40..300 并持久化）。 */
function setBpm(value: number): void {
  const next = Math.round(value);
  if (!Number.isFinite(next)) return;
  commit({ ...doc.value, bpm: Math.min(SCORE_FILE_BPM_MAX, Math.max(SCORE_FILE_BPM_MIN, next)) });
}

/** 旧视图里的一份音符（`addNote` 的返回值保持旧形状）。 */
function viewOf(id: string): ScoreNote | undefined {
  return notes.value.find(note => note.id === id);
}

/** 新音符默认落在哪个谱表：与桥接层的 C4 分界一致。 */
function defaultStaff(midi: number): 0 | 1 {
  return midi >= 60 ? 0 : 1;
}

/** 在谱面末尾（或选中音之后）添加一个音符，并即时发声。 */
function addNote(midi: number = 60, duration?: NoteDuration): ScoreNote {
  const value = clampMidi(midi);
  const base = duration ?? selectedDuration.value;
  const event = createNoteEvent({ midis: [value], duration: { base }, staff: defaultStaff(value) });
  const at = selectedId.value ? doc.value.events.findIndex(item => item.id === selectedId.value) : -1;
  commit(insertEvent(doc.value, event, at >= 0 ? at + 1 : undefined));
  selectedId.value = event.id;
  playNote(value, base);
  return viewOf(event.id) ?? { id: event.id, midi: value, duration: base };
}

/** 插入一个休止符（不发声），返回事件 id。 */
function addRest(duration?: NoteDuration): string {
  const event = createRestEvent({ duration: { base: duration ?? selectedDuration.value } });
  const at = selectedId.value ? doc.value.events.findIndex(item => item.id === selectedId.value) : -1;
  commit(insertEvent(doc.value, event, at >= 0 ? at + 1 : undefined));
  return event.id;
}

/** 删除音符 / 休止。 */
function removeNote(id: string): void {
  if (findEvent(doc.value, id) === undefined) return;
  commit(removeEvent(doc.value, id));
  if (selectedId.value === id) selectedId.value = null;
}

/** 更新音符音高（拖动用）；和弦只改根音，其余音等距平移。 */
function setNoteMidi(id: string, midi: number): void {
  const event = findEvent(doc.value, id);
  if (!event || event.pitches.length === 0) return;
  const delta = clampMidi(midi) - event.pitches[0]!.midi;
  const pitches = event.pitches.map(pitch => ({
    ...pitch,
    midi: clampMidi(pitch.midi + delta)
  }));
  commit(setEventPitches(doc.value, id, pitches));
  normalizeTies();
}

/** 更新音符时值（基值，附点 / 连音由 `setNoteDurationSpec` 处理）。 */
function setNoteDuration(id: string, duration: NoteDuration): void {
  if (!findEvent(doc.value, id)) return;
  commit(setEventDuration(doc.value, id, { base: duration }));
}

/** 更新时值组合（基值 + 附点 + 连音）。 */
function setNoteDurationSpec(id: string, spec: DurationSpec): void {
  if (!findEvent(doc.value, id)) return;
  commit(setEventDuration(doc.value, id, spec));
}

/** 把音符移动到指定下标（左右拖动改顺序）。 */
function moveNote(id: string, toIndex: number): void {
  if (!findEvent(doc.value, id)) return;
  commit(moveEvent(doc.value, id, toIndex));
  normalizeTies();
}

/**
 * 连音只在「相邻 + 同音高」时成立。任何改音高 / 换序 / 删除后都重新校验，
 * 避免拖动后留下指向不同音高的悬空连音线。
 */
function normalizeTies(): void {
  const list = doc.value.events;
  let changed = false;
  const next = list.map((event, index) => {
    if (event.kind !== 'note' || !event.pitches.some(pitch => pitch.tieToNext)) return event;
    const following = list[index + 1];
    const same =
      following !== undefined && following.kind === 'note' && following.pitches[0]?.midi === event.pitches[0]?.midi;
    if (same) return event;
    changed = true;
    return {
      ...event,
      pitches: event.pitches.map(pitch => {
        const copy = { ...pitch };
        delete copy.tieToNext;
        return copy;
      })
    };
  });
  if (changed) commit({ ...doc.value, events: next });
}

/** 当前音符能否与后一个音符连音（相邻且同音高）。 */
function canToggleTie(id: string): boolean {
  const list = doc.value.events;
  const index = list.findIndex(item => item.id === id);
  if (index < 0) return false;
  const note = list[index]!;
  const next = list[index + 1];
  return Boolean(
    note.kind === 'note' && next && next.kind === 'note' && next.pitches[0]?.midi === note.pitches[0]?.midi
  );
}

/** 切换连音：只有相邻同音高才允许，返回是否成功。 */
function toggleTie(id: string): boolean {
  if (!canToggleTie(id)) return false;
  const event = findEvent(doc.value, id);
  if (!event) return false;
  const tied = event.pitches.some(pitch => pitch.tieToNext);
  const pitches = event.pitches.map(pitch => {
    const copy = { ...pitch };
    if (tied) delete copy.tieToNext;
    else copy.tieToNext = true;
    return copy;
  });
  commit(setEventPitches(doc.value, id, pitches));
  return true;
}

/**
 * 单实例记号：整份乐谱里只保留一个（重复添加会替换旧位置）。
 * ‖: / :‖ 与房子则可以有多组。
 */
const SINGLETON_MARKS: RepeatMarkType[] = ['segno', 'coda', 'toCoda', 'fine', 'dc', 'ds'];

/** 把位置夹到合法区间（0..发声事件数）。 */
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
  commit({ ...doc.value, marks: [...doc.value.marks, mark] });
  return mark;
}

/** 删除指定 id 的记号。 */
function removeMark(id: string): void {
  commit({ ...doc.value, marks: doc.value.marks.filter(mark => mark.id !== id) });
}

/** 清除全部反复记号。 */
function clearMarks(): void {
  if (doc.value.marks.length === 0) return;
  commit({ ...doc.value, marks: [] });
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
  doc.value = documentFromNotes(createSampleMelody(), { bpm: DEFAULT_BPM });
  selectedId.value = null;
  keyboardAddsNote.value = DEFAULT_KEYBOARD_ADDS_NOTE;
  selectedDuration.value = DEFAULT_SELECTED_DURATION;
  persist();
}

/**
 * 当前谱的可序列化快照（深拷贝）。
 *
 * `notes` / `marks` / `bpm` 保持旧文件形状；`notation` 是新文档本体（含全部记谱），
 * 旧解析器忽略它也能拿到一份可用的简化谱。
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
    bpm: bpm.value,
    notation: JSON.parse(JSON.stringify(doc.value)) as EditorDocument
  };
}

/**
 * 用一份快照整体替换当前谱（打开谱文件用）。
 *
 * 先走 scoreFile 的同一套校验（脏数据一律拒绝，返回 false，当前谱保持不动）。
 * 有 `notation` 就按文档恢复（无损）；没有就把旧的 `notes` 转成文档（读时迁移）。
 */
function restore(input: unknown): boolean {
  let content: EditorScoreContent;
  try {
    content = canonEditorContent(input);
  } catch {
    return false;
  }
  const base = content.notation
    ? { ...content.notation, bpm: content.bpm, marks: content.marks.map(mark => ({ ...mark })) }
    : documentFromNotes(content.notes, {
        marks: content.marks,
        bpm: content.bpm,
        ...(content.instrument ? { instrument: content.instrument } : {})
      });
  doc.value = base;
  selectedId.value = null;
  persist();
  return true;
}

/** 当前选中的事件 id（没有选中返回 null）。 */
function selectedEventId(): string | null {
  return selectedId.value;
}

/** 给选中音叠加一个和弦音；返回是否成功。 */
function addChordToneToSelection(midi: number): boolean {
  const id = selectedId.value;
  if (!id) return false;
  const event = findEvent(doc.value, id);
  if (!event || event.kind !== 'note') return false;
  commit(addChordTone(doc.value, id, clampMidi(midi)));
  return true;
}

/** 删除选中音上的一个和弦音。 */
function removeChordToneFromSelection(midi: number): boolean {
  const id = selectedId.value;
  if (!id) return false;
  const event = findEvent(doc.value, id);
  if (!event || event.kind !== 'note') return false;
  commit(removeChordTone(doc.value, id, midi));
  return true;
}

/** 给选中音挂 / 摘演奏法。 */
function toggleSelectedArticulation(articulation: Articulation): boolean {
  const id = selectedId.value;
  if (!id) return false;
  commit(toggleArticulation(doc.value, id, articulation));
  return true;
}

/** 给选中音加倚音组（`midis` 为空 = 清除）。 */
function setSelectedGrace(midis: number[]): boolean {
  const id = selectedId.value;
  if (!id) return false;
  commit(setEventGrace(doc.value, id, midis.map(clampMidi)));
  return true;
}

/** 把选中音与紧随其后的音连成一条 slur（不影响发声）。 */
function slurSelectionToNext(): boolean {
  const id = selectedId.value;
  if (!id) return false;
  const index = doc.value.events.findIndex(event => event.id === id);
  const next = doc.value.events[index + 1];
  if (index < 0 || !next) return false;
  commit(setSlur(doc.value, id, next.id));
  return true;
}

/** 在选中音处加一个力度记号。 */
function addDynamicAtSelection(input: {
  text: string;
  level?: DynamicLevel;
  ramp?: 'cresc' | 'decresc' | 'calando';
}): boolean {
  const id = selectedId.value;
  if (!id || !findEvent(doc.value, id)) return false;
  commit(addDynamic(doc.value, { eventId: id, ...input }));
  return true;
}

/** 在选中音处换谱号（该谱表从其位置起生效）。 */
function addClefChangeAtSelection(part: 'up' | 'down', clef: ClefLike): boolean {
  const id = selectedId.value;
  if (!id || !findEvent(doc.value, id)) return false;
  commit(addClefChange(doc.value, { part, eventId: id, clef }));
  return true;
}

/** 删除一个力度记号。 */
function removeDynamicMark(id: string): void {
  commit(removeDynamic(doc.value, id));
}

/** 改拍号。 */
function setScoreTimeSignature(time: TimeSignature): void {
  commit(setTimeSignature(doc.value, time));
}

/** 改调号（五度圈位置）。 */
function setScoreKeySignature(fifths: number): void {
  commit(setKeySignature(doc.value, fifths));
}

/** 改选中音的声部。 */
function setSelectedVoice(voice: number): boolean {
  const id = selectedId.value;
  if (!id) return false;
  commit(setEventVoice(doc.value, id, voice));
  return true;
}

/** 改选中音的谱表。 */
function setSelectedStaff(staff: number): boolean {
  const id = selectedId.value;
  if (!id) return false;
  commit(setEventStaff(doc.value, id, staff));
  return true;
}

/** 给选中音显式指定临时记号（null = 清除，回到调号默认写法）。 */
function setSelectedAccidental(accidental: Accidental | null): boolean {
  const id = selectedId.value;
  if (!id) return false;
  commit(setEventAccidental(doc.value, id, accidental));
  return true;
}

/** 设 / 清选中音的手动符杠组（空 = 回到自动分组）。 */
function setSelectedBeamGroup(group: string | null): boolean {
  const id = selectedId.value;
  if (!id) return false;
  commit(setEventBeamGroup(doc.value, id, group));
  return true;
}

/** 清空整份谱（保留 BPM / 拍号 / 调号 / 谱号设置）。 */
function clearAll(): void {
  const blank = createEditorDocument({
    bpm: doc.value.bpm,
    timeSignature: doc.value.timeSignature,
    keySignature: doc.value.keySignature,
    clefs: doc.value.clefs
  });
  doc.value = blank;
  selectedId.value = null;
  persist();
}

/** 当前文档的只读视图（渲染层用它排版；返回普通 `EditorDocument`，不做深只读包装）。 */
const scoreDocument = computed<EditorDocument>(() => doc.value);

export function useScore() {
  return {
    notes,
    marks,
    bpm,
    document: scoreDocument,
    selectedId: readonly(selectedId),
    keyboardAddsNote,
    selectedDuration,
    select,
    setBpm,
    addNote,
    addRest,
    removeNote,
    setNoteMidi,
    setNoteDuration,
    setNoteDurationSpec,
    moveNote,
    canToggleTie,
    toggleTie,
    addMark,
    removeMark,
    toggleMark,
    clearMarks,
    reset,
    clearAll,
    snapshot,
    restore,
    selectedEventId,
    addChordToneToSelection,
    removeChordToneFromSelection,
    toggleSelectedArticulation,
    setSelectedGrace,
    slurSelectionToNext,
    addDynamicAtSelection,
    removeDynamicMark,
    addClefChangeAtSelection,
    setScoreTimeSignature,
    setScoreKeySignature,
    setSelectedVoice,
    setSelectedStaff,
    setSelectedAccidental,
    setSelectedBeamGroup,
    durationFraction
  };
}
