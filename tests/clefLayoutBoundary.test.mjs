/**
 * 有效谱号对**排版结果**的影响：音符 step、符干翻转、符杠方向/锚点、符杠按谱号切分、
 * 加线统计口径。
 *
 * 这些是「非常规谱号 / 中途换谱号」在谱面上真正可见的部分：
 *  - 同一个音在 treble 与 bass 下相差 12 个步进，符干方向可能整体翻转；
 *  - 小节中途换号后，后半段的音必须按新谱号定位（含 8va/8vb 的 ±7）；
 *  - 符杠不能跨两个谱号体系连在一起（step 不在同一套坐标里，会斜出谱表）；
 *  - 加线统计（报告口径）必须和渲染用同一个有效谱号。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_LAYOUT, layoutPart, staffStep } from '../app/composables/render/scoreLayout.ts';
import { isFarStep, isAbsurdStep, countStepsWhere } from '../app/composables/render/ledgerSteps.ts';
import { frac } from '../app/composables/scoreModel.ts';

const TPQ = 384;
const BAR = TPQ * 4;

/** 一个八分音符事件。 */
function eighth(id, offset, midi, extra = {}) {
  return {
    id,
    kind: 'note',
    offset,
    onset: offset,
    duration: frac(1, 2),
    pitches: [{ midi }],
    voice: 0,
    staff: 0,
    ...extra
  };
}

/** 单声部小节（2/2 拍 = 4 个四分音符，方便四个八分连成一组）。 */
function measure(index, events, clef, extra = {}) {
  return {
    index,
    events: [events],
    keySignature: 0,
    timeSignature: { num: 2, den: 2 },
    clef,
    lengthTicks: BAR,
    ...extra
  };
}

/** 只排一个小节，取它的 placement 列表。 */
function place(measures, clef) {
  const systems = layoutPart(measures, clef, 0, DEFAULT_LAYOUT, TPQ);
  return systems[0].measures[0];
}

describe('同一个音在不同谱号下的纵向位置', () => {
  /** 同一颗 G4 分别写在两种谱号的小节里（小节自带谱号，所以两边都要建对）。 */
  const withClef = clef => measure(0, [eighth('n1', 0, 67 /* G4 */)], clef);

  it('treble → bass 的 step 相差 12，且符干由朝上翻成朝下', () => {
    const treble = place([withClef('treble')], 'treble');
    const bass = place([withClef('bass')], 'bass');
    const trebleStep = treble.events[0].pitches[0].step;
    const bassStep = bass.events[0].pitches[0].step;
    assert.equal(bassStep - trebleStep, 12, 'treble↔bass 的 step 差不是 12');
    assert.equal(treble.events[0].stem, 'up', 'G4 在高音谱表应朝上');
    assert.equal(bass.events[0].stem, 'down', 'G4 在低音谱表应朝下');
  });

  it('alto / tenor 不再崩，且 step 与共享映射一致', () => {
    for (const clef of ['alto', 'tenor']) {
      const placed = place([measure(0, [eighth('n1', 0, 60)], clef)], clef);
      assert.equal(placed.events.length, 1);
      assert.equal(placed.events[0].clef, clef);
      assert.equal(
        placed.events[0].pitches[0].step,
        staffStep(60, clef, 0),
        `${clef} 的 step 与 shared staffStep 不一致`
      );
    }
  });

  it('8va 让同一个音整体低 7 个步进，placement 同时带上 clefSpec', () => {
    const plain = place([measure(0, [eighth('n1', 0, 72)], 'treble')], 'treble');
    const shifted = place([measure(0, [eighth('n1', 0, 72)], { kind: 'treble', octaveShift: 1 })], {
      kind: 'treble',
      octaveShift: 1
    });
    assert.equal(plain.events[0].pitches[0].step - shifted.events[0].pitches[0].step, 7);
    assert.equal(shifted.events[0].clef, 'treble');
    assert.deepEqual(shifted.events[0].clefSpec, { kind: 'treble', octaveShift: 1 });
    assert.equal(plain.events[0].clefSpec.octaveShift, 0);
  });
});

