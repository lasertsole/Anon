/**
 * 鼓谱 -> 预览事件适配器（纯计算，不碰 Tone / Web Audio）。
 *
 * 编辑器鼓视图显示的是 `DrumScore`，播放却走和钢琴 / 吉他同一条 `useTonePreview`。
 * 这里只做两件事：
 *  1) 时机：`DrumNote.onset`（tick）按 `bpm + ticksPerQuarter` 换算成绝对秒；
 *  2) 音色 key：`DrumNote.drum` 映射成通用 MIDI 打击编号，写进 `PreviewEvent.midi`
 *     （播放器按这个 key 选 kick / snare / hihat 等合成声，不当音高用）。
 *
 * 与 `tabPlayback.ts` 同规格：输出按时间升序，`durationSec` 取该鼓件的自然衰减长度，
 * 只用于「整段何时播完」的估算，真正的尾音长度由音色本身决定。
 */
import type { PreviewEvent } from '../audio/previewTimeline.ts';
import { DRUM_MIDI, type DrumKind, type DrumScore } from './drumModel.ts';

/**
 * 各鼓件的自然衰减长度（秒）。
 *
 * kick / tom 的低频余振长一些，hihat 极短，crash 最长。这些值只影响
 * `PreviewEvent.durationSec`（总时长估算），音色实现在 `audio/drumVoices.ts`。
 */
export const DRUM_DECAY_SEC: Record<DrumKind, number> = {
  kick: 0.35,
  snare: 0.16,
  hihat: 0.05,
  tom1: 0.22,
  tom2: 0.24,
  floor: 0.3,
  ride: 0.6,
  crash: 0.9
};

/**
 * tick -> 秒。
 *
 * 全曲单一速度（`DrumScore.bpm`），所以不需要钢琴谱那套分段 `tempoMap`。
 */
export function drumTickToSeconds(score: DrumScore, tick: number): number {
  const ticksPerSecond = (score.ticksPerQuarter * Math.max(1, score.bpm)) / 60;
  return tick / ticksPerSecond;
}

/**
 * 由鼓谱生成预览时间轴。
 *
 * 每个 `DrumNote` 产一个事件；同一时刻的多件鼓（例如 kick + hihat 同时）各产一个，
 * 播放层靠 `Tone.Part` 的同一 time 并发触发。返回的数组按 `(time, midi)` 稳定排序，
 * 便于测试与高亮游标推进。
 */
export function buildDrumPreviewEvents(score: DrumScore): PreviewEvent[] {
  const events: PreviewEvent[] = [];
  for (const measure of score.measures) {
    for (const note of measure.notes) {
      events.push({
        time: drumTickToSeconds(score, note.onset),
        midi: DRUM_MIDI[note.drum],
        durationSec: DRUM_DECAY_SEC[note.drum] ?? 0.2,
        noteId: note.id
      });
    }
  }
  events.sort((a, b) => a.time - b.time || a.midi - b.midi);
  return events;
}

/** 整段鼓谱的时长（秒）：最后一个事件的起点 + 它的衰减长度。 */
export function drumPreviewDuration(events: PreviewEvent[]): number {
  return events.reduce((max, event) => Math.max(max, event.time + event.durationSec), 0);
}
