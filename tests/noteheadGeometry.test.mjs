/**
 * 符头比例回归：原谱（pathetique-3-let.pdf，300dpi）实测线间距 21px，
 * 实心符头包围盒 25×21px → 宽 1.19×lineGap、高 1.00×lineGap。
 *
 * 这里锁定「旋转 -12° + 描边」之后的视觉包围盒，避免以后只调 rx/ry 却忘了
 * 描边或倾角，把符头又放大回去。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GRACE_NOTEHEAD_RX_RATIO,
  GRACE_NOTEHEAD_RY_RATIO,
  GRACE_NOTEHEAD_SCALE,
  HOLLOW_NOTEHEAD_STROKE_RATIO,
  NOTEHEAD_RX_RATIO,
  NOTEHEAD_RY_RATIO,
  NOTEHEAD_TILT_DEG,
  SOLID_NOTEHEAD_STROKE_RATIO,
  noteheadBox
} from '../app/composables/render/noteheadGeometry.ts';

const WIDTH_MIN = 1.15;
const WIDTH_MAX = 1.21;
const HEIGHT_MIN = 0.97;
const HEIGHT_MAX = 1.04;

/** lineStroke = lineGap / 12（与 ScorePage 的 lineStroke 定义一致）。 */
function box(lineGap, strokeRatio) {
  return noteheadBox({
    rx: lineGap * NOTEHEAD_RX_RATIO,
    ry: lineGap * NOTEHEAD_RY_RATIO,
    stroke: (lineGap * strokeRatio) / 12
  });
}

function ratios(lineGap, strokeRatio) {
  const b = box(lineGap, strokeRatio);
  return { width: b.width / lineGap, height: b.height / lineGap };
}

describe('符头视觉包围盒', () => {
  it('实心符头：宽≈1.18、高≈1.00（原谱 1.19 / 1.00）', () => {
    const { width, height } = ratios(9, SOLID_NOTEHEAD_STROKE_RATIO);
    assert.ok(
      width >= WIDTH_MIN && width <= WIDTH_MAX,
      `实心符头宽 ${width.toFixed(3)} 超出 ${WIDTH_MIN}~${WIDTH_MAX}`
    );
    assert.ok(
      height >= HEIGHT_MIN && height <= HEIGHT_MAX,
      `实心符头高 ${height.toFixed(3)} 超出 ${HEIGHT_MIN}~${HEIGHT_MAX}`
    );
    assert.ok(Math.abs(width - 1.18) < 0.01, `实心符头宽应接近 1.18，实际 ${width.toFixed(3)}`);
    assert.ok(Math.abs(height - 1.0) < 0.01, `实心符头高应接近 1.00，实际 ${height.toFixed(3)}`);
  });

  it('空心符头：同样落在目标范围（描边更粗但不放大视觉尺寸）', () => {
    assert.ok(HOLLOW_NOTEHEAD_STROKE_RATIO > SOLID_NOTEHEAD_STROKE_RATIO, '空心符头描边应比实心更粗');
    const { width, height } = ratios(9, HOLLOW_NOTEHEAD_STROKE_RATIO);
    assert.ok(
      width >= WIDTH_MIN && width <= WIDTH_MAX,
      `空心符头宽 ${width.toFixed(3)} 超出 ${WIDTH_MIN}~${WIDTH_MAX}`
    );
    assert.ok(
      height >= HEIGHT_MIN && height <= HEIGHT_MAX,
      `空心符头高 ${height.toFixed(3)} 超出 ${HEIGHT_MIN}~${HEIGHT_MAX}`
    );
  });

  it('比例与 lineGap 无关（9 与 12 完全一致）', () => {
    for (const stroke of [SOLID_NOTEHEAD_STROKE_RATIO, HOLLOW_NOTEHEAD_STROKE_RATIO]) {
      const a = ratios(9, stroke);
      const b = ratios(12, stroke);
      assert.ok(Math.abs(a.width - b.width) < 1e-9, '宽比例随 lineGap 漂移');
      assert.ok(Math.abs(a.height - b.height) < 1e-9, '高比例随 lineGap 漂移');
    }
  });

  it('保持 -12° 倾角，且宽大于高', () => {
    assert.equal(NOTEHEAD_TILT_DEG, -12);
    const { width, height } = ratios(9, SOLID_NOTEHEAD_STROKE_RATIO);
    assert.ok(width > height, '符头应保持横向椭圆');
  });

  it('装饰音符头按主符头 0.65 倍等比缩放', () => {
    assert.equal(GRACE_NOTEHEAD_SCALE, 0.65);
    assert.ok(Math.abs(GRACE_NOTEHEAD_RX_RATIO - NOTEHEAD_RX_RATIO * 0.65) < 1e-12);
    assert.ok(Math.abs(GRACE_NOTEHEAD_RY_RATIO - NOTEHEAD_RY_RATIO * 0.65) < 1e-12);
    const main = box(9, SOLID_NOTEHEAD_STROKE_RATIO);
    const grace = noteheadBox({ rx: 9 * GRACE_NOTEHEAD_RX_RATIO, ry: 9 * GRACE_NOTEHEAD_RY_RATIO, stroke: 0 });
    const scale = grace.width / main.width;
    assert.ok(scale > 0.6 && scale < 0.7, `装饰音符头缩放 ${scale.toFixed(2)} 超出预期`);
    assert.ok(grace.width < main.width && grace.height < main.height);
  });
});
