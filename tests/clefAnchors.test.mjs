/**
 * 谱号锚点 / 尺寸的纯几何回归用例。
 *
 * 背景（真实 bug，2026-12-03 验收）：两个谱号 SVG 都是 1024×1024 正方形 viewBox，
 * 旧实现却给了「窄高」的容器 + `preserveAspectRatio="xMidYMid meet"`，于是图形只按
 * 宽度缩放（2.6 个线间距）、再垂直居中 —— 谱号只有原谱的 1/3 大，纵向位置还随容器
 * 高度漂移。这里把「锚点落在哪条线」写成可断言的不变量：
 *
 *  1. 高音谱号：螺旋中心 = 从下往上第二条线（G 线）；低音谱号：两圆点中点 = 从下往上
 *     第四条线（F 线），而且对任意 lineGap 都必须**精确**相等（误差 < 1e-9）。
 *  2. 尺寸：高音墨迹高度 ≈ 7.57 个线间距（原谱 PDF 量得）；低音两圆点间距 = 1 个线
 *     间距（乐理硬标准：两点分别落在 F 线上下的两个间里）。
 *  3. 墨迹左边缘按调用方给的 x 摆放（不让正方形 viewBox 的空白把谱号推歪）。
 *  4. 接上真实谱面排版后，行首谱号墨迹不压调号、不压拍号、不压第一个音符。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  BASS_DOT_CENTERS_Y,
  CLEF_VIEW_BOX,
  clefAnchorLineIndex,
  clefAnchorRatio,
  clefBox,
  clefInkHeight,
  clefInkWidth
} from '../app/composables/render/clefGeometry.ts';
import { DEFAULT_LAYOUT, layoutScore, mergeGrandStaffSystems } from '../app/composables/render/scoreLayout.ts';
import { parseScoreFile } from '../app/composables/scoreFile.ts';

const EPS = 1e-9;

/** 造一个五线谱：从上到下 5 条线。 */
function staffLines(top, lineGap) {
  return [0, 1, 2, 3, 4].map(index => top + index * lineGap);
}

describe('谱号锚点比例（从 SVG 几何算出来，不是魔法数字）', () => {
  it('高音谱号锚点 = 螺旋内圈重心 = viewBox 的 62.4%', () => {
    assert.ok(Math.abs(clefAnchorRatio('treble') - 638.9 / 1024) < EPS);
    assert.ok(clefAnchorRatio('treble') > 0.6 && clefAnchorRatio('treble') < 0.66);
  });

  it('低音谱号锚点 = 两圆点圆心中点 = viewBox 的 34.4%', () => {
    const [upper, lower] = BASS_DOT_CENTERS_Y;
    assert.ok(Math.abs(clefAnchorRatio('bass') - (upper + lower) / 2 / CLEF_VIEW_BOX) < EPS);
    // 两个圆点必须关于 F 线对称：中点到两点的距离相等
    const mid = clefAnchorRatio('bass') * CLEF_VIEW_BOX;
    assert.ok(Math.abs(mid - upper) - Math.abs(mid - lower) < EPS);
  });

  it('锚线下标：高音 = 从下往上第 2 条（3），低音 = 从下往上第 4 条（1）', () => {
    const lines = staffLines(0, 10);
    assert.equal(clefAnchorLineIndex('treble'), lines.length - 2);
    assert.equal(clefAnchorLineIndex('bass'), lines.length - 4);
  });
});

