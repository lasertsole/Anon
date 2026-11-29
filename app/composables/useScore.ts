/**
 * 共享乐谱状态（composable 单例）。
 * 谱面渲染、拖动编辑、键盘弹奏、播放都读写同一份音符数组。
 */
import {
  SCALE,
  createSampleMelody,
  nextNoteId,
  type NoteDuration,
  type ScoreNote,
} from '@/composables/score';
import { playNote } from '@/composables/usePianoPlayer';

const notes = ref<ScoreNote[]>(createSampleMelody());
const selectedId = ref<string | null>(null);
/** 弹奏模式：键盘按键时是否同时把音符加入谱面。 */
const keyboardAddsNote = ref<boolean>(true);
/** 新增音符使用的时值。 */
const selectedDuration = ref<NoteDuration>('quarter');

function clampMidi(midi: number): number {
  return Math.min(SCALE[SCALE.length - 1]!, Math.max(SCALE[0]!, midi));
}

/** 选中音符。 */
function select(id: string | null): void {
  selectedId.value = id;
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
  return note;
}

/** 删除音符。 */
function removeNote(id: string): void {
  const index = notes.value.findIndex((n) => n.id === id);
  if (index < 0) return;
  notes.value.splice(index, 1);
  if (selectedId.value === id) selectedId.value = null;
}

/** 更新音符音高（拖动用）。 */
function setNoteMidi(id: string, midi: number): void {
  const note = notes.value.find((n) => n.id === id);
  if (!note) return;
  note.midi = clampMidi(midi);
}

/** 更新音符时值。 */
function setNoteDuration(id: string, duration: NoteDuration): void {
  const note = notes.value.find((n) => n.id === id);
  if (note) note.duration = duration;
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
}

/** 重置为示例旋律。 */
function reset(): void {
  notes.value = createSampleMelody();
  selectedId.value = null;
}

export function useScore() {
  return {
    notes: readonly(notes) as Ref<ScoreNote[]>,
    selectedId: readonly(selectedId),
    keyboardAddsNote,
    selectedDuration,
    select,
    addNote,
    removeNote,
    setNoteMidi,
    setNoteDuration,
    moveNote,
    reset,
  };
}
