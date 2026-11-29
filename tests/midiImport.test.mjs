/**
 * MIDI 导入管线（P0-B）的守门用例。
 *
 * 断言规格书（GAP_ANALYSIS.md §2）里的全部数字：210 小节 / 2375 音 /
 * 最多 5 音同时 / 音域 F1–F6 / tempoMap 1 项（♩=216）/ 时长 232.9 s。
 * 这些数字同时被两套数据交叉验证：MIDI（机器真值）与 .ly 的人工统计。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { importMidi, detectPickupTicks } from '../app/composables/import/midiImporter.ts';
import { countNoteEvents, countPitches, maxChordSize, measureCount, pitchRange } from '../app/composables/scoreModel.ts';
import { measureTimings, totalSeconds } from '../app/composables/scoreTimeline.ts';

const DATA = new Uint8Array(
  readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)),
);
const { score, stats } = importMidi(DATA);

describe('MIDI 容器事实', () => {
  it('SMF format 1，3 条轨，384 tick/四分音符', () => {
    assert.equal(stats.format, 1);
    assert.equal(stats.trackCount, 3);
    assert.equal(stats.ticksPerQuarter, 384);
  });

  it('tempo map 只有 1 项，♩=216', () => {
    assert.equal(score.tempoMap.length, 1);
    assert.equal(stats.tempoEvents, 1);
    assert.equal(score.tempoMap[0].tick, 0);
    assert.ok(Math.abs(stats.bpm - 216) < 0.01, `BPM = ${stats.bpm}`);
  });

  it('拍号 2/2、调号 3 个降号', () => {
    assert.deepEqual(stats.timeSignature, { num: 2, den: 2 });
    assert.equal(stats.keySignature, -3);
  });
});

describe('导入产出的乐谱结构', () => {
  it('210 个小节（双声部各自 210）', () => {
    assert.equal(stats.measureCount, 210);
    assert.equal(measureCount(score), 210);
    assert.equal(score.parts[0].measures.length, 210);
    assert.equal(score.parts[1].measures.length, 210);
  });

  it('2375 个 note-on（= MIDI 击键数，已被延音线合并）', () => {
    assert.equal(stats.noteOns, 2375);
  });

  it('同一 onset 最多 5 个音同时发声', () => {
    assert.equal(stats.maxChord, 5);
    assert.equal(maxChordSize(score), 5);
  });

  it('音域 F1（29）– F6（89）', () => {
    assert.equal(stats.minMidi, 29);
    assert.equal(stats.maxMidi, 89);
    assert.deepEqual(pitchRange(score), { min: 29, max: 89 });
  });

  it('弱起 1.5 拍（576 tick），末小节多 1 拍尾巴', () => {
    assert.equal(score.pickupTicks, 576);
    assert.equal(score.parts[0].measures[0].lengthTicks, 576);
    assert.equal(stats.tailTicks, 384);
    assert.equal(score.totalTicks, 321984);
  });

  it('除弱起与末小节外，每小节都是 4 拍', () => {
    const measures = score.parts[0].measures;
    for (const measure of measures.slice(1, -1)) assert.equal(measure.lengthTicks, 1536);
    assert.equal(measures[measures.length - 1].lengthTicks, 1536 + 384);
  });

  it('每个声部的小节时值都被填满（导入器自己补齐了休止符）', () => {
    for (const part of score.parts) {
      for (const measure of part.measures) {
        for (const voice of measure.events) {
          let cursor = 0;
          for (const event of voice) {
            assert.equal(event.offset, cursor, `m${measure.index + 1} ${part.id} 时值不连续`);
            cursor += (event.duration.num * score.ticksPerQuarter) / event.duration.den;
          }
          assert.ok(
            Math.abs(cursor - measure.lengthTicks) < 1,
            `m${measure.index + 1} ${part.id} 合计 ${cursor} != ${measure.lengthTicks}`,
          );
        }
      }
    }
  });

  it('装饰音被识别并挂到主音上（不占时间轴）', () => {
    const graced = score.parts
      .flatMap((part) => part.measures.flatMap((measure) => measure.events.flat()))
      .filter((event) => event.grace && event.grace.pitches.length > 0);
    assert.ok(graced.length >= 15, `只识别到 ${graced.length} 组装饰音（谱面是 18 组）`);
    // 装饰音不占时值：事件自身仍从 offset 开始、时值完整
    for (const event of graced) assert.ok(event.duration.num > 0);
  });

  it('延音线数量与谱面量级一致（.ly 有 42 个 ~，这里 40 条）', () => {
    const ties = score.parts
      .flatMap((part) => part.measures.flatMap((measure) => measure.events.flat()))
      .filter((event) => event.pitches.some((pitch) => pitch.tieToNext));
    assert.ok(ties.length >= 35 && ties.length <= 50, `延音线 ${ties.length} 条，超出 35..50`);
  });

  it('velocity 全是 127（所以不能拿它当力度真值）', () => {
    assert.equal(stats.velocity.min, 127);
    assert.equal(stats.velocity.max, 127);
    assert.equal(stats.velocity.distinct, 1);
  });
});

describe('时长与时间轴', () => {
  it('全曲 232.9 秒（838.5 个四分音符 @ ♩=216）', () => {
    assert.ok(Math.abs(totalSeconds(score) - 232.916) < 0.01, `${totalSeconds(score)}`);
    assert.ok(Math.abs(stats.durationSec - 232.916) < 0.01);
  });

  it('第 210 小节结束于 232.9 秒', () => {
    const timings = measureTimings(score);
    assert.equal(timings.length, 210);
    assert.ok(Math.abs(timings[209].endSec - 232.916) < 0.01);
    assert.ok(Math.abs(timings[209].startSec - 231.53) < 0.02);
  });

  it('相邻小节的起点差恒为 1.111 秒（216 BPM 的 4 拍）', () => {
    const timings = measureTimings(score);
    for (let i = 2; i < timings.length; i += 1) {
      const delta = timings[i].startSec - timings[i - 1].startSec;
      assert.ok(Math.abs(delta - 1.1111) < 0.001, `m${i + 1} 与 m${i} 相差 ${delta}`);
    }
  });
});

describe('弱起推断', () => {
  it('自动推断出 576 tick（与 .ly 的 \\partial 4. 一致）', () => {
    const notes = [];
    // 复用导入结果里的绝对 onset，构造最小 RawNote 列表
    for (const part of score.parts) {
      for (const measure of part.measures) {
        for (const event of measure.events.flat()) {
          if (event.kind !== 'note') continue;
          notes.push({
            start: event.onset,
            end: event.onset + (event.duration.num * 384) / event.duration.den,
            midi: event.pitches[0].midi,
            velocity: 127,
            channel: 0,
            track: 0,
          });
        }
      }
    }
    assert.equal(detectPickupTicks(notes, 1536, 384), 576);
  });
});
