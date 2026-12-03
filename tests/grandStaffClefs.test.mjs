/**
 * 大谱表行首谱号的回归用例。
 *
 * 背景（真实 bug，2026-12-03 验收截图发现）：`layoutPart` 只排一个声部，它给出的
 * `SystemPlacement.clefs` 两个字段都是**这个声部**的谱号；`ScorePage` 合并两个声部
 * 时直接 `...system` 沿用了上声部那一份，于是每一行下谱表都被画成上谱表的 treble
 * 谱号，而 `keySignatureGlyphs` 又按 `system.clefs.lower` 选位置表 —— 下谱表的
 * 调号被按高音谱号的线/间排位，跟实际的低音谱表对不上。
 *
 * 这里断言的是合并后的**数据结构**（纯函数，可脱离 Vue 跑）：
 *  1. 每一行 `clefs.upper` / `clefs.lower` 分别等于上 / 下声部本系统真实的行首谱号；
 *  2. 行首谱号只在 header 画一次（系统第一个小节里不应再冒出 tick=0 的谱号图形，
 *     否则就是「两个谱号叠在一起」）；
 *  3. 换谱号小节（down m33 bass→treble、m53 treble→bass，up m199/m201）仍然产出
 *     中途谱号图形，并且挂在正确的谱表（staff 0 / 1）上。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DEFAULT_LAYOUT, layoutScore, mergeGrandStaffSystems } from '../app/composables/render/scoreLayout.ts';
import { parseScoreFile } from '../app/composables/scoreFile.ts';

const SCORE_URL = new URL('../public/scores/pathetique-op13-m3.anon.json', import.meta.url);
const parsed = parseScoreFile(readFileSync(SCORE_URL, 'utf8'));
assert.equal(parsed.ok, true, '谱文件解析失败');

const SCORE = parsed.file.concert.score;
const LAYOUT = layoutScore(SCORE, DEFAULT_LAYOUT);
const SYSTEMS = mergeGrandStaffSystems(LAYOUT.systems.up, LAYOUT.systems.down);

/** 下声部里出现过的换谱号（小节 index -> 新谱号），用来定位回归断言。 */
const downClefChanges = new Map(
  (SCORE.parts.find(part => part.id === 'down')?.measures ?? [])
    .filter(measure => measure.clefChange)
    .map(measure => [measure.index, measure.clefChange.clef])
);
const upClefChanges = new Map(
  (SCORE.parts.find(part => part.id === 'up')?.measures ?? [])
    .filter(measure => measure.clefChange)
    .map(measure => [measure.index, measure.clefChange.clef])
);

describe('大谱表合并：行首谱号逐个声部', () => {
  it('每行上下谱表的行首谱号分别来自上 / 下声部自己的排版', () => {
    assert.equal(SYSTEMS.length, LAYOUT.systems.up.length);
    assert.equal(SYSTEMS.length, LAYOUT.systems.down.length);
    for (let index = 0; index < SYSTEMS.length; index += 1) {
      const merged = SYSTEMS[index];
      assert.equal(
        merged.clefs.upper,
        LAYOUT.systems.up[index].clefs.upper,
        `第 ${index + 1} 行上谱表谱号不是上声部的谱号`
      );
      assert.equal(
        merged.clefs.lower,
        LAYOUT.systems.down[index].clefs.lower,
        `第 ${index + 1} 行下谱表谱号不是下声部的谱号`
      );
    }
  });

  it('首行是 treble 上 / bass 下，而不是两边都 treble', () => {
    assert.equal(SYSTEMS[0].clefs.upper, 'treble');
    assert.equal(SYSTEMS[0].clefs.lower, 'bass');
  });

  it('两个声部谱号不同的行里，下谱表不会沿用上谱表的谱号', () => {
    const divergent = SYSTEMS.filter(
      (system, index) => LAYOUT.systems.up[index].clefs.upper !== LAYOUT.systems.down[index].clefs.upper
    );
    // 这首曲子下声部基本是低音谱号，必然有大量分行两个声部谱号不同
    assert.ok(divergent.length > 0, '样本里没有「上下声部谱号不同」的行，用例失去意义');
    for (const system of divergent) assert.notEqual(system.clefs.lower, system.clefs.upper);
  });

  it('行首谱号只在 header 出现一次（系统首小节不应再有 tick=0 的谱号图形）', () => {
    for (const [index, system] of SYSTEMS.entries()) {
      const first = system.measures[0];
      const tickZero = first.clefGlyphs.filter(glyph => glyph.tick === 0);
      assert.deepEqual(tickZero, [], `第 ${index + 1} 行首小节在 tick=0 又画了谱号（会与 header 的行首谱号重叠）`);
    }
  });
});

