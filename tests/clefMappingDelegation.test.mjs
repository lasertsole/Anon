/**
 * 谱号映射的「委托一致性」与「边界补全」用例（阶段 5a 新增）。
 *
 * 为什么还要一个文件（而不是塞进 clefMapping.test.mjs）
 * ------------------------------------------------------
 * 已有用例覆盖了「每个函数自己算得对不对」，但**跨模块的委托关系**与**四谱号 ×
 * ±8va/8vb 的完整笛卡尔积**只覆盖了一部分：
 *
 *  - `scoreLayout.staffStep()` 是 `clefMapping.stepOf()` 的薄包装（源码注释明说
 *    「常量与算法只有一份」）。已有用例只在 alto/tenor、midi=60 上抽查过，
 *    没有断言「四个谱号 × 三种八度偏移 × 宽音域」下两者**逐点相等**。
 *    一旦有人把 staffStep 改回自己算，这条会立刻红。
 *  - `ledgerSteps()` 只测了 -2 与两个正数，没有测「谱表内（0..8）不加线」、
 *    「奇数步进（落在间上）也不加线」、以及 0 / 8 这两个端点。
 *  - `octaveMarkOf()` / `glyphKindOf()` 的八度用例只用了 treble / bass；
 *    alto / tenor 的 ±8va/8vb 没有断言（C 谱号 + 小 8 是模板里真实会画的组合）。
 *  - `effectiveClefAt()` 的八度边界只测了 treble 8vb；alto / tenor 的 ±8va/8vb
 *    在换号 tick 处的整段切换没有覆盖。
 *
 * 这里全部是纯函数断言，不碰 DOM / 网络，属于 unit 层。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CLEF_KINDS,
  clefSpecKey,
  effectiveClefAt,
  glyphKindOf,
  midiOfStep,
  octaveMarkOf,
  octaveStepOffset,
  stepOf
} from '../app/composables/render/clefMapping.ts';
import { ledgerSteps, staffStep } from '../app/composables/render/scoreLayout.ts';

/** 四个基谱号 × 三种八度偏移（常规 / 8va / 8vb）的完整谱号集合。 */
const ALL_SPECS = CLEF_KINDS.flatMap(kind => [kind, { kind, octaveShift: 1 }, { kind, octaveShift: -1 }]);

/** 宽音域的自然音（调号 0 下全是自然音，往返承诺只对自然音成立）。 */
const NATURAL_MIDIS = [
  36, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84
];

describe('scoreLayout.staffStep 是 clefMapping.stepOf 的薄包装（逐点相等）', () => {
  it('四个谱号 × 三种八度偏移 × 宽音域：staffStep 与 stepOf 完全一致', () => {
    for (const spec of ALL_SPECS) {
      for (const midi of NATURAL_MIDIS) {
        assert.equal(
          staffStep(midi, spec, 0),
          stepOf(midi, spec, 0),
          `${clefSpecKey(spec)} 下 midi ${midi}：staffStep 与 stepOf 不一致（委托被破坏）`
        );
      }
    }
  });

  it('带 spelling 覆盖时也走同一份换算（不是只在无 spelling 时相等）', () => {
    // 降号写法：B♭4(70) 写成 letter=6(B) alter=-1 octave=4
    const spelling = { letter: 6, alter: -1, octave: 4 };
    for (const spec of ALL_SPECS) {
      assert.equal(
        staffStep(70, spec, 0, spelling),
        stepOf(70, spec, 0, spelling),
        `${clefSpecKey(spec)} 下带 spelling 的 staffStep 与 stepOf 不一致`
      );
    }
  });

  it('非零调号下也一致（fifths 透传，不被包装层吞掉）', () => {
    for (const fifths of [-3, -1, 1, 3]) {
      for (const spec of ALL_SPECS) {
        for (const midi of [61, 66, 68, 70]) {
          assert.equal(
            staffStep(midi, spec, fifths),
            stepOf(midi, spec, fifths),
            `${clefSpecKey(spec)} fifths=${fifths} midi=${midi}：staffStep 与 stepOf 不一致`
          );
        }
      }
    }
  });
});

