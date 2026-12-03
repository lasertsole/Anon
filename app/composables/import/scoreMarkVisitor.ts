/**
 * 「按 (声部, 小节, 小节内 offset) 就近定位一个音符事件」的通用遍历。
 *
 * 为什么需要它
 * ------------
 * `.ly` 侧抽出的记号（演奏法、拼写覆盖）都用同一套锚点表达位置：
 * `{ part, measure(1-based), offset(四分音符) }`。合并时的动作也同构：
 * 换算成 tick → 在该小节里找最近的一个音符事件（容差内）→ 就地改字段 →
 * 找不到就计入 missed。
 *
 * 这段遍历曾在 `articulations.applyNotations` 与 `lyNotation.applySpellingMarks`
 * 里各写一遍，容差比较、`< bestDistance` 的 tie-break、越界小节的处理都得
 * 同步维护。现在只有这一份。
 *
 * **不适用**于 `applyClefMarks`：那是小节级状态机（按 offset 排序、跨小节
 * 携带 pending、写 `Measure.clef` / `clefChange`），根本不找事件，硬套会改变行为。
 *
 * 纯函数、无 Vue 依赖，可被 Node 直接 import。
 */
import type { Measure, NoteEvent, Part, Score } from '../scoreModel.ts';

/** 记号锚点（`measure` 为 1-based，`offset` 为小节内四分音符数）。 */
export interface MarkAnchor {
  part: 'up' | 'down';
  measure: number;
  offset: number;
}

/** 一次命中的定位结果。 */
export interface LocatedEvent {
  /** 记号所在小节。 */
  measure: Measure;
  /** 命中的音符事件。 */
  event: NoteEvent;
  /** 记号换算到小节内的 tick。 */
  tick: number;
  /** 记号 tick 与事件 offset 的距离（<= 容差）。 */
  distance: number;
}

/** 遍历选项。 */
export interface VisitNoteMarksOptions<M extends MarkAnchor> {
  /** 匹配容差（tick，含边界）。 */
  tolerance: number;
  /**
   * 声部不存在时是否计入 `missed`。
   *
   * 默认 `true`（演奏法合并的口径）；拼写合并历史上对未知声部是「静默丢弃、
   * 不计数」，显式传 `false` 保持原口径。
   */
  missOnUnknownPart?: boolean;
  /** 附加过滤：事件是否可接受（拼写需要比较音级）。纯函数，不得有副作用。 */
  accept?: (event: NoteEvent, mark: M) => boolean;
  /** 命中后的动作；返回 `false` 表示这条记号实际未生效（计入 missed）。 */
  onHit: (mark: M, hit: LocatedEvent) => boolean;
}

/** 遍历结果。 */
export interface VisitNoteMarksResult {
  /** `onHit` 返回 true 的记号数。 */
  applied: number;
  /** 没有命中或 `onHit` 返回 false 的记号数。 */
  missed: number;
}

/**
 * 在指定声部里定位离 `mark` 最近的音符事件。
 *
 * tie-break 与实现序严格保持历史行为：按 `measure.events`（声部顺序）与事件顺序
 * 扫描，`distance < bestDistance` 才替换 —— 平局取**先遇到**的那个。
 *
 * @param part 已解析的声部
 * @param mark 记号锚点
 * @param ticksPerQuarter 每四分音符 tick 数
 * @param tolerance 容差（tick）
 * @param accept 附加过滤
 */
function locateInPart<M extends MarkAnchor>(
  part: Part,
  mark: M,
  ticksPerQuarter: number,
  tolerance: number,
  accept?: (event: NoteEvent) => boolean
): LocatedEvent | undefined {
  const measure = part.measures[mark.measure - 1];
  if (!measure) return undefined;

  const tick = Math.round(mark.offset * ticksPerQuarter);
  let best: LocatedEvent | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const voice of measure.events) {
    for (const event of voice) {
      if (event.kind !== 'note') continue;
      const distance = Math.abs(event.offset - tick);
      if (distance > tolerance || distance >= bestDistance) continue;
      if (accept && !accept(event)) continue;
      bestDistance = distance;
      best = { measure, event, tick, distance };
    }
  }

  return best;
}

/**
 * 解析声部并定位最近的音符事件（不计数，供单条查询使用）。
 *
 * @param score 目标乐谱
 * @param mark 记号锚点
 * @param tolerance 容差（tick）
 * @param accept 附加过滤
 */
export function locateNearestNoteEvent<M extends MarkAnchor>(
  score: Score,
  mark: M,
  tolerance: number,
  accept?: (event: NoteEvent, mark: M) => boolean
): LocatedEvent | undefined {
  const part = score.parts.find(item => item.id === mark.part);
  if (!part) return undefined;
  return locateInPart(part, mark, score.ticksPerQuarter, tolerance, accept ? event => accept(event, mark) : undefined);
}

/**
 * 按锚点顺序遍历记号，逐条定位并就地执行 `onHit`，同时统计 applied / missed。
 *
 * 语义要点（与迁移前逐条一致）：
 *  - 声部不存在：`missOnUnknownPart` 决定计 missed 还是跳过；
 *  - 小节不存在（越界 / 负数）：计 missed；
 *  - 容差内找不到事件：计 missed；
 *  - `onHit` 返回 false：计 missed（例如演奏法种类全部无法识别）。
 *
 * @param score 目标乐谱
 * @param marks 记号列表（按原顺序处理）
 * @param options 容差 / 过滤 / 命中动作
 */
export function visitNoteMarks<M extends MarkAnchor>(
  score: Score,
  marks: M[],
  options: VisitNoteMarksOptions<M>
): VisitNoteMarksResult {
  const missOnUnknownPart = options.missOnUnknownPart ?? true;
  let applied = 0;
  let missed = 0;

  for (const mark of marks) {
    const part = score.parts.find(item => item.id === mark.part);
    if (!part) {
      if (missOnUnknownPart) missed += 1;
      continue;
    }

    const hit = locateInPart(
      part,
      mark,
      score.ticksPerQuarter,
      options.tolerance,
      options.accept ? event => options.accept!(event, mark) : undefined
    );

    if (!hit) {
      missed += 1;
      continue;
    }

    if (options.onHit(mark, hit)) applied += 1;
    else missed += 1;
  }

  return { applied, missed };
}