describe('换谱号小节仍然正确', () => {
  /** 找到包含某个下声部小节的系统。 */
  const systemWithMeasure = measureIndex =>
    SYSTEMS.find(system => system.measures.some(measure => measure.index === measureIndex));

  it('下声部 m33 的 bass→treble 仍产出下谱表的中途谱号', () => {
    // `.ly` 把 `\clef treble` 写在 m33 的第 2 拍（offset 384），重建数据后挂在 m33 上
    assert.equal(downClefChanges.get(33), 'treble', '样本数据变了：m33 不再是 bass→treble');
    const measure = systemWithMeasure(33)?.measures.find(item => item.index === 33);
    assert.ok(measure, '没找到 m33 所在的小节');
    const glyph = measure.clefGlyphs.find(item => item.clef === 'treble' && item.tick > 0);
    assert.ok(glyph, 'm33 的换谱号图形丢了');
    assert.equal(glyph.staff, 1, 'm33 的换谱号画到了上谱表');
  });

  it('下声部 m53 的 treble→bass 仍产出下谱表的中途谱号', () => {
    assert.equal(downClefChanges.get(53), 'bass', '样本数据变了：m53 不再是 treble→bass');
    const measure = systemWithMeasure(53)?.measures.find(item => item.index === 53);
    assert.ok(measure, '没找到 m53 所在的小节');
    const glyph = measure.clefGlyphs.find(item => item.clef === 'bass' && item.tick > 0);
    assert.ok(glyph, 'm53 的换谱号图形丢了');
    assert.equal(glyph.staff, 1, 'm53 的换谱号画到了上谱表');
  });

  it('上声部 m200 的 treble→bass 仍产出上谱表的中途谱号', () => {
    assert.equal(upClefChanges.get(200), 'bass', '样本数据变了：m200 不再是 treble→bass');
    const measure = systemWithMeasure(200)?.measures.find(item => item.index === 200);
    assert.ok(measure, '没找到 m200 所在的小节');
    const glyph = measure.clefGlyphs.find(item => item.clef === 'bass' && item.staff === 0);
    assert.ok(glyph, 'm200 的上谱表中途谱号丢了');
  });

  it('行首谱号等于该行首小节本声部的实际谱号（换谱号后立刻跟上）', () => {
    // 比「写死某个区间是 treble」更可靠：直接拿谱数据里该小节声明的谱写号对照。
    const downMeasures = SCORE.parts.find(part => part.id === 'down')?.measures ?? [];
    const upMeasures = SCORE.parts.find(part => part.id === 'up')?.measures ?? [];
    for (const [index, system] of SYSTEMS.entries()) {
      const start = system.measures[0].index;
      assert.equal(system.clefs.lower, downMeasures[start].clef, `第 ${index + 1} 行（m${start + 1}）下谱表谱号错`);
      assert.equal(system.clefs.upper, upMeasures[start].clef, `第 ${index + 1} 行（m${start + 1}）上谱表谱号错`);
    }
  });

  it('m34 的换谱号会带进下一行的行首（下一行起下谱表是 treble）', () => {
    // 一行 4 小节后，m34 所在行的下一行从 m36 起（换谱号在 m34 中途，之后一直是 treble）
    const next = SYSTEMS.find(system => system.measures[0].index === 36);
    assert.ok(next, '样本里没有以 measures[36] 起头的系统');
    assert.equal(next.clefs.lower, 'treble');
  });

  it('m54 的换谱号会带进下一行的行首（下一行起下谱表回到 bass）', () => {
    const next = SYSTEMS.find(system => system.measures[0].index === 56);
    assert.ok(next, '样本里没有以 measures[56] 起头的系统');
    assert.equal(next.clefs.lower, 'bass');
  });
});
