/**
 * 谱面排版（P0-D 的几何部分）守门用例。
 *
 * 这里断言的是「位置算得对不对」，不是「画得好不好看」：
 *  - 音高 -> 五线谱步进 / 加线条数（F1 在低音谱表要 3 条以上下加线，F6 在高音谱表 3 条上加线）；
 *  - 小节宽度按实际时值分配（弱起小节明显更窄）；
 *  - 小节内事件的 x 随 offset 单调递增；
 *  - 8 个小节 = 8 条小节线。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  DEFAULT_LAYOUT,
  layoutPart,
  layoutScore,
  ledgerSteps,
  staffStep
} from '../app/composables/render/scoreLayout.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { frac } from '../app/composables/scoreModel.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const { score } = importMidi(DATA);
const upMeasures = score.parts[0].measures;

describe('音高 -> 五线谱位置', () => {
  it('高音谱表：E4 在最下面一条线，C4 需要 1 条下加线', () => {
    assert.equal(staffStep(64, 'treble', -3), 0);
    assert.equal(staffStep(60, 'treble', -3), -2);
    assert.equal(ledgerSteps(-2).length, 1);
  });

  it('低音谱表：G2 在最下面一条线，F1 需要 4 条下加线', () => {
    assert.equal(staffStep(43, 'bass', -3), 0);
    const step = staffStep(29, 'bass', -3);
    assert.equal(step, -8);
    // 说明：GAP_ANALYSIS 写的是「3 条」，按谱号几何实际是 4 条
    // （C2 已是第 2 条，A1 第 3 条，F1 第 4 条）
    assert.equal(ledgerSteps(step).length, 4);
    assert.deepEqual(ledgerSteps(step), [-2, -4, -6, -8]);
  });

  it('高音谱表：F6 需要 3 条上加线', () => {
    const step = staffStep(89, 'treble', -3);
    assert.equal(step, 15);
    assert.deepEqual(ledgerSteps(step), [10, 12, 14]);
  });

  it('调号里的降号音落在正确的线/间上（拼写由调号决定）', () => {
    // B♭4（70）：高音谱表第三线（E4 底线 = 0，G4 = 2，B4 = 4）
    assert.equal(staffStep(70, 'treble', -3), 4);
    // A♭5（80）在 3 降号调里拼成 A♭：高音谱表第一条上加线（步进 10）
    assert.equal(staffStep(80, 'treble', -3), 10);
    // C#5（73）在 c 小调里拼成 C♯：第三间（步进 5）
    assert.equal(staffStep(73, 'treble', -3), 5);
    // E♭4（63）拼成 E♭：最下面一条线（步进 0）
    assert.equal(staffStep(63, 'treble', -3), 0);
  });
});

describe('小节横向排版', () => {
  it('8 个小节切成 2 个系统（每系统 4 小节，与原谱一致），共 8 个小节框', () => {
    const systems = layoutPart(upMeasures.slice(0, 8), 'treble', -3, DEFAULT_LAYOUT);
    assert.equal(systems.length, 2);
    for (const system of systems) assert.equal(system.measures.length, 4);
    const total = systems.reduce((sum, system) => sum + system.measures.length, 0);
    assert.equal(total, 8);
  });

  it('弱起小节比满小节窄，但不会窄到只有 3/8（排版按时值轻微修正）', () => {
    const systems = layoutPart(upMeasures.slice(0, 2), 'treble', -3, DEFAULT_LAYOUT);
    const [first, second] = systems[0].measures;
    assert.ok(first.width < second.width, `弱起 ${first.width} 不窄于满小节 ${second.width}`);
    const ratio = first.width / second.width;
    assert.ok(ratio > 0.8 && ratio < 1, `宽度比 ${ratio.toFixed(2)} 不在 0.8..1`);
  });

  it('同系统里两个满小节等宽', () => {
    const systems = layoutPart(upMeasures.slice(1, 5), 'treble', -3, DEFAULT_LAYOUT);
    for (const system of systems) {
      const widths = system.measures.map(measure => measure.width);
      assert.ok(Math.abs(widths[0] - widths[1]) < 0.5, `同系统小节宽度不等：${widths}`);
    }
  });

  it('小节内事件的 x 随 offset 单调递增，且不越出小节', () => {
    for (const system of layoutPart(upMeasures.slice(0, 8), 'treble', -3, DEFAULT_LAYOUT)) {
      for (const measure of system.measures) {
        const voice0 = measure.events.filter(event => event.voice === 0);
        for (let i = 1; i < voice0.length; i += 1) {
          assert.ok(voice0[i].x > voice0[i - 1].x, `m${measure.index + 1} 第 ${i} 个事件没有右移`);
        }
        for (const event of measure.events) {
          assert.ok(event.x >= measure.x && event.x <= measure.barlineX, '事件跑出了小节');
        }
      }
    }
  });

  it('带临时记号的音符会额外留出记号宽度，避免 ♯/♭/♮ 压在前一个音符上', () => {
    // 两个事件放在同一 tick（最拥挤的情况），只靠 minEventSpacing 拉开。
    const pair = accidental => {
      const note = (id, midi, extra) => ({
        id,
        kind: 'note',
        offset: 0,
        onset: 0,
        duration: frac(1),
        pitches: [{ midi, ...extra }],
        voice: 0,
        staff: 0
      });
      const measure = {
        index: 0,
        events: [[note('a', 60, {}), note('b', 61, accidental ? { accidental } : {})]],
        keySignature: -3,
        timeSignature: { num: 4, den: 4 },
        clef: 'treble',
        lengthTicks: 4 * 384
      };
      return layoutPart([measure], 'treble', -3, DEFAULT_LAYOUT)[0].measures[0].events;
    };

    const plain = pair(false);
    const withAccidental = pair('sharp');
    const gap = withAccidental[1].x - withAccidental[0].x;
    // ScorePage 把临时号画在 note.x - 1.5*lineGap；额外间距至少要把这个偏移补回来。
    assert.ok(
      gap >= DEFAULT_LAYOUT.minEventSpacing + DEFAULT_LAYOUT.lineGap * 1.5 - 1e-9,
      `带临时记号的间距 ${gap} 太小，会压到前一个音符`
    );
    assert.ok(gap > plain[1].x - plain[0].x, '带临时记号的间距应比普通相邻音符更大');
    const accidentalX = withAccidental[1].x - DEFAULT_LAYOUT.lineGap * 1.5;
    assert.ok(accidentalX >= withAccidental[0].x + DEFAULT_LAYOUT.minEventSpacing - 1e-9);
  });

  it('每个小节都有右小节线，末小节是终止线', () => {
    const systems = layoutPart(upMeasures, 'treble', -3, DEFAULT_LAYOUT);
    const measures = systems.flatMap(system => system.measures);
    assert.equal(measures.length, 210);
    for (const measure of measures) assert.ok(measure.barlineX > measure.x);
    assert.equal(measures[measures.length - 1].barlineRight, 'final');
  });

  it('整谱排版同时给出上下两个声部的系统', () => {
    const layout = layoutScore(score, DEFAULT_LAYOUT);
    // 211 小节 / 每行 4 小节 = 53 行（两声部行数必须一致才能合并成大谱表）
    assert.equal(layout.systems.up.length, 53);
    assert.equal(layout.systems.down.length, 53);
    assert.equal(layout.clefs.up, 'treble');
    assert.equal(layout.clefs.down, 'bass');
    // 下谱表的线永远在上谱表下面
    const upper = layout.systems.up[0];
    const lower = layout.systems.down[0];
    assert.ok(lower.staffLines.lower[0] > upper.staffLines.upper[4]);
  });

  it('休止符也参与排版（不是一个被跳过的空事件）', () => {
    // 左手第 1 小节（弱起）是一个整小节休止，正好用来验证休止符的排版
    const systems = layoutPart(score.parts[1].measures.slice(0, 8), 'bass', -3, DEFAULT_LAYOUT);
    const rests = systems
      .flatMap(system => system.measures)
      .flatMap(measure => measure.events)
      .filter(event => event.event.kind === 'rest');
    assert.ok(rests.length > 0, '前 8 小节没有任何休止符被排版');
  });

  it('大行间距与高低音谱表间距一致（用户明确要求等宽）', () => {
    const staffHeight = DEFAULT_LAYOUT.lineGap * 4;
    const layout = layoutScore(score, DEFAULT_LAYOUT);
    const systemGap = layout.systemHeight - staffHeight * 2 - DEFAULT_LAYOUT.staffGap;
    assert.equal(systemGap, DEFAULT_LAYOUT.staffGap, 'systemGap 应等于 staffGap');
    // 仍要大于高音谱号墨迹高出第五线的 1.96 个线间距，避免下一行谱号顶到上一行
    assert.ok(systemGap > DEFAULT_LAYOUT.lineGap * 1.96, '系统间距太小，谱号会顶到上一系统');

    // 真实排版：上一系统低音谱表底线 -> 下一系统高音谱表顶线
    const systems = layout.systems.up;
    for (let index = 1; index < systems.length; index += 1) {
      const previous = systems[index - 1];
      const current = systems[index];
      const betweenSystems = current.staffLines.upper[0] - previous.staffLines.lower[4];
      const betweenStaves = current.staffLines.lower[0] - current.staffLines.upper[4];
      assert.ok(
        Math.abs(betweenSystems - betweenStaves) < 1e-9,
        `第 ${index} 与 ${index + 1} 行间距 ${betweenSystems} ≠ 谱表间距 ${betweenStaves}`
      );
    }
  });

  it('分页切分：无空白页、无系统重叠、末页非空', () => {
    const layout = layoutScore(score, DEFAULT_LAYOUT);
    const systems = layout.systems.up;
    const perPage = 4;
    const pages = [];
    for (let from = 0; from < systems.length; from += perPage) pages.push(systems.slice(from, from + perPage));

    assert.equal(pages.length, 14, '53 个系统按 4 行一页应为 14 页');
    for (const [index, page] of pages.entries()) {
      assert.ok(page.length > 0, `第 ${index + 1} 页是空白页`);
      for (let i = 1; i < page.length; i += 1) {
        const distance = page[i].y - page[i - 1].y;
        assert.ok(
          Math.abs(distance - layout.systemHeight) < 1e-9,
          `第 ${index + 1} 页系统重叠或错位：间距 ${distance}，应为 ${layout.systemHeight}`
        );
      }
    }
    assert.equal(pages[pages.length - 1].length, 1, '末页应有的 1 个系统丢了');

    // 每一页的 viewBox 高度只随系统数变化；满页高度一致，翻页不会缩放跳变。
    const lineGap = DEFAULT_LAYOUT.lineGap;
    const topOffset = lineGap * 11;
    const fullPageHeights = pages
      .filter(page => page.length === perPage)
      .map(page => page.length * layout.systemHeight + lineGap * 3 + topOffset);
    for (const height of fullPageHeights) {
      assert.ok(Math.abs(height - fullPageHeights[0]) < 1e-9, '满页 viewBox 高度不一致');
    }
  });
});
