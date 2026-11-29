/**
 * 全曲时间轴：tick <-> 秒，按 tempo map 分段积分。
 *
 * 本曲的 tempo map 只有 1 项（♩=216 恒定），但结构按「可分段」实现：
 * 任意 tempo 变化点都会被正确处理，播放端因此不需要知道速度是不是常数。
 * 纯函数、无 Vue 依赖，可被 Node 直接 import 做测试。
 */
import type { Score, TempoEvent } from './scoreModel.ts';

/** 某个 tick 相对曲首的秒数（对 tempo map 逐段积分）。 */
export function tickToSeconds(tempoMap: TempoEvent[], tick: number, ticksPerQuarter: number): number {
  if (ticksPerQuarter <= 0) return 0;
  const target = Math.max(0, tick);
  let seconds = 0;
  let cursorTick = 0;
  let usPerQuarter = tempoMap[0]?.usPerQuarter ?? 500000;

  for (let i = 0; i < tempoMap.length; i += 1) {
    const event = tempoMap[i]!;
    if (event.tick <= 0) {
      usPerQuarter = event.usPerQuarter;
      continue;
    }
    if (event.tick >= target) break;
    // 累计 [cursorTick, event.tick) 这一段的时长
    seconds += ((event.tick - cursorTick) / ticksPerQuarter) * (usPerQuarter / 1_000_000);
    cursorTick = event.tick;
    usPerQuarter = event.usPerQuarter;
  }
  seconds += ((target - cursorTick) / ticksPerQuarter) * (usPerQuarter / 1_000_000);
  return seconds;
}

/** 秒 -> tick（tickToSeconds 的逆运算，用于播放进度定位）。 */
export function secondsToTick(tempoMap: TempoEvent[], seconds: number, ticksPerQuarter: number): number {
  const target = Math.max(0, seconds);
  let elapsed = 0;
  let cursorTick = 0;
  let usPerQuarter = tempoMap[0]?.usPerQuarter ?? 500000;

  for (let i = 0; i < tempoMap.length; i += 1) {
    const event = tempoMap[i]!;
    if (event.tick <= 0) {
      usPerQuarter = event.usPerQuarter;
      continue;
    }
    const spanSeconds = ((event.tick - cursorTick) / ticksPerQuarter) * (usPerQuarter / 1_000_000);
    if (elapsed + spanSeconds >= target) {
      return cursorTick + ((target - elapsed) / (usPerQuarter / 1_000_000)) * ticksPerQuarter;
    }
    elapsed += spanSeconds;
    cursorTick = event.tick;
    usPerQuarter = event.usPerQuarter;
  }
  return cursorTick + ((target - elapsed) / (usPerQuarter / 1_000_000)) * ticksPerQuarter;
}

/** 一个小节的时间定位。 */
export interface MeasureTiming {
  /** 0-based 小节号。 */
  index: number;
  startTick: number;
  endTick: number;
  startSec: number;
  endSec: number;
  /** 本小节长度（tick）。 */
  lengthTicks: number;
}

/** 逐个小节的时间定位（弱起小节长度天然被尊重）。 */
export function measureTimings(score: Score): MeasureTiming[] {
  const measures = score.parts[0]?.measures ?? [];
  const out: MeasureTiming[] = [];
  let tick = 0;
  for (const measure of measures) {
    const startTick = tick;
    const endTick = tick + measure.lengthTicks;
    out.push({
      index: measure.index,
      startTick,
      endTick,
      startSec: tickToSeconds(score.tempoMap, startTick, score.ticksPerQuarter),
      endSec: tickToSeconds(score.tempoMap, endTick, score.ticksPerQuarter),
      lengthTicks: measure.lengthTicks,
    });
    tick = endTick;
  }
  return out;
}

/** 某一 tick 落在第几小节（越界时夹到首尾）。 */
export function measureIndexAtTick(score: Score, tick: number): number {
  const measures = score.parts[0]?.measures ?? [];
  let cursor = 0;
  for (const measure of measures) {
    if (tick < cursor + measure.lengthTicks) return measure.index;
    cursor += measure.lengthTicks;
  }
  return Math.max(0, measures.length - 1);
}

/** 全曲演奏时长（秒）。 */
export function totalSeconds(score: Score): number {
  return tickToSeconds(score.tempoMap, score.totalTicks, score.ticksPerQuarter);
}

/** 把秒格式化成 m:ss.S。 */
export function formatSeconds(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = safe - minutes * 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}
