/**
 * 把 .ly 侧抽出的演奏法记号（断奏 / 保持音 / 颤音 / 延长记号）合并进 Score。
 *
 * 为什么需要单独一步：MIDI 只记录「音高 + 起止 + 力度」，**不记录**断奏、
 * 延长记号这类演奏法（LilyPond 只是按记谱时值原样写出去）。这份曲子有近 300 处
 * 断奏、8 处延长记号，如果不补进模型，播放时整首曲子会「糊成一片」。
 *
 * 记号位置来自 tools/extract_dynamics.py：`（小节号, 小节内四分音符偏移）`。
 * 合并时按 tick 就近匹配（容差 1/4 拍），匹配不到就丢弃并计数，绝不静默错配。
 */
import type { Articulation, Score } from '../scoreModel.ts';

/** 一条演奏法记号。 */
export interface NotationInput {
  part: 'up' | 'down';
  /** 1-based 小节号。 */
  measure: number;
  /** 小节内位置（单位：四分音符）。 */
  offset: number;
  /** 记号类型列表。 */
  kinds: string[];
}

/** 合并结果。 */
export interface NotationMergeResult {
  /** 成功合并到事件上的记号条数。 */
  applied: number;
  /** 找不到对应事件的条数。 */
  missed: number;
}

/** 字符串 -> 模型里的演奏法枚举。 */
function toArticulation(kind: string): Articulation | undefined {
  switch (kind) {
    case 'staccato':
      return 'staccato';
    case 'tenuto':
      return 'tenuto';
    case 'accent':
      return 'accent';
    case 'fermata':
      return 'fermata';
    case 'trill':
      return 'trill';
    default:
      return undefined;
  }
}

/**
 * 把演奏法记号合并进乐谱（就地修改事件）。
 *
 * @param score 目标乐谱（事件的 offset 是相对小节起点的 tick）
 * @param notations 记号列表
 */
export function applyNotations(score: Score, notations: NotationInput[]): NotationMergeResult {
  const tpq = score.ticksPerQuarter;
  const tolerance = Math.max(1, Math.round(tpq / 4));
  let applied = 0;
  let missed = 0;

  for (const notation of notations) {
    const part = score.parts.find((item) => item.id === notation.part);
    if (!part) {
      missed += 1;
      continue;
    }
    const measure = part.measures[notation.measure - 1];
    if (!measure) {
      missed += 1;
      continue;
    }
    const targetTicks = Math.round(notation.offset * tpq);
    let target: { articulations?: Articulation[] } | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind !== 'note') continue;
        const distance = Math.abs(event.offset - targetTicks);
        if (distance <= tolerance && distance < bestDistance) {
          bestDistance = distance;
          target = event;
        }
      }
    }
    if (!target) {
      missed += 1;
      continue;
    }
    const kinds = notation.kinds
      .map(toArticulation)
      .filter((kind): kind is Articulation => Boolean(kind));
    if (kinds.length === 0) {
      missed += 1;
      continue;
    }
    const existing = new Set(target.articulations ?? []);
    for (const kind of kinds) existing.add(kind);
    target.articulations = [...existing];
    applied += 1;
  }

  return { applied, missed };
}
