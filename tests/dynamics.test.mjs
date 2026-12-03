/**
 * 力度层（P1）的守门用例。
 *
 * 数据来自 app/assets/data/pathetique-dynamics.json（tools/extract_dynamics.py 从
 * pathetique-3.ly 抽出）。断言：55 个力度记号全部导入、档位大小关系正确、
 * 突强/强后即弱是「局部」效果、文字渐变真的在渐变。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  countDynamicMarks,
  countMarks,
  createDynamicShape,
  LEVEL_VELOCITY,
  stepLevel,
  tickOfMark
} from '../app/composables/dynamics.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';

const FILE = JSON.parse(readFileSync(new URL('../app/assets/data/pathetique-dynamics.json', import.meta.url), 'utf8'));
const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const { score } = importMidi(DATA);

const measureStarts = [];
{
  let tick = 0;
  for (const measure of score.parts[0].measures) {
    measureStarts.push(tick);
    tick += measure.lengthTicks;
  }
}
const shape = createDynamicShape(FILE.marks, {
  ticksPerQuarter: score.ticksPerQuarter,
  measureStartTicks: measureStarts
});

describe('力度记号导入', () => {
  it('55 个力度记号（p14 / f4 / sf28 / ff6 / pp1 / fp2）', () => {
    const counts = countMarks(FILE);
    assert.equal(countDynamicMarks(FILE), 55);
    assert.deepEqual(
      { p: counts.p, f: counts.f, sf: counts.sf, ff: counts.ff, pp: counts.pp, fp: counts.fp },
      { p: 14, f: 4, sf: 28, ff: 6, pp: 1, fp: 2 }
    );
  });

  it('文字标注也在（cresc. 9 / decresc. 1 / calando 1 / dolce 2 / Allegro 1）', () => {
    const counts = countMarks(FILE);
    assert.equal(counts['cresc.'], 9);
    assert.equal(counts['decresc.'], 1);
    assert.equal(counts.calando, 1);
    assert.equal(counts.dolce, 2);
    assert.equal(counts.Allegro, 1);
  });

  it('每个记号都落在曲子范围内（小节 1..210）', () => {
    for (const mark of FILE.marks) {
      assert.ok(mark.measure >= 1 && mark.measure <= 210, `小节号越界：${mark.measure}`);
      assert.ok(mark.offset >= 0 && mark.offset <= 4.01, `小节内偏移越界：${mark.offset}`);
    }
  });

  it('第 1 小节的 p 与 f 位置正确（弱起后的 p）', () => {
    const first = FILE.marks.find(mark => mark.text === 'p');
    assert.equal(first.measure, 1);
    assert.equal(first.offset, 1.5);
    assert.equal(tickOfMark(first, { ticksPerQuarter: 384, measureStartTicks: measureStarts }), 576);
  });
});

describe('力度曲线', () => {
  it('档位大小关系正确（pp < p < f < ff）', () => {
    assert.ok(LEVEL_VELOCITY.pp < LEVEL_VELOCITY.p);
    assert.ok(LEVEL_VELOCITY.p < LEVEL_VELOCITY.f);
    assert.ok(LEVEL_VELOCITY.f < LEVEL_VELOCITY.ff);
  });

  it('stepLevel 按 pp<p<mp<mf<f<ff 顺序升降一档', () => {
    assert.equal(stepLevel('p', 1), 'mp');
    assert.equal(stepLevel('mp', -1), 'p');
    assert.equal(stepLevel('mp', 1), 'mf');
    assert.equal(stepLevel('pp', -1), 'pp', '已在下界不应越界');
    assert.equal(stepLevel('ff', 1), 'ff', '已在上界不应越界');
  });

  it('第 2 小节（p）明显弱于第 60 小节（ff）', () => {
    const atP = shape.velocityFor(measureStarts[1]);
    const atFf = shape.velocityFor(measureStarts[59]);
    assert.ok(atP < atFf - 40, `p=${atP} ff=${atFf}`);
    // 比值落在「约一半」的区间
    const ratio = Math.pow(atP / atFf, 1.1);
    assert.ok(ratio > 0.3 && ratio < 0.6, `峰值比 ${ratio.toFixed(2)}`);
  });

  it('sf 只抬高它所在的那个音，不改变后面', () => {
    const sf = FILE.marks.find(mark => mark.text === 'sf');
    const tick = tickOfMark(sf, { ticksPerQuarter: 384, measureStartTicks: measureStarts });
    assert.ok(shape.velocityFor(tick) > shape.velocityAt(tick) + 8, 'sf 处没有突强');
    assert.ok(Math.abs(shape.velocityFor(tick + 768) - shape.velocityAt(tick + 768)) < 1e-9, 'sf 影响到了后面的音');
  });

  it('fp 是强后即弱：记号处强，半拍后回落', () => {
    const fp = FILE.marks.find(mark => mark.text === 'fp');
    const tick = tickOfMark(fp, { ticksPerQuarter: 384, measureStartTicks: measureStarts });
    const atMark = shape.velocityFor(tick);
    const after = shape.velocityAt(tick + 384);
    assert.ok(atMark > after + 20, `fp 处 ${atMark}，半拍后 ${after}`);
  });

  it('cresc. 生成的是渐变而不是台阶', () => {
    const cresc = FILE.marks.find(mark => mark.text === 'cresc.');
    const start = tickOfMark(cresc, { ticksPerQuarter: 384, measureStartTicks: measureStarts });
    const middle = start + 384;
    const values = [start, middle, start + 768].map(tick => shape.velocityAt(tick));
    assert.ok(values[1] > values[0], `中间没有变强：${values}`);
    assert.ok(values[2] >= values[1], `后段回落了：${values}`);
    assert.ok(shape.accents.length >= 20, '突强位置没记下来');
  });

  it('所有记号位置都在曲子的 tick 范围内', () => {
    for (const placement of shape.placements) {
      assert.ok(placement.tick >= 0 && placement.tick <= score.totalTicks, `记号越界：${placement.tick}`);
    }
  });
});
