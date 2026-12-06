/**
 * C 谱号（alto / tenor）的几何回归用例。
 *
 * 背景：`clefAnchors.test.mjs` 只覆盖了 treble / bass 两个字形。C 谱号是**一份几何 +
 * 两个锚点下标**（alto 的 C 线 = 中线 staffLines[2]，tenor 的 C 线 = 自下而上第 4 条
 * staffLines[1]），最容易出的错是：
 *  - 把 alto / tenor 当成两个不同字形（各写一份几何，改一处就漂移）；
 *  - 锚点下标写反（alto 画到 tenor 的线上，中央 C 整体错一条线）；
 *  - 忘了给 `CLEF_GEOMETRY` 补 alto / tenor 键，`clefBox` 直接 undefined 崩掉。
 *
 * 这里断言的是纯几何不变量，可脱离 Vue 跑。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  CLEF_GEOMETRY,
  CLEF_VIEW_BOX,
  clefAnchorLineIndex,
  clefAnchorRatio,
  clefBox,
  clefBoxHeight,
  clefInkHeight,
  clefInkWidth
} from '../app/composables/render/clefGeometry.ts';

const EPS = 1e-9;

/** 造一个五线谱：自上而下 5 条线。 */
function staffLines(top, lineGap) {
  return [0, 1, 2, 3, 4].map(index => top + index * lineGap);
}

describe('C 谱号：alto / tenor 共用同一份几何', () => {
  it('CLEF_GEOMETRY 四个谱号都有值（缺键会让 clefBox 直接崩）', () => {
    for (const kind of ['treble', 'bass', 'alto', 'tenor']) {
      assert.ok(CLEF_GEOMETRY[kind], `CLEF_GEOMETRY 缺少 ${kind}`);
      assert.equal(typeof CLEF_GEOMETRY[kind].anchorY, 'number');
    }
  });

  it('alto 与 tenor 是同一个几何对象（字形相同，只有锚点线不同）', () => {
    assert.equal(CLEF_GEOMETRY.alto, CLEF_GEOMETRY.tenor, 'alto / tenor 不应各写一份几何');
    assert.notEqual(CLEF_GEOMETRY.alto, CLEF_GEOMETRY.treble);
    assert.notEqual(CLEF_GEOMETRY.alto, CLEF_GEOMETRY.bass);
  });

  it('锚点 = 中线 y = 512（viewBox 的 50%）', () => {
    assert.equal(CLEF_GEOMETRY.alto.anchorY, 512);
    assert.ok(Math.abs(clefAnchorRatio('alto') - 0.5) < EPS);
    assert.ok(Math.abs(clefAnchorRatio('tenor') - 0.5) < EPS);
  });
});

describe('C 谱号的锚点线：alto = 中线，tenor = 自下而上第 4 条', () => {
  it('锚线下标 alto = 2（中线）、tenor = 1（第四线）', () => {
    assert.equal(clefAnchorLineIndex('alto'), 2);
    assert.equal(clefAnchorLineIndex('tenor'), 1);
    // 两者必须不同，否则中央 C 会整体错一条线
    assert.notEqual(clefAnchorLineIndex('alto'), clefAnchorLineIndex('tenor'));
  });

  it('任意 lineGap / staffLines 下锚点都精确落在对应线上', () => {
    for (const lineGap of [7.5, 9, 10, 13.25]) {
      const lines = staffLines(100.5, lineGap);
      for (const clef of ['alto', 'tenor']) {
        const index = clefAnchorLineIndex(clef);
        const target = lines[index];
        const box = clefBox(clef, lineGap, target, 0);
        assert.ok(Math.abs(box.anchorY - target) < 1e-9, `${clef}: anchorY=${box.anchorY} 目标线 ${target}`);
      }
    }
  });

  it('alto 的锚点比 tenor 低一条线（同一个 staffLines 下）', () => {
    const lineGap = 9;
    const lines = staffLines(0, lineGap);
    const alto = clefBox('alto', lineGap, lines[clefAnchorLineIndex('alto')], 0);
    const tenor = clefBox('tenor', lineGap, lines[clefAnchorLineIndex('tenor')], 0);
    // staffLines 自上而下递增，下标 2 的 y 比下标 1 大一个 lineGap
    assert.ok(Math.abs(alto.anchorY - tenor.anchorY - lineGap) < 1e-9);
  });
});

describe('C 谱号的尺寸', () => {
  it('墨迹高 ≈ 4.6 个线间距（与原谱同口径）', () => {
    for (const lineGap of [9, 10, 12.5]) {
      for (const clef of ['alto', 'tenor']) {
        const ratio = clefInkHeight(clef, lineGap) / lineGap;
        assert.ok(Math.abs(ratio - 4.6) < 0.01, `${clef} lineGap=${lineGap} 时墨迹高 ${ratio.toFixed(3)} 个线间距`);
      }
    }
  });

  it('盒子保持正方形（width = height），preserveAspectRatio="none" 也不变形', () => {
    for (const clef of ['alto', 'tenor']) {
      const box = clefBox(clef, 9, 36, 0);
      assert.ok(Math.abs(box.width - box.height) < EPS);
      assert.ok(box.height > 0);
      assert.ok(Math.abs(box.height - clefBoxHeight(clef, 9)) < EPS);
    }
  });

  it('墨迹左边缘按调用方给的 x 摆放', () => {
    for (const clef of ['alto', 'tenor']) {
      for (const inkLeftX of [84.75, 120]) {
        const box = clefBox(clef, 9, 45, inkLeftX);
        assert.ok(Math.abs(box.inkLeft - inkLeftX) < 1e-9, `${clef} inkLeft=${box.inkLeft}`);
        assert.ok(box.inkRight > box.inkLeft);
        assert.ok(box.inkRight - box.inkLeft <= clefInkWidth(clef, 9) + 1e-9);
      }
    }
  });

  it('C 谱号墨迹比高音谱号矮（4.6 vs 7.57 个线间距）', () => {
    const lineGap = 9;
    assert.ok(clefInkHeight('alto', lineGap) < clefInkHeight('treble', lineGap));
    assert.ok(clefInkHeight('alto', lineGap) > clefInkHeight('bass', lineGap));
  });
});

describe('c_clef.svg 资源本身', () => {
  it('viewBox 是 0 0 1024 1024（与 treble / bass 同口径，否则比例全错）', () => {
    const svg = readFileSync(new URL('../app/assets/images/c_clef.svg', import.meta.url), 'utf8');
    assert.match(svg, /viewBox="0 0 1024 1024"/);
    assert.equal(CLEF_VIEW_BOX, 1024);
  });
});
