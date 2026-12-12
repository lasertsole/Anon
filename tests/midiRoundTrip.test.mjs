/**
 * MIDI 导出器（midiExporter.ts）与往返守门用例。
 *
 * 分三层断言：
 *  1) 字节结构：MThd/MTrk 头、track 数、PPQ、var-int delta-time、end-of-track；
 *  2) 导出 -> 导入：音高 / 绝对 onset / 时值不丢（MIDI 不表达的记谱语义按约定丢弃）；
 *  3) 真实谱（悲怆第三章）导出后再导回，音高与音数保持。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { exportMidi, writeVarInt } from '../app/composables/import/midiExporter.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { frac } from '../app/composables/scoreModel.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));

/** 一个音符事件。 */
function note(id, offset, beats, midis, velocity = 96, voice = 0) {
  return {
    id,
    kind: 'note',
    offset,
    onset: offset,
    duration: frac(Math.round(beats * 480), 480),
    pitches: midis.map(midi => ({ midi })),
    velocity,
    voice,
    staff: 0
  };
}

/** 一个 4/4 小节。 */
function measure(index, events) {
  return {
    index,
    events: [events],
    keySignature: 0,
    timeSignature: { num: 4, den: 4 },
    clef: 'treble',
    lengthTicks: 1920
  };
}

/** 最小两声部 Score：上声部单音 + 和弦，下声部单音。 */
function simpleScore() {
  const ppq = 480;
  return {
    title: 'RoundTrip',
    parts: [
      { id: 'up', clef: 'treble', measures: [measure(0, [note('n1', 0, 1, [60]), note('n2', 480, 1, [64, 67, 71])])] },
      { id: 'down', clef: 'bass', measures: [measure(0, [note('n3', 960, 1, [48])])] }
    ],
    tempoMap: [{ tick: 0, usPerQuarter: 500000 }],
    ticksPerQuarter: ppq,
    totalTicks: 1920,
    pickupTicks: 0,
    source: 'fixture'
  };
}

/** 从字节流里读出 16/32 位大端整数。 */
const u16 = (bytes, pos) => ((bytes[pos] << 8) | bytes[pos + 1]) >>> 0;
const u32 = (bytes, pos) =>
  ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0;

describe('writeVarInt（变长整数编码）', () => {
  it('0 / 127 单字节，128 / 300 多字节且续接位正确', () => {
    assert.deepEqual(writeVarInt(0), [0]);
    assert.deepEqual(writeVarInt(127), [0x7f]);
    assert.deepEqual(writeVarInt(128), [0x81, 0x00]);
    // 300 = 0b1_0010_1100 -> 0x82 0x2c
    assert.deepEqual(writeVarInt(300), [0x82, 0x2c]);
  });
});

describe('exportMidi 字节结构', () => {
  it('MThd 头正确，format=1，track 数 = parts + 1，PPQ = score.ticksPerQuarter', () => {
    const bytes = exportMidi(simpleScore());
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
    assert.equal(u32(bytes, 4), 6, 'MThd 长度 6');
    assert.equal(u16(bytes, 8), 1, 'format 1');
    assert.equal(u16(bytes, 10), 3, '2 parts + 1 conductor = 3 tracks');
    assert.equal(u16(bytes, 12), 480, 'PPQ 480');
  });

  it('每条轨以 MTrk 开头、以 end-of-track meta 结尾，长度字段与内容一致', () => {
    const bytes = exportMidi(simpleScore());
    let pos = 14; // 8 头 + 6 头数据
    let tracks = 0;
    while (pos < bytes.length) {
      assert.equal(String.fromCharCode(...bytes.slice(pos, pos + 4)), 'MTrk');
      const length = u32(bytes, pos + 4);
      const start = pos + 8;
      const end = start + length;
      assert.ok(end <= bytes.length, 'track 长度不越界');
      assert.deepEqual([...bytes.slice(end - 3, end)], [0xff, 0x2f, 0x00], 'end-of-track');
      pos = end;
      tracks += 1;
    }
    assert.equal(tracks, 3);
    assert.equal(pos, bytes.length, '字节流被 track 完整吃掉');
  });

  it('conductor 轨有 tempo / time-sig / key-sig meta', () => {
    const bytes = exportMidi(simpleScore());
    const firstTrack = [...bytes.slice(22)];
    assert.ok(firstTrack.includes(0x51), 'tempo meta');
    assert.ok(firstTrack.includes(0x58), 'time signature meta');
    assert.ok(firstTrack.includes(0x59), 'key signature meta');
  });
});

describe('导出 -> 导入往返', () => {
  it('音高 / onset / 时长一致，和弦不丢（velocity 走默认不参与比对）', () => {
    const original = simpleScore();
    const { score: back } = importMidi(exportMidi(original));
    const collect = score =>
      score.parts.flatMap(part =>
        part.measures.flatMap(measure =>
          measure.events
            .flat()
            .filter(event => event.kind === 'note')
            .map(event => ({
              onset: event.onset,
              duration: event.duration,
              midis: event.pitches.map(pitch => pitch.midi).sort((a, b) => a - b)
            }))
        )
      );
    const before = collect(original).sort((a, b) => a.onset - b.onset || a.midis[0] - b.midis[0]);
    const after = collect(back).sort((a, b) => a.onset - b.onset || a.midis[0] - b.midis[0]);
    assert.equal(after.length, before.length);
    for (let i = 0; i < before.length; i += 1) {
      assert.equal(after[i].onset, before[i].onset, `第 ${i} 个音 onset`);
      assert.equal(after[i].duration.num, before[i].duration.num, `第 ${i} 个音时长分子`);
      assert.equal(after[i].duration.den, before[i].duration.den, `第 ${i} 个音时长分母`);
      assert.deepEqual(after[i].midis, before[i].midis, `第 ${i} 个音的音高`);
    }
  });

  it('真实悲怆谱导出再导入：音数 / 音域保持', () => {
    const { score: pathetique } = importMidi(DATA);
    const { score: back } = importMidi(exportMidi(pathetique));
    const pitches = score =>
      score.parts.flatMap(part =>
        part.measures.flatMap(measure => measure.events.flat().flatMap(event => event.pitches.map(p => p.midi)))
      );
    const before = pitches(pathetique);
    const after = pitches(back);
    assert.equal(after.length, before.length, '音数一致');
    assert.equal(Math.min(...after), Math.min(...before), '最低音一致');
    assert.equal(Math.max(...after), Math.max(...before), '最高音一致');
  });
});