describe('谱号尺寸', () => {
  it('高音谱号墨迹高 ≈ 7.57 个线间距（原谱 PDF：157px / 20.75px）', () => {
    for (const lineGap of [9, 10, 12.5]) {
      const ratio = clefInkHeight('treble', lineGap) / lineGap;
      assert.ok(Math.abs(ratio - 7.57) < 0.01, `lineGap=${lineGap} 时墨迹高 ${ratio.toFixed(3)} 个线间距`);
    }
  });

  it('低音谱号两圆点间距 = 1 个线间距，墨迹高 ≈ 3.29 个线间距', () => {
    for (const lineGap of [9, 10, 12.5]) {
      const box = clefBox('bass', lineGap, 0, 0);
      const scale = box.height / CLEF_VIEW_BOX;
      const dotGap = (BASS_DOT_CENTERS_Y[1] - BASS_DOT_CENTERS_Y[0]) * scale;
      assert.ok(Math.abs(dotGap - lineGap) < 1e-9, `lineGap=${lineGap} 时圆点间距 ${dotGap}`);
      const ratio = clefInkHeight('bass', lineGap) / lineGap;
      assert.ok(Math.abs(ratio - 3.287) < 0.01, `lineGap=${lineGap} 时墨迹高 ${ratio.toFixed(3)} 个线间距`);
    }
  });

  it('盒子保持正方形（width = height），preserveAspectRatio="none" 也不变形', () => {
    for (const clef of ['treble', 'bass']) {
      const box = clefBox(clef, 9, 36, 0);
      assert.ok(Math.abs(box.width - box.height) < EPS);
      assert.ok(box.height > 0);
    }
  });
});

describe('锚点精确落在对应线上（任意 lineGap / staffLines）', () => {
  for (const lineGap of [7.5, 9, 10, 13.25]) {
    it(`lineGap=${lineGap}: 高音螺旋中心 = 第 2 条线、低音两点中点 = 第 4 条线`, () => {
      const lines = staffLines(100.5, lineGap);
      for (const clef of ['treble', 'bass']) {
        const index = clefAnchorLineIndex(clef);
        const target = lines[index];
        const box = clefBox(clef, lineGap, target, 0);
        assert.ok(Math.abs(box.anchorY - target) < 1e-9, `${clef}: anchorY=${box.anchorY} 目标线 ${target}`);
      }
    });
  }

  it('墨迹左边缘按调用方给的 x 摆放（不受 viewBox 左右空白影响）', () => {
    for (const clef of ['treble', 'bass']) {
      for (const inkLeftX of [84.75, 120]) {
        const box = clefBox(clef, 9, 45, inkLeftX);
        assert.ok(Math.abs(box.inkLeft - inkLeftX) < 1e-9, `${clef} inkLeft=${box.inkLeft}`);
        assert.ok(box.inkRight > box.inkLeft);
        assert.ok(box.inkRight - box.inkLeft <= clefInkWidth(clef, 9) + 1e-9);
      }
    }
  });

  it('高音谱号竖向往两头伸：顶在第五条线之上、底在第一条线之下', () => {
    const lineGap = 9;
    const top = 18;
    const lines = staffLines(top, lineGap);
    const box = clefBox('treble', lineGap, lines[3], 0);
    assert.ok(box.inkTop < lines[0], `墨迹顶端 ${box.inkTop} 没高过第五条线 ${lines[0]}`);
    assert.ok(box.inkBottom > lines[4], `墨迹底端 ${box.inkBottom} 没低过第一条线 ${lines[4]}`);
  });

  it('低音谱号墨迹落在本谱表内（不越到相邻谱表）', () => {
    const lineGap = 9;
    const lowerTop = 80;
    const lines = staffLines(lowerTop, lineGap);
    const box = clefBox('bass', lineGap, lines[1], 0);
    assert.ok(box.inkTop >= lowerTop - lineGap, `低音谱号顶端 ${box.inkTop} 太高`);
    assert.ok(box.inkBottom <= lines[4] + lineGap, `低音谱号底端 ${box.inkBottom} 太低`);
  });
});

