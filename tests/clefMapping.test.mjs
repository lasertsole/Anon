/**
 * 谱号映射（clefMapping.ts）纯函数用例。
 *
 * 这是「非常规谱号」功能的地基：四基谱号的底线表、8va/8vb 的 ±7 步进偏移、
 * stepOf ↔ midiOfStep 的往返、有效谱号在换号 tick 处的边界。排版层、装饰音定位、
 * 加线统计、编辑器拖动反算全部读这一份，所以这里任何一条失败都会让上游集体错位。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BOTTOM_LINE_DIATONIC,
  CLEF_KINDS,
  clefSpecEquals,
  clefSpecKey,
  clefSpecName,
  clefSpecValue,
  effectiveClefAt,
  glyphKindOf,
  isClefKind,
  keySignatureSteps,
  measureClefChanges,
  midiOfStep,
  normalizeOctaveShift,
  octaveMarkOf,
  octaveStepOffset,
  parseClefName,
  startClefOf,
  stepOf,
  toClefSpec
} from '../app/composables/render/clefMapping.ts';
import { diatonicIndex, spellPitch } from '../app/composables/pitchSpelling.ts';

/** 四个基谱号各自的底线音高（MIDI）与名称。 */
const BOTTOM_MIDI = { treble: 64 /* E4 */, bass: 43 /* G2 */, alto: 53 /* F3 */, tenor: 50 /* D3 */ };

describe('四基谱号的底线与步进', () => {
  it('每张谱号的底线音高落在 step = 0', () => {
    for (const kind of CLEF_KINDS) {
      const midi = BOTTOM_MIDI[kind];
      assert.equal(stepOf(midi, kind, 0), 0, `${kind} 底线 ${midi} 不在 step 0`);
    }
  });

  it('treble 与 bass 对同一个音高相差 12 个步进（渲染层符干/加线翻转的根源）', () => {
    // 底线：treble E4（序号 30）、bass G2（序号 18），相差 12 个全音阶步进。
    // 因此同一个音在低音谱表上的 step 比高音谱表**大 12**（画得更靠上）。
    for (const midi of [55, 60, 64, 67, 72]) {
      assert.equal(stepOf(midi, 'bass', 0) - stepOf(midi, 'treble', 0), 12, `midi ${midi} 在两个谱号下的步进差不是 12`);
    }
  });

  it('alto / tenor 的底线比 bass 高，所以同一个音的 step 更小（alto −6、tenor −4）', () => {
    // 底线序号：treble E4=30 > alto F3=24 > tenor D3=22 > bass G2=18。
    // step = 音高序号 − 底线序号，底线越大 step 越小。
    for (const midi of [60, 64, 67]) {
      assert.equal(stepOf(midi, 'alto', 0) - stepOf(midi, 'bass', 0), -6);
      assert.equal(stepOf(midi, 'tenor', 0) - stepOf(midi, 'bass', 0), -4);
    }
  });

  it('底线表只有一份（数值 = 该谱号底线音高的全音阶序号）', () => {
    // E4 / G2 / F3 / D3 的全音阶序号：4*7+2=30、2*7+4=18、3*7+3=24、3*7+1=22
    const expected = { treble: 30, bass: 18, alto: 24, tenor: 22 };
    for (const kind of CLEF_KINDS) {
      assert.equal(BOTTOM_LINE_DIATONIC[kind], expected[kind], `${kind} 底线序号不一致`);
      assert.equal(
        BOTTOM_LINE_DIATONIC[kind],
        diatonicIndex(spellPitch(BOTTOM_MIDI[kind], 0)),
        `${kind} 底线序号与底线音高的拼写不一致`
      );
    }
  });
});

describe('8va / 8vb 的八度偏移', () => {
  it('8va（+1）让同一个音在谱面上低 7 个步进，8vb（-1）高 7 个步进', () => {
    for (const kind of CLEF_KINDS) {
      for (const midi of [48, 60, 72]) {
        const plain = stepOf(midi, kind, 0);
        assert.equal(stepOf(midi, { kind, octaveShift: 1 }, 0), plain - 7, `${kind} 8va 偏移错`);
        assert.equal(stepOf(midi, { kind, octaveShift: -1 }, 0), plain + 7, `${kind} 8vb 偏移错`);
      }
    }
  });

  it('8va 高音谱表上 E5 画在最下面一条线（即「写低八度」）', () => {
    assert.equal(stepOf(76, { kind: 'treble', octaveShift: 1 }, 0), 0);
    assert.equal(stepOf(52, { kind: 'treble', octaveShift: -1 }, 0), 0);
  });

  it('octaveStepOffset / octaveMarkOf / glyphKindOf 三个派生视图一致', () => {
    assert.equal(octaveStepOffset('treble'), 0);
    assert.equal(octaveStepOffset({ kind: 'bass', octaveShift: 1 }), 7);
    assert.equal(octaveStepOffset({ kind: 'bass', octaveShift: -1 }), -7);
    assert.equal(octaveMarkOf('alto'), null);
    assert.equal(octaveMarkOf({ kind: 'treble', octaveShift: 1 }), '8va');
    assert.equal(octaveMarkOf({ kind: 'bass', octaveShift: -1 }), '8vb');
    assert.equal(glyphKindOf({ kind: 'tenor', octaveShift: -1 }), 'tenor');
    assert.equal(clefSpecName({ kind: 'bass', octaveShift: 1 }), 'bass·8va');
  });
});

