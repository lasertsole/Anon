/**
 * 编辑器桥接层（editorScoreBridge.ts）的谱号用例。
 *
 * 桥接层是「编辑器扁平音符流」与「大谱表 Score」之间唯一的转换点，谱号在这里第一次
 * 变成数据：`clefMap` 决定每个谱表的起始谱号（可以是 alto / tenor / 8va / 8vb），
 * `clefChanges` 决定小节中途换号。三条最容易静默漂移的性质：
 *
 *  1) 默认仍是钢琴惯例（上 treble / 下 bass），且每个小节都写同一个谱号；
 *  2) 谱号状态**跨小节延续**：一处换号之后，后面小节沿用新谱号，直到再次换号；
 *  3) 拖动反算（`staffStepToMidi`）必须与排版（`stepOf`）用同一份底线表，
 *     否则谱面与拖动各说各话。
 *
 * 纯函数、无 Vue 依赖，可被 `node --test` 直接 import。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BRIDGE_TICKS_PER_QUARTER,
  editorNotesToScore,
  midiToStaffStep,
  staffStepToMidi
} from '../app/composables/editorScoreBridge.ts';
import { stepOf } from '../app/composables/render/clefMapping.ts';
import { layoutScore } from '../app/composables/render/scoreLayout.ts';

/** 4/4 一小节 = 4 个四分音符。 */
const BAR = BRIDGE_TICKS_PER_QUARTER * 4;

/** 八度低音谱号（8vb）：字形仍是 bass，实际音高比谱面低八度。 */
const BASS_8VB = { kind: 'bass', octaveShift: -1 };

/**
 * 造一段足够长（>= 2 小节）的音符流。
 *
 * 每小节 4 个四分音符：上谱表两个（midi >= 60）、下谱表两个（midi < 60），
 * 这样两个谱表在每个小节里都有事件，`measureCount` 稳定为 2。
 */
function twoBarNotes() {
  const notes = [];
  for (let bar = 0; bar < 2; bar += 1) {
    notes.push({ id: `u${bar}a`, midi: 72, duration: 'quarter' });
    notes.push({ id: `d${bar}a`, midi: 48, duration: 'quarter' });
    notes.push({ id: `u${bar}b`, midi: 67, duration: 'quarter' });
    notes.push({ id: `d${bar}b`, midi: 55, duration: 'quarter' });
  }
  return notes;
}

/** 取某个声部。 */
function partOf(score, id) {
  const part = score.parts.find(item => item.id === id);
  assert.ok(part, `派生乐谱里没有 ${id} 声部`);
  return part;
}

describe('桥接层的默认谱号（钢琴惯例）', () => {
  it('不传 clefMap 时上谱表 treble、下谱表 bass，且每个小节都写同一个谱号', () => {
    const score = editorNotesToScore(twoBarNotes());

    const up = partOf(score, 'up');
    const down = partOf(score, 'down');

    assert.equal(up.clef, 'treble');
    assert.equal(down.clef, 'bass');

    // 谱号状态跨小节延续：每个小节的 clef 都等于声部起始谱号。
    assert.ok(up.measures.length >= 2, '至少要有两个小节才能验证延续');
    for (const measure of up.measures) {
      assert.equal(measure.clef, 'treble', `up m${measure.index} 的谱号不是 treble`);
    }
    for (const measure of down.measures) {
      assert.equal(measure.clef, 'bass', `down m${measure.index} 的谱号不是 bass`);
    }
  });
});

describe('clefMap：非常规谱号与八度谱号', () => {
  it('clefMap 覆盖起始谱号，八度谱号写成对象并在每个小节延续', () => {
    const score = editorNotesToScore(twoBarNotes(), undefined, {
      clefMap: { up: 'alto', down: BASS_8VB }
    });

    const up = partOf(score, 'up');
    const down = partOf(score, 'down');

    // 常规谱号在数据里是裸字符串。
    assert.equal(up.clef, 'alto');
    // 八度谱号在数据里是 { kind, octaveShift } 对象。
    assert.deepEqual(down.clef, { kind: 'bass', octaveShift: -1 });

    for (const measure of up.measures) {
      assert.equal(measure.clef, 'alto', `up m${measure.index} 的谱号不是 alto`);
    }
    // 深等于同一个对象：延续下来的谱号必须连 octaveShift 一起保留。
    for (const measure of down.measures) {
      assert.deepEqual(measure.clef, { kind: 'bass', octaveShift: -1 }, `down m${measure.index} 的八度谱号没有延续`);
    }
  });
});

