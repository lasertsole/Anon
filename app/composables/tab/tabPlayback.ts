/**
 * 吉他六线谱 -> 预览播放时间轴的适配器（纯计算，不碰 Tone / Web Audio）。
 *
 * 编辑器页的吉他视图显示的是 `TabScore`（`tabModel.ts`），而 `useTonePreview`
 * 只认 `PreviewEvent[]`（见 `audio/previewTimeline.ts`）。两边共用同一套播放引擎，
 * 中间这一层负责把「弦 + 品 + tick」翻译成「MIDI + 秒」：
 *  - 音高：`fretToMidi(staff, fret)` = 定弦 MIDI + 品位 + 变调夹；
 *  - 时机：`TabNote.onset` 是相对全曲起点的 tick，按 `tempoMap` 逐段累加成秒；
 *  - 时值：`TabNote.duration` 是四分音符数，乘以该位置的「每四分音符秒数」。
 *
 * 这样吉他视图听到的就是谱面上画着的同一份数据，而不是钢琴那套 `notes`。
 */
import { DEFAULT_PREVIEW_BPM, type PreviewEvent } from '../audio/previewTimeline.ts';
import { fracToNumber, type TempoEvent } from '../scoreModel.ts';
import { fretToMidi, type TabScore } from './tabModel.ts';

/** 每个音的收尾留白比例（与 `buildPreviewTimeline` 的普通音一致）。 */
const GAP_RATIO = 0.08;
/** 最短发声时长（秒），避免极短音符被合成器吞掉。 */
const MIN_DURATION_SEC = 0.04;
/** 默认每四分音符 tick 数（与 tabModel 的空谱一致）。 */
const DEFAULT_TICKS_PER_QUARTER = 384;

/** 一段恒速区间的秒/ tick。 */
interface TempoSegment {
  /** 本段起点（tick）。 */
  tick: number;
  /** 每 tick 的秒数。 */
  secondsPerTick: number;
}

/**
 * 把 `tempoMap` 规范成从 tick 0 开始、按 tick 升序的区间表。
 *
 * 空表 / 首段不在 0 / 非法值都退回 `fallbackBpm`（保证任何一份谱都能换算），
 * 这样适配器不会因为缺速度表而算出 `NaN` 时间。
 */
function buildTempoSegments(
  tempoMap: TempoEvent[] | undefined,
  ticksPerQuarter: number,
  fallbackBpm: number
): TempoSegment[] {
  const tpq = ticksPerQuarter > 0 ? ticksPerQuarter : DEFAULT_TICKS_PER_QUARTER;
  const bpm = Number.isFinite(fallbackBpm) && fallbackBpm > 0 ? fallbackBpm : DEFAULT_PREVIEW_BPM;
  const entries = (tempoMap ?? [])
    .filter(entry => Number.isFinite(entry.tick) && Number.isFinite(entry.usPerQuarter) && entry.usPerQuarter > 0)
    .slice()
    .sort((a, b) => a.tick - b.tick);

  const head = entries[0];
  if (!head || head.tick > 0) {
    entries.unshift({ tick: 0, usPerQuarter: 60_000_000 / bpm });
  }
  return entries.map(entry => ({
    tick: entry.tick,
    secondsPerTick: entry.usPerQuarter / 1_000_000 / tpq
  }));
}

/** 取某个 tick 所在区间的「每 tick 秒数」。 */
function paceAt(segments: TempoSegment[], tick: number): number {
  let pace = segments[0]?.secondsPerTick ?? 0;
  for (const segment of segments) {
    if (segment.tick > tick) break;
    pace = segment.secondsPerTick;
  }
  return pace;
}

/** tick -> 绝对秒（按速度表分段累加）。 */
export function tabTickToSeconds(
  tempoMap: TempoEvent[] | undefined,
  ticksPerQuarter: number,
  tick: number,
  fallbackBpm = DEFAULT_PREVIEW_BPM
): number {
  const segments = buildTempoSegments(tempoMap, ticksPerQuarter, fallbackBpm);
  if (segments.length === 0) return 0;
  let seconds = 0;
  for (let index = 0; index < segments.length; index += 1) {
    const start = segments[index]!;
    const next = segments[index + 1];
    const endTick = next ? Math.min(tick, next.tick) : tick;
    if (endTick > start.tick) seconds += (endTick - start.tick) * start.secondsPerTick;
    if (!next || tick <= next.tick) break;
  }
  return seconds;
}

/**
 * 六线谱 -> 预览事件（按时间升序；和弦的几根弦各算一个事件）。
 *
 * 休止符（`kind: 'rest'` 或 `frets` 为空）不发声。`velocity` 字段目前不参与
 * 预览（`useTonePreview` 用固定音量），保留给后续力度支持。
 */
export function tabToPreviewEvents(score: TabScore, fallbackBpm = DEFAULT_PREVIEW_BPM): PreviewEvent[] {
  const ticksPerQuarter = score.ticksPerQuarter > 0 ? score.ticksPerQuarter : DEFAULT_TICKS_PER_QUARTER;
  const segments = buildTempoSegments(score.tempoMap, ticksPerQuarter, fallbackBpm);
  const events: PreviewEvent[] = [];

  for (const staff of score.staves ?? []) {
    for (const measure of staff.measures ?? []) {
      for (const voice of measure.events ?? []) {
        for (const note of voice) {
          if (note.kind !== 'note' || note.frets.length === 0) continue;
          const beats = fracToNumber(note.duration);
          if (!(beats > 0)) continue;
          const time = tabTickToSeconds(score.tempoMap, ticksPerQuarter, note.onset, fallbackBpm);
          const quarterSec = paceAt(segments, note.onset) * ticksPerQuarter;
          const rawDuration = beats * quarterSec;
          const durationSec = Math.max(MIN_DURATION_SEC, rawDuration * (1 - GAP_RATIO));
          for (const fret of note.frets) {
            events.push({
              time,
              midi: fretToMidi(staff, fret),
              durationSec,
              noteId: note.id
            });
          }
        }
      }
    }
  }

  return events.sort((a, b) => a.time - b.time || a.midi - b.midi);
}
