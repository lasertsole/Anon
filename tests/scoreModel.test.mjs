/**
 * 结构化乐谱模型（P0-A）与时间轴的守门用例。
 *
 * 数据集：tests/data/pathetique-m1-8.json —— 由 scripts/make-fixture.mjs 从
 * pathetique-3.mid 生成的前 8 小节。断言「8 小节 / 第 1 小节 1.5 拍 /
 * 某 onset 至少 3 个音高」等结构事实，并用同一份数据跑时间轴。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  countPitches,
  frac,
  fracAdd,
  fracEquals,
  inferTuplet,
  measureStartTick,
  noteSymbol,
  timeSignatureTicks
} from '../app/composables/scoreModel.ts';
import { measureTimings } from '../app/composables/scoreTimeline.ts';

const FIXTURE = JSON.parse(readFileSync(new URL('./data/pathetique-m1-8.json', import.meta.url), 'utf8'));

/** 拍平 fixture 的全部事件。 */
function allEvents(score) {
  return score.parts.flatMap(part => part.measures.flatMap(measure => measure.events.flat()));
}

describe('前 8 小节 fixture：结构', () => {
  it('两个声部各有 8 个小节', () => {
    assert.equal(FIXTURE.parts.length, 2);
    for (const part of FIXTURE.parts) assert.equal(part.measures.length, 8);
  });

  it('第 1 小节是 1.5 拍的弱起，其余小节都是 4 拍', () => {
    const measures = FIXTURE.parts[0].measures;
    assert.equal(measures[0].lengthTicks, 576, '弱起小节必须是 1.5 个四分音符（576 tick / 384）');
    for (const measure of measures.slice(1)) assert.equal(measure.lengthTicks, 1536);
  });

  it('调号 3 个降号（c 小调）、拍号 2/2', () => {
    const measure = FIXTURE.parts[0].measures[0];
    assert.equal(measure.keySignature, -3);
    assert.deepEqual(measure.timeSignature, { num: 2, den: 2 });
  });

  it('至少有一个 onset 同时发 3 个音高（跨双手的和弦）', () => {
    const byOnset = new Map();
    for (const event of allEvents(FIXTURE)) {
      if (event.kind !== 'note') continue;
      byOnset.set(event.onset, (byOnset.get(event.onset) ?? 0) + event.pitches.length);
    }
    const maxChord = Math.max(...byOnset.values());
    assert.ok(maxChord >= 3, `最大同时发声只有 ${maxChord} 个音`);
    // 具体地：第 4 小节第 3 拍，右手 G5 与左手 C4 + D#4 同时响 = 3 个音
    const onset = FIXTURE.parts[0].measures[3].events[0][0].onset + 768;
    assert.ok((byOnset.get(onset) ?? 0) >= 3, `onset ${onset} 上只有 ${byOnset.get(onset)} 个音`);
  });

  it('和弦、休止、装饰音都在模型里表达出来了', () => {
    const events = allEvents(FIXTURE);
    assert.ok(
      events.some(event => event.pitches.length >= 2),
      '没有和弦'
    );
    assert.ok(
      events.some(event => event.kind === 'rest'),
      '没有休止符'
    );
    assert.ok(
      events.some(event => event.grace && event.grace.pitches.length > 0),
      '没有装饰音'
    );
  });

  it('每个声部的小节时值都被填满（无空洞、无重叠）', () => {
    for (const part of FIXTURE.parts) {
      for (const measure of part.measures) {
        for (const voice of measure.events) {
          let cursor = 0;
          for (const event of voice) {
            assert.equal(event.offset, cursor, `m${measure.index + 1} 声部时值不连续`);
            cursor += (event.duration.num * FIXTURE.ticksPerQuarter) / event.duration.den;
          }
          assert.ok(
            Math.abs(cursor - measure.lengthTicks) < 1,
            `m${measure.index + 1} 声部时值合 ${cursor}，小节长度 ${measure.lengthTicks}`
          );
        }
      }
    }
  });
});