describe('clefChanges：小节中途换号', () => {
  it('单项换号写 clefChange，且新谱号跨小节延续到下一小节起点', () => {
    const score = editorNotesToScore(twoBarNotes(), undefined, {
      clefChanges: [{ part: 'up', measureIndex: 0, offset: 960, clef: 'bass' }]
    });

    const up = partOf(score, 'up');
    const m0 = up.measures[0];
    const m1 = up.measures[1];

    // 小节中途换号：写 clefChange（单项），offset / clef 原样保留。
    assert.ok(m0.clefChange, 'm0 应该有 clefChange');
    assert.equal(m0.clefChange.offset, 960);
    assert.equal(m0.clefChange.clef, 'bass');
    // 小节**起点**的谱号不受中途换号影响。
    assert.equal(m0.clef, 'treble');
    // 换号状态延续到下一小节起点。
    assert.equal(m1.clef, 'bass');
  });

  it('同一小节两次换号写 clefChanges 数组（按 offset 升序），不写 clefChange', () => {
    const score = editorNotesToScore(twoBarNotes(), undefined, {
      clefChanges: [
        // 故意乱序传入：桥接层必须自己按 offset 排序。
        { part: 'up', measureIndex: 0, offset: 1440, clef: 'tenor' },
        { part: 'up', measureIndex: 0, offset: 240, clef: 'alto' }
      ]
    });

    const m0 = partOf(score, 'up').measures[0];

    assert.ok(Array.isArray(m0.clefChanges), 'm0 应该有 clefChanges 数组');
    assert.equal(m0.clefChanges.length, 2);
    assert.equal(m0.clefChanges[0].offset, 240);
    assert.equal(m0.clefChanges[0].clef, 'alto');
    assert.equal(m0.clefChanges[1].offset, 1440);
    assert.equal(m0.clefChanges[1].clef, 'tenor');
    // 多项时不再写单项入口，避免同一处换号被画两遍。
    assert.equal(m0.clefChange, undefined);
    // 小节起点仍是起始谱号。
    assert.equal(m0.clef, 'treble');
  });

  it('offset >= 小节长度视为下一小节起点：m0 无 clefChange，m1.clef 是新谱号', () => {
    const score = editorNotesToScore(twoBarNotes(), undefined, {
      clefChanges: [{ part: 'up', measureIndex: 0, offset: BAR, clef: 'bass' }]
    });

    const up = partOf(score, 'up');
    const m0 = up.measures[0];
    const m1 = up.measures[1];

    // 写在小节线上：不算「小节中途」，不产生谱号图形。
    assert.equal(m0.clefChange, undefined);
    assert.equal(m0.clefChanges, undefined);
    assert.equal(m0.clef, 'treble');
    // 而是成为下一小节的起始谱号。
    assert.equal(m1.clef, 'bass');
  });
});

describe('拖动反算：staffStepToMidi 与 stepOf 互为逆', () => {
  /** 白键 midi（不含黑键：黑键的拼写依赖调号，往返不在本用例的契约内）。 */
  const WHITE_KEYS = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72];

  /** 四种基谱号 + 八度低音谱号。 */
  const CLEFS = ['treble', 'bass', 'alto', 'tenor', BASS_8VB];

  it('step = stepOf(midi) 再 staffStepToMidi(step) 回到原音高', () => {
    for (const clef of CLEFS) {
      const label = typeof clef === 'string' ? clef : `${clef.kind}${clef.octaveShift > 0 ? '+8' : '-8'}`;
      for (const midi of WHITE_KEYS) {
        const step = midiToStaffStep(midi, clef, 0);
        assert.equal(staffStepToMidi(step, clef, 0), midi, `${label} 下 midi ${midi} 往返失败（step ${step}）`);
      }
    }
  });

  it('桥接层的 midiToStaffStep 与排版层的 stepOf 是同一份换算', () => {
    for (const clef of CLEFS) {
      for (const midi of WHITE_KEYS) {
        assert.equal(midiToStaffStep(midi, clef, 0), stepOf(midi, clef, 0));
      }
    }
  });
});

describe('同一 step 在不同谱号下得到不同音高', () => {
  it('step 0 是各谱号的底线音高（treble E4 / bass G2 / alto F3 / tenor D3 / bass-8vb G1）', () => {
    assert.equal(staffStepToMidi(0, 'treble'), 64); // E4
    assert.equal(staffStepToMidi(0, 'bass'), 43); // G2
    assert.equal(staffStepToMidi(0, 'alto'), 53); // F3
    assert.equal(staffStepToMidi(0, 'tenor'), 50); // D3
    // 8vb 表示「实际音高比谱面低八度」：谱面底线 G2 对应实际音高 G1。
    assert.equal(staffStepToMidi(0, BASS_8VB), 31); // G1
  });

  it('同一个 step 在四个谱号下是四个不同音高（反算必须按谱号，不能用全局表）', () => {
    for (const step of [0, 2, 4, 6, 8]) {
      const pitches = ['treble', 'bass', 'alto', 'tenor'].map(clef => staffStepToMidi(step, clef));
      assert.equal(new Set(pitches).size, 4, `step ${step} 在不同谱号下出现重复音高：${pitches.join('/')}`);
    }
    // treble 与 bass 同一个 step 相差一个「十二度」（12 个全音阶步进 = 八度 + 三度）
    assert.equal(staffStepToMidi(4, 'treble') - staffStepToMidi(4, 'bass'), 21); // B4 - D3
  });
});

describe('派生乐谱能被排版层消费', () => {
  it('layoutScore 不抛错，且下谱表行首谱号是 bass', () => {
    const score = editorNotesToScore(twoBarNotes());

    let layout;
    assert.doesNotThrow(() => {
      layout = layoutScore(score);
    }, 'layoutScore 在桥接产物上抛错了');

    assert.ok(layout, 'layoutScore 没有返回结果');
    assert.ok(Array.isArray(layout.systems.down), 'layout.systems.down 不是数组');
    assert.ok(layout.systems.down.length > 0, 'layout.systems.down 是空的');
    assert.equal(layout.systems.down[0].clefs.lower, 'bass');
    // 上谱表行首谱号是 treble（两个声部各取自己的谱号，不能混用）。
    assert.equal(layout.systems.up[0].clefs.upper, 'treble');
  });

  it('clefMap 换成 alto / 8vb 后排版层读到的是新谱号（含八度偏移）', () => {
    const score = editorNotesToScore(twoBarNotes(), undefined, {
      clefMap: { up: 'alto', down: BASS_8VB }
    });

    const layout = layoutScore(score);

    assert.equal(layout.systems.up[0].clefs.upper, 'alto');
    // 字形种类仍是 bass（8vb 与基谱号同形），八度信息在 clefSpecs 里。
    assert.equal(layout.systems.down[0].clefs.lower, 'bass');
    assert.deepEqual(layout.systems.down[0].clefSpecs.lower, { kind: 'bass', octaveShift: -1 });
  });
});
