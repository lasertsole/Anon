/**
 * 谱表外「加线」统计：判断某个音在当前谱号下离五线谱有多远，并统计命中数。
 *
 * 为什么单独成模块
 * ----------------
 * 同一段「遍历全曲 → 按谱号算纵向步进 → 按阈值计数」的五重循环曾在三处重复：
 * P3 报告脚本里的 `count()/far()/absurd()`，以及 `tests/clefImport.test.mjs`
 * 里手写的 `countAbsurd`。阈值一旦有一处改动，报告数字与测试守卫就会各说各话。
 * 现在判定（`isFarStep` / `isAbsurdStep`）与遍历（`countStepsWhere`）只有这一份。
 *
 * 纯函数、无 Vue / Nuxt 依赖，可被 Node 直接 import。
 */
import type { Score } from '../scoreModel.ts';
import { effectiveClefAt, stepOf } from './clefMapping.ts';

/** 「加线偏远」：步进 < -2（下方两条加线以下）或 > 10（上方四条加线以上）。 */
export function isFarStep(step: number): boolean {
  return step < -2 || step > 10;
}

/** 「加线荒谬」：步进 < -8 或 > 18（基本脱离谱表可读范围）。 */
export function isAbsurdStep(step: number): boolean {
  return step < -8 || step > 18;
}

/**
 * 统计全曲满足 `predicate(step)` 的**音高**个数。
 *
 * 遍历顺序：声部 → 小节 → 声部内音组 → 事件 → 音高。`step` 取**该事件所在 tick
 * 实际生效的谱号**（`effectiveClefAt`，含小节中途换谱号与 8va/8vb 的八度偏移）、
 * 调号与音高自带的拼写计算，即「这个音在该处应画在第几线/间」。
 *
 * 以前这里用的是 `measure.clef`（小节**起点**谱号），换谱号小节里换号之后的音会按
 * 旧谱号统计 —— 报告里的「加线偏远 / 荒谬」数目与渲染出来的谱面对不上。
 *
 * @param score 目标乐谱（只读，不修改）
 * @param predicate 步进判定
 * @returns 命中数
 */
export function countStepsWhere(score: Score, predicate: (step: number) => boolean): number {
  let count = 0;
  for (const part of score.parts) {
    for (const measure of part.measures) {
      for (const voice of measure.events) {
        for (const event of voice) {
          const clef = effectiveClefAt(measure, event.offset, part.clef);
          for (const pitch of event.pitches) {
            const step = stepOf(pitch.midi, clef, measure.keySignature, pitch.spelling);
            if (predicate(step)) count += 1;
          }
        }
      }
    }
  }
  return count;
}