describe('时值与附点解析', () => {
  it('分数运算是精确的（三连音不会漂）', () => {
    assert.ok(fracEquals(frac(1, 3), frac(2, 6)));
    const triplet = frac(1, 3);
    const sum = [1, 2, 3].reduce(acc => fracAdd(acc, triplet), frac(0));
    assert.ok(fracEquals(sum, frac(1, 1)), '三个三连音八分音符应正好等于一拍');
    // 4/7 连音同样精确（浮点累加做不到这一点）
    const septTuplet = [1, 2, 3, 4].reduce(acc => fracAdd(acc, frac(4, 7 * 4)), frac(0));
    assert.ok(fracEquals(septTuplet, frac(4, 7)), '4/7 连音的四个音应正好等于 4/7 拍');
  });

  it('附点、三连音、全音符都能正确映射到符头', () => {
    assert.equal(noteSymbol(frac(4)).name, 'whole');
    assert.equal(noteSymbol(frac(1, 1)).name, 'quarter');
    assert.equal(noteSymbol(frac(1, 1)).flags, 0);
    assert.equal(noteSymbol(frac(3, 2)).dots, 1, '1.5 拍是附点四分');
    assert.equal(noteSymbol(frac(1, 2)).flags, 1, '八分音符一个符尾');
    assert.equal(noteSymbol(frac(1, 4)).flags, 2, '十六分音符两个符尾');
    // 三连音八分：实际 1/3 拍，谱面写成八分音符 + "3"
    assert.equal(noteSymbol(frac(1, 3), { num: 2, den: 3 }).name, 'eighth');
  });
});

describe('时间轴（216 BPM 恒定）', () => {
  const timings = measureTimings(FIXTURE);

  it('每小节起始时间与参考 MIDI 一致（0 / 0.417 / 1.528 / 2.639 …）', () => {
    const expected = [0, 0.417, 1.528, 2.639, 3.75, 4.861, 5.972, 7.083];
    for (let i = 0; i < expected.length; i += 1) {
      assert.ok(
        Math.abs(timings[i].startSec - expected[i]) < 0.002,
        `第 ${i + 1} 小节起点 ${timings[i].startSec.toFixed(3)} != ${expected[i]}`
      );
    }
  });

  it('第 1 小节（弱起）只有 0.417 秒', () => {
    assert.ok(Math.abs(timings[0].endSec - timings[0].startSec - 0.4167) < 0.002);
  });

  it('measureStartTick 与逐小节累加一致', () => {
    for (let i = 0; i < 8; i += 1) assert.equal(measureStartTick(FIXTURE, i), timings[i].startTick);
    assert.equal(measureStartTick(FIXTURE, 1), 576);
    assert.equal(measureStartTick(FIXTURE, 8), 11328);
  });

  it('音数统计与事件里的音高数一致，拍号换算正确', () => {
    assert.equal(
      countPitches(FIXTURE),
      allEvents(FIXTURE).reduce((sum, event) => sum + event.pitches.length, 0)
    );
    assert.equal(timeSignatureTicks({ num: 2, den: 2 }, 384), 1536);
  });
});

describe('inferTuplet：连音推断（锁住 {2,3} 行为，4/6 死分支已删）', () => {
  /** 标准基础时值（写成时值必须正好等于其中之一）。 */
  const BASE_DURATIONS = [frac(1, 1), frac(1, 2), frac(1, 4), frac(1, 8), frac(1, 16), frac(1, 32)];

  it('1/3 拍推断为 2/3 三连音', () => {
    assert.deepEqual(inferTuplet(frac(1, 3)), { num: 2, den: 3 });
  });

  it('2/5 拍推断为 4/5，4/7 拍推断为 4/7', () => {
    assert.deepEqual(inferTuplet(frac(2, 5)), { num: 4, den: 5 });
    assert.deepEqual(inferTuplet(frac(4, 7)), { num: 4, den: 7 });
  });

  it('普通基础时值不会被误判成连音', () => {
    for (const duration of BASE_DURATIONS) assert.equal(inferTuplet(duration), undefined);
  });

  it('任何输入都不会返回已删除的 {4,6} 死分支', () => {
    for (const duration of BASE_DURATIONS) {
      const result = inferTuplet(duration);
      assert.ok(!(result && result.num === 4 && result.den === 6), '不应再返回 4/6');
    }
    const third = inferTuplet(frac(1, 3));
    assert.ok(!(third && third.num === 4 && third.den === 6));
  });
});
