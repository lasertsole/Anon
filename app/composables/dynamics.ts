/**
 * 力度层：把谱面的 55 个力度记号变成「时间轴上的力度曲线」。
 *
 * 参考 MIDI 的 velocity 全是 127（源文件主动移除了 Dynamic_performer），
 * 所以力度**不能**从 MIDI 拿，只能从记谱记号重建：
 *  - 单点记号 p / pp / f / ff 是档位；
 *  - `cresc.` / `decresc.` / `calando` 是文字渐变（本曲没有 < > 发夹），
 *    实现为「从当前档位线性过渡到下一个记号」；
 *  - `sf` 是局部突强：只抬高它所在的那个（和弦）音的力度，不改变后面的档位；
 *  - `fp` 是「强后即弱」：记号处的音强，紧接着回落到原档位。
 *
 * 纯函数、无 Vue 依赖，可被 Node 直接 import 做测试。
 */

/** 记号来源（由 tools/extract_dynamics.py 从 .ly 抽出）。 */
export interface DynamicMarkInput {
  /** 声部（钢琴上力度对双手生效，保留字段是为了追溯来源）。 */
  part: 'up' | 'down';
  /** 1-based 小节号（与 .ly 里 `%N` 注释的 N+1 对齐）。 */
  measure: number;
  /** 小节内位置（单位：四分音符）。 */
  offset: number;
  /** 记号文本。 */
  text: string;
  /** 记号种类。 */
  kind: 'level' | 'accent' | 'ramp' | 'text';
}

/** 力度记号文件格式。 */
export interface DynamicMarkFile {
  source: string;
  count: number;
  counts: Record<string, number>;
  marks: DynamicMarkInput[];
}

/** 档位 -> velocity（0-127）。数值按「p 段峰值约为 ff 段一半」标定。 */
export const LEVEL_VELOCITY: Record<string, number> = {
  pp: 26,
  p: 50,
  mp: 64,
  mf: 80,
  f: 96,
  ff: 118
};

/** 档位排序（用于计算「上一档 / 下一档」），必须与 `LEVEL_VELOCITY` 的强弱顺序一致。 */
const LEVEL_ORDER = ['pp', 'p', 'mp', 'mf', 'f', 'ff'];

/**
 * 记号匹配窗口的分母：匹配窗口 = 一个四分音符 / 该分母（即 1/16 拍容差）。
 * 用于吸收和弦内的 tick 抖动。
 */
export const MARK_MATCH_WINDOW_DENOM = 4;

/** 突强（sf）力度。 */
const ACCENT_VELOCITY = 112;
/** fp 的起音力度。 */
const FP_ATTACK_VELOCITY = 108;

/** 一段力度曲线。 */
export interface DynamicShape {
  /** 控制点（tick 升序）；段内线性插值。 */
  points: Array<{ tick: number; velocity: number }>;
  /** 突强位置：tick -> 力度。 */
  accents: Array<{ tick: number; velocity: number }>;
  /** 取某个 tick 的力度（不含突强）。 */
  velocityAt(tick: number): number;
  /** 取某个音的力度：突强优先。 */
  velocityFor(tick: number): number;
  /** tick 处的记号文本（用于 UI 显示）。 */
  markAt(tick: number): string | undefined;
  /** 记号的绝对 tick 位置（含文本），供渲染层画记号。 */
  placements: Array<{ tick: number; text: string; kind: DynamicMarkInput['kind'] }>;
}

/** 构造力度曲线所需的几何信息。 */
export interface DynamicShapeOptions {
  /** 每四分音符 tick 数。 */
  ticksPerQuarter: number;
  /** 每个小节（0-based）的起始 tick。 */
  measureStartTicks: number[];
  /** 没有显式记号时的默认档位（默认 mf）。 */
  defaultLevel?: string;
  /** 渐变找不到下一个记号时，默认延续几小节。 */
  rampFallbackMeasures?: number;
}

/** 把「小节号 + 小节内偏移」换算成绝对 tick。 */
export function tickOfMark(mark: DynamicMarkInput, options: DynamicShapeOptions): number {
  const index = Math.max(0, Math.min(options.measureStartTicks.length - 1, mark.measure - 1));
  const base = options.measureStartTicks[index] ?? 0;
  return base + Math.round(mark.offset * options.ticksPerQuarter);
}