describe('ledgerSteps 的边界：谱表内与奇数步进都不加线', () => {
  it('谱表内（step 0..8）一条加线都不需要', () => {
    for (let step = 0; step <= 8; step += 1) {
      assert.deepEqual(ledgerSteps(step), [], `step ${step} 在谱表内，不应有加线`);
    }
  });

  it('奇数步进（落在间上）同样不加线', () => {
    for (const step of [-1, 1, 3, 5, 7, 9]) {
      assert.deepEqual(ledgerSteps(step), [], `step ${step} 落在间上，不应有加线`);
    }
  });

  it('下加线从 -2 起每两条一条，且按 step 由近到远排列', () => {
    assert.deepEqual(ledgerSteps(-2), [-2]);
    assert.deepEqual(ledgerSteps(-4), [-2, -4]);
    assert.deepEqual(ledgerSteps(-9), [-2, -4, -6, -8]);
  });

  it('上加线从 10 起每两条一条', () => {
    assert.deepEqual(ledgerSteps(10), [10]);
    assert.deepEqual(ledgerSteps(12), [10, 12]);
    assert.deepEqual(ledgerSteps(15), [10, 12, 14]);
  });

  it('加线条数与「超出谱表的偶数步进数」一致（与 stepOf 同口径）', () => {
    // treble 底线 E4(64)=step 0；C4(60) 是 step -2 ⇒ 1 条下加线
    assert.equal(ledgerSteps(stepOf(60, 'treble', 0)).length, 1);
    // A3(57) 是 step -4 ⇒ 2 条
    assert.equal(ledgerSteps(stepOf(57, 'treble', 0)).length, 2);
    // 8va 高音谱表上 C4 的谱面位置低 7 步 ⇒ step -9 ⇒ 4 条
    assert.equal(ledgerSteps(stepOf(60, { kind: 'treble', octaveShift: 1 }, 0)).length, 4);
  });
});

describe('octaveMarkOf / glyphKindOf：alto / tenor 的 ±8va / 8vb', () => {
  it('四个基谱号的常规形态都没有小 8，字形就是自己', () => {
    for (const kind of CLEF_KINDS) {
      assert.equal(octaveMarkOf(kind), null, `${kind} 常规形态不应有小 8`);
      assert.equal(glyphKindOf(kind), kind);
    }
  });

  it('alto / tenor 的 8va 与 8vb 都保留 C 谱号字形，只多一个小 8', () => {
    for (const kind of ['alto', 'tenor']) {
      assert.equal(glyphKindOf({ kind, octaveShift: 1 }), kind, `${kind} 8va 字形应仍是 ${kind}`);
      assert.equal(glyphKindOf({ kind, octaveShift: -1 }), kind, `${kind} 8vb 字形应仍是 ${kind}`);
      assert.equal(octaveMarkOf({ kind, octaveShift: 1 }), '8va', `${kind} 8va 标记错`);
      assert.equal(octaveMarkOf({ kind, octaveShift: -1 }), '8vb', `${kind} 8vb 标记错`);
    }
  });

  it('八度偏移的步进量对四个谱号都是 ±7（与字形无关）', () => {
    for (const kind of CLEF_KINDS) {
      assert.equal(octaveStepOffset({ kind, octaveShift: 1 }), 7, `${kind} 8va 偏移应为 +7`);
      assert.equal(octaveStepOffset({ kind, octaveShift: -1 }), -7, `${kind} 8vb 偏移应为 -7`);
    }
  });

  it('alto / tenor 的 8va 让同一个音在谱面上低 7 步、8vb 高 7 步', () => {
    for (const kind of ['alto', 'tenor']) {
      for (const midi of [48, 60, 72]) {
        const plain = stepOf(midi, kind, 0);
        assert.equal(stepOf(midi, { kind, octaveShift: 1 }, 0), plain - 7, `${kind} 8va 偏移错`);
        assert.equal(stepOf(midi, { kind, octaveShift: -1 }, 0), plain + 7, `${kind} 8vb 偏移错`);
      }
    }
  });
});