describe('stepOf 与 midiOfStep 互为逆', () => {
  it('四种谱号（含 8va/8vb）对调内自然音往返一致', () => {
    const specs = [
      'treble',
      'bass',
      'alto',
      'tenor',
      { kind: 'treble', octaveShift: 1 },
      { kind: 'treble', octaveShift: -1 },
      { kind: 'bass', octaveShift: 1 },
      { kind: 'bass', octaveShift: -1 },
      { kind: 'alto', octaveShift: 1 },
      { kind: 'tenor', octaveShift: -1 }
    ];
    // 只取白键（调号 0 下每个音都是自然音），黑键由调号决定写法、不在往返承诺里
    const naturalMidis = [
      36, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84
    ];
    for (const spec of specs) {
      for (const midi of naturalMidis) {
        const step = stepOf(midi, spec, 0);
        assert.equal(
          midiOfStep(step, spec, 0),
          midi,
          `${clefSpecKey(spec)} 下 midi ${midi} 往返不一致（step ${step}）`
        );
      }
    }
  });

  it('调号内的临时升降按调号还原（C 大调下 #F 写成 F# 折回原位）', () => {
    // G 大调（fifths=1）里 F 线自带升号：F#4(66) 与 F4 的步进相同
    assert.equal(stepOf(66, 'treble', 1), stepOf(65, 'treble', 1));
    assert.equal(midiOfStep(stepOf(66, 'treble', 1), 'treble', 1), 66);
  });
});

describe('ClefSpec 的规范化与比较', () => {
  it('裸字符串、缺省八度都规范成同一个 spec', () => {
    assert.deepEqual(toClefSpec('bass'), { kind: 'bass', octaveShift: 0 });
    assert.deepEqual(toClefSpec({ kind: 'bass' }), { kind: 'bass', octaveShift: 0 });
    assert.deepEqual(toClefSpec(undefined, 'alto'), { kind: 'alto', octaveShift: 0 });
    assert.equal(clefSpecEquals('bass', { kind: 'bass', octaveShift: 0 }), true);
    assert.equal(clefSpecEquals('bass', { kind: 'bass', octaveShift: 1 }), false);
  });

  it('clefSpecValue 让常规谱号保持裸字符串（旧文件字节不变）', () => {
    assert.equal(clefSpecValue('bass'), 'bass');
    assert.equal(clefSpecValue({ kind: 'bass', octaveShift: 0 }), 'bass');
    assert.deepEqual(clefSpecValue({ kind: 'bass', octaveShift: 1 }), { kind: 'bass', octaveShift: 1 });
  });

  it('clefSpecKey 是稳定分组键', () => {
    assert.equal(clefSpecKey('treble'), 'treble');
    assert.equal(clefSpecKey({ kind: 'bass', octaveShift: 1 }), 'bass+8');
    assert.equal(clefSpecKey({ kind: 'bass', octaveShift: -1 }), 'bass-8');
  });

  it('normalizeOctaveShift 接受数字、字符串与 8va/8vb 文本', () => {
    assert.equal(normalizeOctaveShift(1), 1);
    assert.equal(normalizeOctaveShift(-1), -1);
    assert.equal(normalizeOctaveShift('8va'), 1);
    assert.equal(normalizeOctaveShift('8vb'), -1);
    assert.equal(normalizeOctaveShift('nope'), 0);
    assert.equal(normalizeOctaveShift(undefined), 0);
  });

  it('isClefKind 只认四种基谱号', () => {
    for (const kind of CLEF_KINDS) assert.equal(isClefKind(kind), true);
    for (const value of ['g', 'bass+8', 1, null, undefined, { kind: 'bass' }]) {
      assert.equal(isClefKind(value), false);
    }
  });
});

describe('parseClefName：LilyPond / 手写数据里的谱号名', () => {
  it('基谱号与 LilyPond 别名', () => {
    assert.deepEqual(parseClefName('treble'), { kind: 'treble', octaveShift: 0 });
    assert.deepEqual(parseClefName('G'), { kind: 'treble', octaveShift: 0 });
    assert.deepEqual(parseClefName('violin'), { kind: 'treble', octaveShift: 0 });
    assert.deepEqual(parseClefName('F'), { kind: 'bass', octaveShift: 0 });
    assert.deepEqual(parseClefName('C'), { kind: 'alto', octaveShift: 0 });
    assert.deepEqual(parseClefName('tenor'), { kind: 'tenor', octaveShift: 0 });
    assert.deepEqual(parseClefName('c4'), { kind: 'tenor', octaveShift: 0 });
  });

  it('八度后缀：^8 / +8 / 8va 是 8va，_8 / -8 / 8vb 是 8vb', () => {
    for (const text of ['treble^8', 'treble+8', 'treble8va', '"treble^8"']) {
      assert.deepEqual(parseClefName(text), { kind: 'treble', octaveShift: 1 }, text);
    }
    for (const text of ['bass_8', 'bass-8', 'bass8vb', '"bass_8"']) {
      assert.deepEqual(parseClefName(text), { kind: 'bass', octaveShift: -1 }, text);
    }
  });

  it('认不出的名字返回 null（由调用方决定回退或报错）', () => {
    for (const text of ['', 'mezzo-soprano', 'banjo']) assert.equal(parseClefName(text), null);
  });
});