/** 档位 -> 相邻档位（按 `LEVEL_ORDER` 的强弱顺序升降一档）。 */
export function stepLevel(level: string, direction: 1 | -1): string {
  const index = LEVEL_ORDER.indexOf(level);
  if (index < 0) return level;
  const next = Math.min(LEVEL_ORDER.length - 1, Math.max(0, index + direction));
  return LEVEL_ORDER[next]!;
}

/** 已定位到绝对 tick 的记号。 */
type PlacedMark = DynamicMarkInput & { tick: number };

/**
 * 记号策略的运行上下文：策略就地读写这些字段。
 *
 * 三个数组是「输出累积器」，`currentLevel` 是唯一跨记号状态：
 * 档位记号覆盖它，找不到后继档位的渐变把它推一档。
 */
interface MarkRuntime {
  readonly tpq: number;
  readonly fallbackMeasures: number;
  readonly placed: PlacedMark[];
  readonly points: Array<{ tick: number; velocity: number }>;
  readonly accents: Array<{ tick: number; velocity: number }>;
  currentLevel: string;
}

/** 一种记号种类的处理方式（`createDynamicShape` 主循环查表分派）。 */
interface MarkStrategy {
  apply(mark: PlacedMark, index: number, runtime: MarkRuntime): void;
}

/** 档位记号（p / f / pp / ff …）：直接改档，并在记号处落一个控制点。 */
const levelStrategy: MarkStrategy = {
  apply(mark, _index, runtime) {
    if (LEVEL_VELOCITY[mark.text] === undefined) return;
    runtime.currentLevel = mark.text;
    runtime.points.push({ tick: mark.tick, velocity: LEVEL_VELOCITY[mark.text]! });
  }
};

/** 突强记号：`sf` 只抬当前音；`fp` 强后即弱（半个四分音符后回落）。 */
const accentStrategy: MarkStrategy = {
  apply(mark, _index, runtime) {
    if (mark.text === 'fp') {
      runtime.accents.push({ tick: mark.tick, velocity: FP_ATTACK_VELOCITY });
      // 强后即弱：记号处强，半个四分音符后回落到「弱」档（fp 的 p 是字面意思）
      runtime.points.push({ tick: mark.tick, velocity: FP_ATTACK_VELOCITY });
      const dropTo = Math.min(LEVEL_VELOCITY[runtime.currentLevel] ?? 80, LEVEL_VELOCITY.p ?? 50);
      runtime.points.push({ tick: mark.tick + Math.round(runtime.tpq / 2), velocity: dropTo });
      return;
    }
    runtime.accents.push({ tick: mark.tick, velocity: ACCENT_VELOCITY });
  }
};

/** 文字渐变：`cresc.` 升、其余（`decresc.` / `calando`）降；目标为下一个档位记号。 */
const rampStrategy: MarkStrategy = {
  apply(mark, index, runtime) {
    const direction: 1 | -1 = mark.text === 'cresc.' ? 1 : -1;
    // 渐变目标：下一个「档位」记号，否则按默认小节数推一档
    const nextLevel = runtime.placed.slice(index + 1).find(candidate => candidate.kind === 'level');
    const startVelocity = LEVEL_VELOCITY[runtime.currentLevel] ?? 80;
    const endTick = nextLevel ? nextLevel.tick : mark.tick + runtime.fallbackMeasures * Math.round(runtime.tpq * 4);
    const endLevel = nextLevel ? nextLevel.text : stepLevel(runtime.currentLevel, direction);
    let endVelocity = LEVEL_VELOCITY[endLevel] ?? startVelocity;
    // cresc. 必须真的变强：若下一个档位不高（例如谱面又写回 p），退一档处理
    if (direction === 1 && endVelocity <= startVelocity) {
      endVelocity = LEVEL_VELOCITY[stepLevel(runtime.currentLevel, 1)] ?? startVelocity + 16;
    } else if (direction === -1 && endVelocity >= startVelocity) {
      endVelocity = LEVEL_VELOCITY[stepLevel(runtime.currentLevel, -1)] ?? Math.max(startVelocity - 16, 0);
    }
    runtime.points.push({ tick: mark.tick, velocity: startVelocity });
    if (endTick > mark.tick) runtime.points.push({ tick: endTick, velocity: endVelocity });
    if (!nextLevel) runtime.currentLevel = endLevel;
  }
};