describe('接上真实排版：行首谱号不压调号 / 拍号 / 第一个音符', () => {
  const parsed = parseScoreFile(
    readFileSync(new URL('../public/scores/pathetique-op13-m3.anon.json', import.meta.url), 'utf8')
  );
  assert.equal(parsed.ok, true, '谱文件解析失败');
  const layout = layoutScore(parsed.file.concert.score, DEFAULT_LAYOUT);
  const systems = mergeGrandStaffSystems(layout.systems.up, layout.systems.down);

  it('谱号墨迹右边缘 < 调号 x < 拍号 x < 第一小节第一个事件 x', () => {
    const lineGap = DEFAULT_LAYOUT.lineGap;
    const headerWidth = DEFAULT_LAYOUT.headerWidth;
    const system = systems[0];
    const clefBoxTreble = clefBox('treble', lineGap, system.staffLines.upper[3], headerWidth + lineGap * 0.75);
    const keySignatureX = headerWidth + lineGap * 4.2;
    const timeSignatureX = headerWidth + lineGap * 8.1;
    const firstEventX = Math.min(...system.measures[0].events.map(event => event.x));

    assert.ok(clefBoxTreble.inkRight < keySignatureX, `谱号墨迹 ${clefBoxTreble.inkRight} 压到调号 ${keySignatureX}`);
    assert.ok(keySignatureX < timeSignatureX);
    assert.ok(timeSignatureX < firstEventX, `拍号 ${timeSignatureX} 压到第一个音符 ${firstEventX}`);
    assert.ok(clefBoxTreble.inkRight < firstEventX, '谱号压到第一个音符');
  });

  it('小节号（画在谱表上方、行首第一小节）不落在谱号墨迹里', () => {
    const lineGap = DEFAULT_LAYOUT.lineGap;
    const system = systems[1];
    const measure = system.measures[0];
    assert.ok(measure.numberX > DEFAULT_LAYOUT.headerWidth);
    const numberY = system.staffLines.upper[0] - lineGap * 0.9;
    const clef = clefBox('treble', lineGap, system.staffLines.upper[3], DEFAULT_LAYOUT.headerWidth + lineGap * 0.75);
    const insideInk =
      measure.numberX > clef.inkLeft &&
      measure.numberX < clef.inkRight &&
      numberY > clef.inkTop &&
      numberY < clef.inkBottom;
    assert.equal(insideInk, false, `小节号 (${measure.numberX}, ${numberY}) 落在谱号墨迹里`);
  });

  it('每个系统上下两行的谱号锚点都各自落在本谱表的对应线上', () => {
    for (const system of systems) {
      for (const [clef, lines] of [
        [system.clefs.upper, system.staffLines.upper],
        [system.clefs.lower, system.staffLines.lower]
      ]) {
        const box = clefBox(clef, DEFAULT_LAYOUT.lineGap, lines[clefAnchorLineIndex(clef)], 0);
        assert.ok(Math.abs(box.anchorY - lines[clefAnchorLineIndex(clef)]) < 1e-9);
      }
    }
  });

  it('中途换谱号也按同一套锚点摆（本曲 7 处 clefChange）', () => {
    const glyphs = systems
      .flatMap(system => system.measures.flatMap(measure => measure.clefGlyphs.map(glyph => ({ glyph, system }))))
      .filter(item => item.glyph.tick > 0);
    assert.ok(glyphs.length >= 7, `中途换谱号只有 ${glyphs.length} 处`);
    for (const { glyph, system } of glyphs) {
      const lines = system.staffLines[glyph.staff === 1 ? 'lower' : 'upper'];
      const box = clefBox(glyph.clef, DEFAULT_LAYOUT.lineGap, lines[clefAnchorLineIndex(glyph.clef)], glyph.x);
      assert.ok(Math.abs(box.anchorY - lines[clefAnchorLineIndex(glyph.clef)]) < 1e-9);
      assert.ok(Math.abs(box.inkLeft - glyph.x) < 1e-9);
    }
  });
});

describe('SVG 资源本身仍然是正方形 viewBox（否则比例全错）', () => {
  for (const name of ['treble_clef', 'bass_clef']) {
    it(`${name}.svg 的 viewBox 是 0 0 1024 1024`, () => {
      const svg = readFileSync(new URL(`../app/assets/images/${name}.svg`, import.meta.url), 'utf8');
      assert.match(svg, /viewBox="0 0 1024 1024"/);
    });
  }
});