describe('有效谱号（effectiveClefAt）的边界', () => {
  const measure = {
    clef: 'bass',
    clefChange: { offset: 960, clef: 'treble' }
  };

  it('换号 tick 前一位仍是旧谱号，本 tick 与后一位是新谱号', () => {
    assert.equal(glyphKindOf(effectiveClefAt(measure, 959, 'bass')), 'bass');
    assert.equal(glyphKindOf(effectiveClefAt(measure, 960, 'bass')), 'treble');
    assert.equal(glyphKindOf(effectiveClefAt(measure, 961, 'bass')), 'treble');
  });

  it('八度谱号在边界处也整段切换（不是只换字形）', () => {
    const withOctave = { clef: 'treble', clefChange: { offset: 384, clef: { kind: 'treble', octaveShift: -1 } } };
    assert.equal(effectiveClefAt(withOctave, 383, 'treble').octaveShift, 0);
    assert.equal(effectiveClefAt(withOctave, 384, 'treble').octaveShift, -1);
    // 同一个音的步进在换号后整体 +7（8vb 让谱面高一个八度）
    const before = stepOf(72, effectiveClefAt(withOctave, 383, 'treble'), 0);
    const after = stepOf(72, effectiveClefAt(withOctave, 384, 'treble'), 0);
    assert.equal(after - before, 7);
  });

  it('一小节多次换号按 offset 依次生效（clefChanges 数组）', () => {
    const multi = {
      clef: 'treble',
      clefChanges: [
        { offset: 192, clef: 'alto' },
        { offset: 576, clef: 'tenor' }
      ]
    };
    assert.equal(glyphKindOf(effectiveClefAt(multi, 0, 'treble')), 'treble');
    assert.equal(glyphKindOf(effectiveClefAt(multi, 192, 'treble')), 'alto');
    assert.equal(glyphKindOf(effectiveClefAt(multi, 575, 'treble')), 'alto');
    assert.equal(glyphKindOf(effectiveClefAt(multi, 576, 'treble')), 'tenor');
  });

  it('旧的单项 clefChange 与新的 clefChanges 会被合并排序', () => {
    const mixed = {
      clef: 'bass',
      clefChange: { offset: 768, clef: 'treble' },
      clefChanges: [{ offset: 384, clef: 'alto' }]
    };
    assert.deepEqual(
      measureClefChanges(mixed).map(change => change.offset),
      [384, 768]
    );
    assert.equal(glyphKindOf(effectiveClefAt(mixed, 400, 'bass')), 'alto');
    assert.equal(glyphKindOf(effectiveClefAt(mixed, 800, 'bass')), 'treble');
  });

  it('startClefOf 在 measure.clef 缺省时回退', () => {
    assert.equal(glyphKindOf(startClefOf({}, 'tenor')), 'tenor');
    assert.equal(glyphKindOf(startClefOf({ clef: 'alto' }, 'tenor')), 'alto');
  });
});

describe('调号位置表（keySignatureSteps）', () => {
  it('treble / bass 仍是与原谱对位校准过的固定表', () => {
    assert.deepEqual(keySignatureSteps('treble', -3, 3), [4, 7, 3]);
    assert.deepEqual(keySignatureSteps('bass', -3, 3), [2, 5, 1]);
    assert.deepEqual(keySignatureSteps('treble', 3, 3), [8, 5, 9]);
    assert.deepEqual(keySignatureSteps('bass', 3, 3), [6, 3, 7]);
  });

  it('alto / tenor 由 treble 表按底线差平移并折回谱表内', () => {
    // treble 前三个降号 [4,7,3] + 6 → [10,13,9] → 折回 [3,6,2]
    assert.deepEqual(keySignatureSteps('alto', -3, 3), [3, 6, 2]);
    // + 8 → [12,15,11] → 折回 [5,8,4]
    assert.deepEqual(keySignatureSteps('tenor', -3, 3), [5, 8, 4]);
  });

  it('8va 的调号整体比常规谱号低 7 个步进', () => {
    for (const kind of CLEF_KINDS) {
      const plain = keySignatureSteps(kind, -5, 5);
      const up = keySignatureSteps({ kind, octaveShift: 1 }, -5, 5);
      assert.deepEqual(
        up,
        plain.map(step => step - 7),
        `${kind} 8va 调号没有整体下移`
      );
    }
  });

  it('没有升降号时返回空数组', () => {
    assert.deepEqual(keySignatureSteps('treble', 0), []);
  });
});