/** 文本记号（dolce / Allegro）：不改变力度，只做标注。 */
const textStrategy: MarkStrategy = {
  apply() {
    // 位置/文本已由 `createDynamicShape` 记入 placements，这里不产生控制点
  }
};

/** 记号种类 -> 策略。新增种类只需在这里加一条，不再往主循环里堆 `if`。 */
const MARK_STRATEGIES: Record<DynamicMarkInput['kind'], MarkStrategy> = {
  level: levelStrategy,
  accent: accentStrategy,
  ramp: rampStrategy,
  text: textStrategy
};

/**
 * 由记号列表构造力度曲线。
 *
 * 所有记号（含左右手）都参与同一条曲线：钢琴上 `p` 是整架琴的力度，
 * 不是某一只手的属性。
 */
export function createDynamicShape(marks: DynamicMarkInput[], options: DynamicShapeOptions): DynamicShape {
  const tpq = options.ticksPerQuarter;
  const defaultLevel = options.defaultLevel ?? 'mf';
  const fallbackMeasures = options.rampFallbackMeasures ?? 4;

  const placed = marks.map(mark => ({ ...mark, tick: tickOfMark(mark, options) })).sort((a, b) => a.tick - b.tick);

  const points: Array<{ tick: number; velocity: number }> = [{ tick: 0, velocity: LEVEL_VELOCITY[defaultLevel] ?? 80 }];
  const accents: Array<{ tick: number; velocity: number }> = [];
  const placements: Array<{ tick: number; text: string; kind: DynamicMarkInput['kind'] }> = [];
  const markTexts: Array<{ tick: number; text: string }> = [];
  const runtime: MarkRuntime = { tpq, fallbackMeasures, placed, points, accents, currentLevel: defaultLevel };

  for (let i = 0; i < placed.length; i += 1) {
    const mark = placed[i]!;
    placements.push({ tick: mark.tick, text: mark.text, kind: mark.kind });
    markTexts.push({ tick: mark.tick, text: mark.text });
    // 查表分派：各类记号的读写都在自己的策略里，主循环只剩「定位 + 记账 + 调用」。
    MARK_STRATEGIES[mark.kind].apply(mark, i, runtime);
  }

  points.sort((a, b) => a.tick - b.tick);
  accents.sort((a, b) => a.tick - b.tick);

  const velocityAt = (tick: number): number => {
    if (points.length === 0) return 80;
    if (tick <= points[0]!.tick) return points[0]!.velocity;
    let previous = points[0]!;
    for (const point of points) {
      if (point.tick === previous.tick) continue;
      if (point.tick >= tick) {
        const span = point.tick - previous.tick;
        if (span <= 0) return point.velocity;
        const ratio = (tick - previous.tick) / span;
        return previous.velocity + (point.velocity - previous.velocity) * ratio;
      }
      previous = point;
    }
    return previous.velocity;
  };

  const velocityFor = (tick: number): number => {
    const base = velocityAt(tick);
    // 突强只作用于记号处的那个音（容差 1/16 拍，兼容和弦内的 tick 抖动）
    const accent = accents.find(item => Math.abs(item.tick - tick) <= Math.round(tpq / MARK_MATCH_WINDOW_DENOM));
    return accent ? Math.max(base, accent.velocity) : base;
  };

  return {
    points,
    accents,
    velocityAt,
    velocityFor,
    markAt: (tick: number) =>
      markTexts.find(item => Math.abs(item.tick - tick) <= Math.round(tpq / MARK_MATCH_WINDOW_DENOM))?.text,
    placements
  };
}

/** 统计力度记号文件里的各类记号数量。 */
export function countMarks(file: DynamicMarkFile): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const mark of file.marks) counts[mark.text] = (counts[mark.text] ?? 0) + 1;
  return counts;
}

/** 文件中「单点档位 + 突强」的数量（= 谱面的 55 个力度记号）。 */
export function countDynamicMarks(file: DynamicMarkFile): number {
  return file.marks.filter(mark => mark.kind === 'level' || mark.kind === 'accent').length;
}
