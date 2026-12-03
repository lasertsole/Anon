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
import { maxChordSize, measureCount, pitchRange } from '../app/composables/scoreModel.ts';
import { measureTimings, totalSeconds } from '../app/composables/scoreTimeline.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const { score, stats } = importMidi(DATA);

/** 拼一个最小 SMF：一个 4/4 小节，`notes` 里每个音都从 tick 0 开始、时值不同。 */
function buildOverlapMidi(notes) {
  const ppq = 480;
  const bytes = [];
  const vlq = value => {
    const out = [value & 0x7f];
    let rest = value >> 7;
    while (rest > 0) {
      out.unshift((rest & 0x7f) | 0x80);
      rest >>= 7;
    }
    return out;
  };
  // 事件（tick, 字节序列），按 tick 升序；note-off 排在 note-on 之后
  const events = [[0, [0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08]]];
  for (const note of notes) {
    events.push([0, [0x90 | note.channel, note.midi, 100]]);
    events.push([note.ticks, [0x80 | note.channel, note.midi, 0]]);
  }
  events.push([ppq * 4, [0xff, 0x2f, 0x00]]);
  events.sort((a, b) => a[0] - b[0]);

  let last = 0;
  const track = [];
  for (const [tick, data] of events) {
    track.push(...vlq(tick - last), ...data);
    last = tick;
  }

  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff];
  const trackHeader = [
    0x4d,
    0x54,
    0x72,
    0x6b,
    (track.length >> 24) & 0xff,
    (track.length >> 16) & 0xff,
    (track.length >> 8) & 0xff,
    track.length & 0xff
  ];
  bytes.push(...header, ...trackHeader, ...track);
  return new Uint8Array(bytes);
}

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
    assert.equal(stats.voiceOverflows, 0, '默认 maxVoices=4 已足够，真实谱面不应出现声部溢出');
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
            `m${measure.index + 1} ${part.id} 合计 ${cursor} != ${measure.lengthTicks}`
          );
        }
      }
    }
  });

  it('装饰音被识别并挂到主音上（不占时间轴）', () => {
    const graced = score.parts
      .flatMap(part => part.measures.flatMap(measure => measure.events.flat()))
      .filter(event => event.grace && event.grace.pitches.length > 0);
    assert.ok(graced.length >= 15, `只识别到 ${graced.length} 组装饰音（谱面是 18 组）`);
    // 装饰音不占时值：事件自身仍从 offset 开始、时值完整
    for (const event of graced) assert.ok(event.duration.num > 0);
  });

  it('延音线数量与谱面量级一致（.ly 有 42 个 ~，这里 40 条）', () => {
    const ties = score.parts
      .flatMap(part => part.measures.flatMap(measure => measure.events.flat()))
      .filter(event => event.pitches.some(pitch => pitch.tieToNext));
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
            track: 0
          });
        }
      }
    }
    assert.equal(detectPickupTicks(notes, 1536, 384), 576);
  });
});

describe('声部分配不变式', () => {
  it('声部溢出时新开 voice，而不是回退覆盖 voice 0（同声部不许时间重叠）', () => {
    // 5 个同时起音、时值不同的音 -> 5 个和弦 -> 需要 5 个声部，超过默认 maxVoices=4
    const data = buildOverlapMidi([
      { midi: 60, ticks: 1920, channel: 0 },
      { midi: 62, ticks: 1440, channel: 0 },
      { midi: 64, ticks: 960, channel: 0 },
      { midi: 65, ticks: 480, channel: 0 },
      { midi: 67, ticks: 240, channel: 0 }
    ]);
    const { score: small, stats: smallStats } = importMidi(data);

    assert.equal(smallStats.voiceOverflows, 1, '第 5 个和弦应触发一次声部溢出');
    const measure = small.parts[0].measures[0];
    assert.equal(measure.events.length, 5, '5 个重叠和弦应各占一个声部');

    // 核心不变式：同一 voice 内事件按 offset 排列且互不重叠
    for (const part of small.parts) {
      for (const m of part.measures) {
        for (const voice of m.events) {
          let end = 0;
          for (const event of voice) {
            const ticks = (event.duration.num * small.ticksPerQuarter) / event.duration.den;
            assert.ok(
              event.offset >= end,
              `m${m.index + 1} ${part.id} voice${event.voice} 在 ${event.offset} 与前一个音（止于 ${end}）重叠`
            );
            end = event.offset + ticks;
          }
        }
      }
    }
  });
});