describe('effectiveClefAt：alto / tenor 的 ±8va / 8vb 在换号 tick 处整段切换', () => {
  it('alto → alto·8va：tick 前一位是常规 alto，本 tick 起带 +1 八度', () => {
    const measure = { clef: 'alto', clefChange: { offset: 480, clef: { kind: 'alto', octaveShift: 1 } } };
    const before = effectiveClefAt(measure, 479, 'alto');
    const at = effectiveClefAt(measure, 480, 'alto');
    assert.equal(glyphKindOf(before), 'alto');
    assert.equal(before.octaveShift, 0);
    assert.equal(glyphKindOf(at), 'alto');
    assert.equal(at.octaveShift, 1);
    // 同一个音在换号后谱面位置低 7 步
    assert.equal(stepOf(60, at, 0) - stepOf(60, before, 0), -7);
  });

  it('tenor → tenor·8vb：tick 前一位是常规 tenor，本 tick 起带 -1 八度', () => {
    const measure = { clef: 'tenor', clefChange: { offset: 960, clef: { kind: 'tenor', octaveShift: -1 } } };
    const before = effectiveClefAt(measure, 959, 'tenor');
    const at = effectiveClefAt(measure, 960, 'tenor');
    assert.equal(glyphKindOf(before), 'tenor');
    assert.equal(before.octaveShift, 0);
    assert.equal(glyphKindOf(at), 'tenor');
    assert.equal(at.octaveShift, -1);
    assert.equal(stepOf(60, at, 0) - stepOf(60, before, 0), 7);
  });

  it('alto·8va → tenor·8vb 的跨字形换号：字形与八度同时切换', () => {
    const measure = {
      clef: { kind: 'alto', octaveShift: 1 },
      clefChange: { offset: 384, clef: { kind: 'tenor', octaveShift: -1 } }
    };
    const before = effectiveClefAt(measure, 383, 'alto');
    const at = effectiveClefAt(measure, 384, 'alto');
    assert.equal(glyphKindOf(before), 'alto');
    assert.equal(before.octaveShift, 1);
    assert.equal(glyphKindOf(at), 'tenor');
    assert.equal(at.octaveShift, -1);
  });

  it('clefChanges 数组里 alto / tenor 的八度换号按 offset 依次生效', () => {
    const measure = {
      clef: 'treble',
      clefChanges: [
        { offset: 192, clef: { kind: 'alto', octaveShift: 1 } },
        { offset: 576, clef: { kind: 'tenor', octaveShift: -1 } }
      ]
    };
    assert.equal(glyphKindOf(effectiveClefAt(measure, 0, 'treble')), 'treble');
    assert.equal(effectiveClefAt(measure, 191, 'treble').octaveShift, 0);
    assert.equal(glyphKindOf(effectiveClefAt(measure, 192, 'treble')), 'alto');
    assert.equal(effectiveClefAt(measure, 192, 'treble').octaveShift, 1);
    assert.equal(glyphKindOf(effectiveClefAt(measure, 575, 'treble')), 'alto');
    assert.equal(glyphKindOf(effectiveClefAt(measure, 576, 'treble')), 'tenor');
    assert.equal(effectiveClefAt(measure, 576, 'treble').octaveShift, -1);
  });
});

describe('四谱号 × ±8va/8vb 的往返回环（stepOf ↔ midiOfStep）', () => {
  it('全部 12 种谱号形态下，自然音往返都回到原音高', () => {
    for (const spec of ALL_SPECS) {
      for (const midi of NATURAL_MIDIS) {
        const step = stepOf(midi, spec, 0);
        assert.equal(
          midiOfStep(step, spec, 0),
          midi,
          `${clefSpecKey(spec)} 下 midi ${midi} 往返不一致（step ${step}）`
        );
      }
    }
  });

  it('alto / tenor 的 8va 与 8vb 各自闭环（不是只有常规形态闭环）', () => {
    for (const kind of ['alto', 'tenor']) {
      for (const octaveShift of [1, -1]) {
        const spec = { kind, octaveShift };
        for (const midi of [48, 55, 60, 67, 72]) {
          assert.equal(
            midiOfStep(stepOf(midi, spec, 0), spec, 0),
            midi,
            `${clefSpecKey(spec)} 下 midi ${midi} 往返失败`
          );
        }
      }
    }
  });
});