describe('小节中途换谱号', () => {
  /** 四个八分音（+ 在 offset 384 换成低音谱号）。 */
  const build = () =>
    measure(0, [eighth('a', 0, 72), eighth('b', 192, 74), eighth('c', 384, 76), eighth('d', 576, 78)], 'treble', {
      clefChange: { offset: 384, clef: 'bass' }
    });

  it('换号后的音按新谱号定位（同一 midi 的 step 比换号前多 12）', () => {
    const withChange = place([build()], 'treble');
    // 换号前（'b'，offset 192）按 treble；换号后（'c'，offset 384）按 bass
    const before = withChange.events.find(item => item.event.id === 'b');
    const after = withChange.events.find(item => item.event.id === 'c');
    assert.equal(before.clef, 'treble');
    assert.equal(after.clef, 'bass');
    assert.equal(before.pitches[0].step, staffStep(74, 'treble', 0));
    assert.equal(after.pitches[0].step, staffStep(76, 'bass', 0));
    // D5(treble)=6、E5(bass)=19：换号后的 step 直接跳到另一套坐标里（差 13）
    assert.equal(before.pitches[0].step, 6);
    assert.equal(after.pitches[0].step, 19);
  });

  it('符杠在有效谱号边界处被切开（两个体系不连成一根杠）', () => {
    const events = [eighth('a', 0, 72), eighth('b', 192, 74), eighth('c', 384, 76), eighth('d', 576, 78)];
    // 2/2 拍、无换号：四个八分连成一整组
    const continuous = place([measure(0, events, 'treble')], 'treble');
    assert.equal(continuous.beams.length, 1, '没有换号时应是一整组符杠');
    assert.equal(continuous.beams[0].events.length, 4);

    // 在 offset 384 换号：前后各两个，分成两组
    const split = place([measure(0, events, 'treble', { clefChange: { offset: 384, clef: 'bass' } })], 'treble');
    assert.equal(split.beams.length, 2, '跨谱号的符杠没有被切开');
    assert.deepEqual(
      split.beams.map(beam => beam.events.length),
      [2, 2]
    );

    // 每组符杠的锚点只在**自己组**的音符步进之上 / 之下（不能跨体系比较）
    const stepOfEvent = new Map(
      split.events.map(item => [item.event.id, Math.max(...item.pitches.map(pitch => pitch.step))])
    );
    for (const beam of split.beams) {
      const steps = beam.events.map(item => stepOfEvent.get(item.eventId));
      const anchor = beam.direction === 'up' ? Math.max(...steps) : Math.min(...steps);
      if (beam.direction === 'up') {
        assert.ok(beam.step > anchor, `向上的符杠锚点 ${beam.step} 不在音符 ${anchor} 之上`);
      } else {
        assert.ok(beam.step < anchor, `向下的符杠锚点 ${beam.step} 不在音符 ${anchor} 之下`);
      }
    }
  });

  it('8va 边界同样切分符杠（八度谱号也算一个体系）', () => {
    const events = [eighth('a', 0, 72), eighth('b', 192, 74), eighth('c', 384, 76), eighth('d', 576, 78)];
    const split = place(
      [
        measure(0, events, 'treble', {
          clefChange: { offset: 384, clef: { kind: 'treble', octaveShift: 1 } }
        })
      ],
      'treble'
    );
    assert.equal(split.beams.length, 2, '8va 边界没有切分符杠');
  });

  it('一小节内多次换号（clefChanges）产出多个谱号图形', () => {
    const placed = place(
      [
        measure(0, [eighth('a', 0, 72), eighth('b', 192, 74), eighth('c', 384, 76)], 'treble', {
          clefChanges: [
            { offset: 96, clef: 'alto' },
            { offset: 384, clef: 'bass' }
          ]
        })
      ],
      'treble'
    );
    assert.equal(placed.clefGlyphs.length, 2, '两次换号应产出两个谱号图形');
    assert.deepEqual(
      placed.clefGlyphs.map(glyph => glyph.clef),
      ['alto', 'bass']
    );
    // 图形之后的音按新谱号定位
    const c = placed.events.find(item => item.event.id === 'c');
    assert.equal(c.clef, 'bass');
  });

  it('行首谱号带 clefSpecs（8vb 的下谱表）', () => {
    const systems = layoutPart(
      [measure(0, [eighth('a', 0, 43)], { kind: 'bass', octaveShift: -1 })],
      { kind: 'bass', octaveShift: -1 },
      0,
      DEFAULT_LAYOUT,
      TPQ
    );
    assert.deepEqual(systems[0].clefSpecs.upper, { kind: 'bass', octaveShift: -1 });
    assert.equal(systems[0].clefs.upper, 'bass');
  });
});

describe('加线统计与渲染同口径（effectiveClefAt）', () => {
  it('换号之后的音按新谱号统计，而不是按小节起点谱号', () => {
    const score = {
      title: 't',
      parts: [
        {
          id: 'up',
          clef: 'treble',
          measures: [
            measure(0, [eighth('a', 0, 48 /* C3 → treble step -9 */), eighth('b', 384, 48)], 'treble', {
              lengthTicks: BAR,
              clefChange: { offset: 384, clef: 'bass' }
            })
          ]
        }
      ],
      tempoMap: [{ tick: 0, usPerQuarter: 500000 }],
      ticksPerQuarter: TPQ,
      totalTicks: BAR,
      pickupTicks: 0
    };
    // 前半段：treble 下 C3 是 -9（荒谬）；换号后：bass 下 C3 是 3（正常）
    assert.equal(isAbsurdStep(staffStep(48, 'treble', 0)), true);
    assert.equal(isAbsurdStep(staffStep(48, 'bass', 0)), false);
    assert.equal(countStepsWhere(score, isAbsurdStep), 1, '换号后的音被按旧谱号统计了');
    assert.equal(countStepsWhere(score, isFarStep), 1, '换号后的音被按旧谱号统计了（far）');
  });
});
