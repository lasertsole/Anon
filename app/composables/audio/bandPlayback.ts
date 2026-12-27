/**
 * 总谱播放：把 BandScore 的每个声部按 onset 合并成一条时间轴（齐奏）。
 *
 * 这一层是**纯计算 + 可注入输出**，不直接碰 Tone：
 *  - `buildBandPreviewEvents()`：BandScore → `BandPlayEvent[]`（秒 + 实际音高 + 声部 id），
 *    时间换算复用 `tabPlayback.tabTickToSeconds()`（同一个 tempoMap → 秒的分段累加），
 *    所以总谱、钢琴、吉他、鼓四条路径听到的是同一个时间轴；
 *  - `playBand()`：把事件逐个交给调用方给的 `BandVoiceSink`（各乐器音色引擎的适配点）。
 *    钢琴 / 吉他 / 贝斯 / 鼓各自的音色由 sink 按 `partId` 选（`useTonePlayback`、
 *    `drumVoices` 等既有适配器都实现成 sink 即可），本模块不重复实现合成。
 *
 * 纯 TS、无 Vue / Nuxt 依赖，可被 Node 直接 import 测试。
 */
import { fracToNumber, type BandScore } from '../scoreModel.ts';
import { DEFAULT_PREVIEW_BPM, type PreviewEvent } from './previewTimeline.ts';
import { tabTickToSeconds } from '../tab/tabPlayback.ts';

/** 每个音的收尾留白比例（与编辑器预览 / 六线谱适配器一致）。 */
const GAP_RATIO = 0.08;
/** 最短发声时长（秒）。 */
const MIN_DURATION_SEC = 0.04;

/** 总谱里的一个发声事件：`PreviewEvent` + 声部 id（决定音色）。 */
export interface BandPlayEvent extends PreviewEvent {
  /** 声部 id（'piano' | 'guitar' | 'bass' | 'drum'）。 */
  partId: string;
  /** 所属小节（0-based）：按小节分段时间的乐器主次时用它定位。 */
  measureIndex: number;
  /** 力度 0-127（缺省 96，与播放计划的默认值一致）。 */
  velocity: number;
}

/** 总谱播放时间轴。 */
export interface BandPlaybackPlan {
  events: BandPlayEvent[];
  /** 最后一个音结束的时刻（秒）。 */
  totalSec: number;
}

/**
 * BandScore → 齐奏时间轴。
 *
 * 鼓件不是音高：`midi` 在这里仍是 **GM 打击乐 key**（`DRUM_MIDI`），由 sink 按
 * `partId === 'drum'` 派发给鼓音色；其余乐器的 `midi` 是实际音高（concert）。
 */
export function buildBandPreviewEvents(score: BandScore, fallbackBpm = DEFAULT_PREVIEW_BPM): BandPlaybackPlan {
  const events: BandPlayEvent[] = [];
  const tpq = score.ticksPerQuarter > 0 ? score.ticksPerQuarter : 384;

  // 各声部的小节边界由 `bandScore.alignBandParts()` 统一过，所以按小节号对齐取起点
  const measureStarts: number[] = [];
  {
    let tick = 0;
    const reference = score.parts[0]?.measures ?? [];
    for (const measure of reference) {
      measureStarts.push(tick);
      tick += measure.lengthTicks;
    }
  }

  let totalSec = 0;
  for (const part of score.parts) {
    let measureStart = 0;
    for (const [index, measure] of part.measures.entries()) {
      const start = measureStarts[index] ?? measureStart;
      for (const voice of measure.events) {
        for (const event of voice) {
          if (event.kind !== 'note' || event.pitches.length === 0) continue;
          const beats = fracToNumber(event.duration);
          if (!(beats > 0)) continue;
          const onset = start + event.offset;
          const time = tabTickToSeconds(score.tempoMap, tpq, onset, fallbackBpm);
          const nextTime = tabTickToSeconds(score.tempoMap, tpq, onset + tpq, fallbackBpm);
          const quarterSec = Math.max(1e-6, nextTime - time);
          const durationSec = Math.max(MIN_DURATION_SEC, beats * quarterSec * (1 - GAP_RATIO));
          for (const pitch of event.pitches) {
            events.push({
              time,
              midi: pitch.midi,
              durationSec,
              noteId: event.id,
              partId: part.id,
              measureIndex: index,
              velocity: event.velocity ?? 96
            });
            totalSec = Math.max(totalSec, time + durationSec);
          }
        }
      }
      measureStart += measure.lengthTicks;
    }
  }

  events.sort((a, b) => a.time - b.time || a.partId.localeCompare(b.partId) || a.midi - b.midi);
  return { events, totalSec };
}

/** 一个乐器音色引擎的最小接口（各乐器适配器的接入点）。 */
export interface BandVoiceSink {
  /** 排一个音：`partId` 决定音色，`midi` 是实际音高（鼓是 GM 打击乐 key）。 */
  schedule(event: BandPlayEvent): void;
  /** 停止（可选）：实现方清掉已排的事件。 */
  stop?(): void;
}

/**
 * 齐奏播放：把所有声部的音符按 onset 顺序喂给 `sink`。
 *
 * 返回时间轴本身，便于 UI 画进度 / 决定何时复位高亮。真正的发声（Tone.Part、鼓采样等）
 * 由 `sink` 完成 —— 这样同一份总谱可以分别喂给「监听播放」和「离线渲染导出」两条链路，
 * 而不需要在播放层写两遍调度。
 */
export function playBand(
  score: BandScore,
  sink: BandVoiceSink,
  options: { fallbackBpm?: number } = {}
): BandPlaybackPlan {
  const plan = buildBandPreviewEvents(score, options.fallbackBpm ?? DEFAULT_PREVIEW_BPM);
  for (const event of plan.events) sink.schedule(event);
  return plan;
}
