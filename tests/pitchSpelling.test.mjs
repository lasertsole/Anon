/**
 * 音高拼写（pitchSpelling.ts）的直接单测。
 *
 * 这个模块决定「一个 MIDI 音高画在五线谱的哪个位置、要不要升降号」，是最容易
 * 悄悄写错又不容易被渲染测试发现的一层。这里锁住三类事实：
 *  1) 五度圈调号 -> 每个音级的固有升降；
 *  2) 自然音 / 黑键的默认拼写；
 *  3) 升号音（cis / fis / dis / ais）在升号调里不会被写成等音降号，反过来
 *     降号调里的降号音也不会被写成升号。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LETTER_PC,
  accidentalOf,
  alterOf,
  diatonicIndex,
  keySignatureAlter,
  midiOfSpelling,
  naturalMidiOf,
  spellPitch
} from '../app/composables/pitchSpelling.ts';

/** 音级字母：0=C 1=D 2=E 3=F 4=G 5=A 6=B。 */
const C = 0;
const D = 1;
const E = 2;
const F = 3;
const G = 4;
const A = 5;
const B = 6;

describe('五度圈调号', () => {
  it('fifths = 0 时所有音级都是还原', () => {
    for (let letter = 0; letter < 7; letter += 1) assert.equal(keySignatureAlter(letter, 0), 0);
  });

  it('升号调按 F C G D A E B 的顺序升高', () => {
    const oneSharp = [F];
    const twoSharps = [F, C];
    const threeSharps = [F, C, G];
    for (let letter = 0; letter < 7; letter += 1) {
      assert.equal(keySignatureAlter(letter, 1), oneSharp.includes(letter) ? 1 : 0);
      assert.equal(keySignatureAlter(letter, 2), twoSharps.includes(letter) ? 1 : 0);
      assert.equal(keySignatureAlter(letter, 3), threeSharps.includes(letter) ? 1 : 0);
    }
    // 7 个升号：全音级升
    for (let letter = 0; letter < 7; letter += 1) assert.equal(keySignatureAlter(letter, 7), 1);
  });

  it('降号调按 B E A D G C F 的顺序降低', () => {
    const oneFlat = [B];
    const twoFlats = [B, E];
    const threeFlats = [B, E, A];
    for (let letter = 0; letter < 7; letter += 1) {
      assert.equal(keySignatureAlter(letter, -1), oneFlat.includes(letter) ? -1 : 0);
      assert.equal(keySignatureAlter(letter, -2), twoFlats.includes(letter) ? -1 : 0);
      // 本曲 c 小调：3 个降号 = Bb / Eb / Ab
      assert.equal(keySignatureAlter(letter, -3), threeFlats.includes(letter) ? -1 : 0);
    }
    for (let letter = 0; letter < 7; letter += 1) assert.equal(keySignatureAlter(letter, -7), -1);
  });

  it('超出 ±7 的 fifths 被夹到 7 个升降号，不会越界取到 undefined', () => {
    for (let letter = 0; letter < 7; letter += 1) assert.equal(keySignatureAlter(letter, 9), 1);
    for (let letter = 0; letter < 7; letter += 1) assert.equal(keySignatureAlter(letter, -9), -1);
  });
});

describe('自然音与八度', () => {
  it('白键音写成对应字母 + 还原号', () => {
    assert.deepEqual(spellPitch(60, 0), { letter: C, alter: 0, octave: 4 }, '中央 C');
    assert.deepEqual(spellPitch(69, 0), { letter: A, alter: 0, octave: 4 }, 'A4 = 440Hz');
    assert.deepEqual(spellPitch(62, -3), { letter: D, alter: 0, octave: 4 });
  });

  it('naturalMidiOf / midiOfSpelling 与 spellPitch 互逆', () => {
    assert.equal(naturalMidiOf(C, 4), 60);
    assert.equal(naturalMidiOf(A, 4), 69);
    assert.equal(midiOfSpelling({ letter: C, alter: 0, octave: 4 }), 60);
    for (let midi = 0; midi <= 127; midi += 1) {
      for (const fifths of [-7, -3, 0, 2, 3, 5, 7]) {
        assert.equal(midiOfSpelling(spellPitch(midi, fifths)), midi, `midi ${midi} fifths ${fifths}`);
      }
    }
  });

  it('LETTER_PC 是 C 大调半音表', () => {
    assert.deepEqual(LETTER_PC, [0, 2, 4, 5, 7, 9, 11]);
    assert.equal(LETTER_PC[C], 0);
    assert.equal(LETTER_PC[B], 11);
  });
});

describe('升号音不被写成等音降号', () => {
  it('升号调里 cis / fis / dis / ais 保持升号拼写', () => {
    // A 大调（3 个升号）：C# / F# / D# 都在调号内
    assert.deepEqual(spellPitch(61, 3), { letter: C, alter: 1, octave: 4 }, 'cis 不是 des');
    assert.deepEqual(spellPitch(66, 3), { letter: F, alter: 1, octave: 4 }, 'fis 不是 ges');
    assert.deepEqual(spellPitch(63, 3), { letter: D, alter: 1, octave: 4 }, 'dis 不是 es');
    // B 大调（5 个升号）：A# 在调号内
    assert.deepEqual(spellPitch(70, 5), { letter: A, alter: 1, octave: 4 }, 'ais 不是 b');
    // G 大调（1 个升号）：F#
    assert.deepEqual(spellPitch(66, 2), { letter: F, alter: 1, octave: 4 });
  });

  it('c 小调（3 个降号）里 cis / fis 仍写成升号（本曲 .ly 的写法）', () => {
    assert.deepEqual(spellPitch(61, -3), { letter: C, alter: 1, octave: 4 });
    assert.deepEqual(spellPitch(66, -3), { letter: F, alter: 1, octave: 4 });
  });

  it('降号调里的降号音保持降号拼写（不被写成升号）', () => {
    assert.deepEqual(spellPitch(63, -3), { letter: E, alter: -1, octave: 4 }, 'es 不是 dis');
    assert.deepEqual(spellPitch(70, -3), { letter: B, alter: -1, octave: 4 }, 'b 不是 ais');
    assert.deepEqual(spellPitch(68, -3), { letter: A, alter: -1, octave: 4 }, 'as 不是 gis');
  });
});

describe('谱面辅助换算', () => {
  it('diatonicIndex 按八度 × 7 + 音级累加', () => {
    assert.equal(diatonicIndex({ letter: C, alter: 0, octave: 4 }), 28);
    assert.equal(diatonicIndex({ letter: B, alter: 0, octave: 4 }), 34);
    assert.equal(diatonicIndex({ letter: C, alter: 0, octave: 5 }), 35);
  });

  it('accidentalOf / alterOf 互逆（含重升重降）', () => {
    for (const alter of [-2, -1, 0, 1, 2]) {
      assert.equal(alterOf(accidentalOf(alter)), alter);
    }
    assert.equal(accidentalOf(0), undefined);
    assert.equal(accidentalOf(3), undefined);
  });
});
