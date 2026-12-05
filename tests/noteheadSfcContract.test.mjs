/**
 * 符头比例契约（SFC 侧）：模板必须使用 noteheadGeometry 的比例常量，
 * 防止以后又把 rx/ry 或描边写死回旧值（旧的 0.62/0.44 会画出偏宽偏扁的符头）。
 *
 * 视觉包围盒本身由 tests/noteheadGeometry.test.mjs 锁定。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const SOURCE = readFileSync(new URL('../app/components/svg/ScorePage.vue', import.meta.url), 'utf8');
const template = SOURCE.slice(SOURCE.indexOf('<template>'), SOURCE.lastIndexOf('</template>'));

describe('符头比例契约', () => {
  it('符头使用 noteheadGeometry 的比例常量，且不再写死旧尺寸', () => {
    for (const needle of [
      ':rx="lineGap * NOTEHEAD_RX_RATIO"',
      ':ry="lineGap * NOTEHEAD_RY_RATIO"',
      'lineStroke * SOLID_NOTEHEAD_STROKE_RATIO',
      'lineStroke * HOLLOW_NOTEHEAD_STROKE_RATIO',
      'rotate(${NOTEHEAD_TILT_DEG}'
    ]) {
      assert.ok(template.includes(needle), `模板缺少 ${needle}`);
    }
    for (const stale of [
      ':rx="lineGap * 0.62"',
      ':ry="lineGap * 0.44"',
      'rotate(-12',
      'lineStroke * 1.3',
      'lineStroke * 0.8'
    ]) {
      assert.ok(!template.includes(stale), `模板仍有旧符头尺寸 ${stale}`);
    }
    assert.ok(template.includes(':rx="lineGap * GRACE_NOTEHEAD_RX_RATIO"'), '装饰音符头未使用新比例');
    assert.ok(template.includes(':ry="lineGap * GRACE_NOTEHEAD_RY_RATIO"'), '装饰音符头未使用新比例');
  });
});
