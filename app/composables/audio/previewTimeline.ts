/**
 * 编辑器预览旋律的时间轴（纯计算，不碰 Tone / Web Audio）。
 *
 * 从旧的 `usePianoPlayer.play()` 里抽出来的那段逻辑：按 `buildPlaybackOrder()`
 * 展开反复记号，再把「延音线」合并成一次击弦，最后得到一串绝对秒数事件。
 * 抽成独立模块的两个理由：
 *  1) 它是**数据**，不是音频；抽出来之后 Node 里可以直接测反复/连音语义；
 *  2) `useTonePreview` 只负责把事件喂给 Tone `Part`，职责更清楚。
 */
import { DURATION_BEATS, type RepeatMark, type ScoreNote } from '../score.ts';
import { buildPlaybackOrder } from '../repeatNavigation.ts';

/** 预览旋律里的一个发声事件（秒，相对序列起点）。 */
export interface PreviewEvent {
  time: number;
  midi: number;
  durationSec: number;
  /** 高亮用的音符 id。 */
  noteId: string;
}

/** 预览旋律默认速度（编辑器 BPM 由调用方传入）。 */
export const DEFAULT_PREVIEW_BPM = 120;

/**
 * 由谱面音符 + 反复记号生成预览时间轴。
 *
 * 连音：播放顺序里的下一个音就是谱面上的下一个同音高音符时，时值相加、
 * 只击弦一次（跨反复跳转的两个音不合并，避免跳回时出现错误的长音）。
 */
export function buildPreviewTimeline(
  notes: ScoreNote[],
  bpm = DEFAULT_PREVIEW_BPM,
  marks: RepeatMark[] = [],
): { events: PreviewEvent[]; totalSec: number } {
  const order = buildPlaybackOrder(notes.length, marks);
  const beatSec = 60 / Math.max(1, bpm);
  const events: PreviewEvent[] = [];
  let cursor = 0;
  let time = 0;

  while (cursor < order.length) {
    const noteIndex = order[cursor]!;
    const note = notes[noteIndex];
    if (!note) break;

    const nextIndex = order[cursor + 1];
    const nextNote = nextIndex === undefined ? undefined : notes[nextIndex];
    const tied =
      Boolean(note.tieToNext) &&
      nextIndex === noteIndex + 1 &&
      Boolean(nextNote) &&
      nextNote!.midi === note.midi;

    let durationSec = DURATION_BEATS[note.duration] * beatSec;
    if (tied) durationSec += DURATION_BEATS[nextNote!.duration] * beatSec;

    // 普通音留一点间隙，连音不留（与旧引擎一致）
    const gap = tied ? 0 : durationSec * 0.08;
    events.push({
      time,
      midi: note.midi,
      durationSec: Math.max(0.04, durationSec - gap),
      noteId: note.id,
    });

    time += durationSec;
    cursor += tied ? 2 : 1;
  }

  return { events, totalSec: time };
}
