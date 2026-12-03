/**
 * 力度曲线逐点快照（E 项「Strategy 化」的守门用例）。
 *
 * 背景：`createDynamicShape` 主循环曾是三段并列 `if (kind === ...)`，accent 内特判
 * fp、ramp 内特判方向。改成 `Map<DynamicKind, MarkStrategy>` 查表分派时，任何
 * 「顺序变了 / 少 push 一个点 / 取整位置变了」都会让力度数值悄悄漂移——而
 * `dynamics.test.mjs` 的断言只覆盖少数记号，抓不住整条曲线。
 *
 * 这里固化的是**改前改后逐点一致**的真值（`tests/data/dynamics-curve-snapshot.json`）：
 *  - 控制点 / 突强 / 记号位置：逐字段全等；
 *  - 0..末端每 64 tick 的 `velocityFor`：逐点 `Object.is` 相等。
 *
 * 真值由 `pathetique-dynamics.json`（55 个力度记号 + 文本记号）在真实 MIDI 谱上算出，
 * 覆盖 p/pp/ff/f/sf/fp/cresc./decresc./calando 全部分支。曲线一旦漂移，这里必红。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { createDynamicShape } from '../app/composables/dynamics.ts';
import { measureStartTicks } from '../app/composables/scoreModel.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';

const SNAPSHOT = JSON.parse(readFileSync(new URL('./data/dynamics-curve-snapshot.json', import.meta.url), 'utf8'));
const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const FILE = JSON.parse(readFileSync(new URL('../app/assets/data/pathetique-dynamics.json', import.meta.url), 'utf8'));

const { score } = importMidi(DATA);
const shape = createDynamicShape(FILE.marks, {
  ticksPerQuarter: score.ticksPerQuarter,
  measureStartTicks: measureStartTicks(score)
});

describe('力度曲线逐点快照', () => {
  it('控制点 / 突强 / 记号位置与快照完全一致', () => {
    assert.deepEqual(shape.points, SNAPSHOT.points, '控制点漂移');
    assert.deepEqual(shape.accents, SNAPSHOT.accents, '突强漂移');
    assert.deepEqual(shape.placements, SNAPSHOT.placements, '记号位置/文本漂移');
  });

  it(`每 ${SNAPSHOT.step} tick 的 velocityFor 逐点相等（${SNAPSHOT.velocities.length} 点）`, () => {
    assert.equal(SNAPSHOT.velocities.length, Math.floor(SNAPSHOT.end / SNAPSHOT.step) + 1);
    let checked = 0;
    for (let index = 0; index < SNAPSHOT.velocities.length; index += 1) {
      const tick = index * SNAPSHOT.step;
      assert.equal(shape.velocityFor(tick), SNAPSHOT.velocities[index], `tick ${tick} 力度漂移`);
      checked += 1;
    }
    assert.equal(checked, SNAPSHOT.velocities.length);
  });
});
