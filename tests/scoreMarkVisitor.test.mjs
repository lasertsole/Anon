/**
 * `ScoreMarkVisitor` 的语义守门用例（F 项合并后的唯一遍历）。
 *
 * 被合并掉的三个同构遍历原本各自维护「容差比较 / tie-break / 越界处理」，
 * 这些细节一旦有一处写反，只会表现为「某些记号悄悄没挂上」，很难从总数看出来。
 * 这里用最小合成 Score 把每条语义钉死：
 *  - 容差边界（含等号）与「取最近」；
 *  - 平局取先遇到的事件（历史 tie-break）；
 *  - 只认音符事件（休止符不参与）；
 *  - 未知声部 / 越界小节的 missed 口径（missOnUnknownPart 可切换）；
 *  - `onHit` 返回 false 时计入 missed。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { locateNearestNoteEvent, visitNoteMarks } from '../app/composables/import/scoreMarkVisitor.ts';

const TPQ = 384;

/** 造一个音高事件。 */
function note(offset, midi = 60, extra = {}) {
  return { kind: 'note', offset, duration: 192, pitches: [{ midi, spelling: { letter: 0, alter: 0 } }], ...extra };
}

/** 造一个小节（events 是「声部 -> 事件」）。 */
function measure(events, extra = {}) {
  return { index: 0, startTick: 0, lengthTicks: 1536, events, clef: 'treble', keySignature: 0, ...extra };
}

/** 造一份两小节的乐谱。 */
function makeScore(upMeasures, downMeasures = []) {
  return {
    ticksPerQuarter: TPQ,
    timeSignature: { num: 4, den: 4 },
    keySignature: 0,
    tempoMap: [],
    parts: [
      { id: 'up', clef: 'treble', measures: upMeasures },
      { id: 'down', clef: 'bass', measures: downMeasures }
    ]
  };
}

const mark = (offset, part = 'up', measureIndex = 1) => ({ part, measure: measureIndex, offset });

describe('ScoreMarkVisitor：定位', () => {
  it('容差内取最近的事件，容差外不命中', () => {
    const score = makeScore([measure([[note(0), note(96)]])]);
    // 0.1 拍 = 38.4 -> 38 tick；到 0 是 38，到 96 是 58 → 取 0
    assert.equal(locateNearestNoteEvent(score, mark(0.1), 64)?.event.offset, 0);
    // 0.2 拍 = 76.8 -> 77 tick；到 0 是 77（超 64），到 96 是 19 → 取 96
    assert.equal(locateNearestNoteEvent(score, mark(0.2), 64)?.event.offset, 96);
    // 0.2 拍、容差 8：两个都够不到
    assert.equal(locateNearestNoteEvent(score, mark(0.2), 8), undefined);
  });

  it('容差边界含等号（distance === tolerance 仍命中）', () => {
    const score = makeScore([measure([[note(64)]])]);
    assert.equal(locateNearestNoteEvent(score, mark(0), 64)?.event.offset, 64);
    assert.equal(locateNearestNoteEvent(score, mark(0), 63), undefined);
  });

  it('平局取先遇到的事件（声部顺序优先）', () => {
    const first = note(48);
    const second = note(48);
    const score = makeScore([measure([[first], [second]])]);
    assert.equal(locateNearestNoteEvent(score, mark(48 / TPQ), 48)?.event, first);
  });

  it('只认音符事件，休止符不参与匹配', () => {
    const score = makeScore([measure([[{ kind: 'rest', offset: 96, duration: 96, pitches: [] }], [note(0)]])]);
    // 记号正对休止符，仍应匹配到 96 tick 之外的音符（98 > 容差则落空）
    assert.equal(locateNearestNoteEvent(score, mark(96 / TPQ), 32), undefined);
    assert.equal(locateNearestNoteEvent(score, mark(96 / TPQ), 100)?.event.offset, 0);
  });

  it('accept 过滤可拒绝最近事件、落到更远的可接受事件', () => {
    const score = makeScore([measure([[note(0, 60), note(96, 72)]])]);
    // 最近的 0 被 accept 拒绝，应落到 96
    const hit = locateNearestNoteEvent(score, mark(0.1), 192, event => event.pitches[0].midi === 72);
    assert.equal(hit?.event.offset, 96);
  });

  it('未知声部 / 越界小节返回 undefined', () => {
    const score = makeScore([measure([[note(0)]])]);
    assert.equal(locateNearestNoteEvent(score, { part: 'up', measure: 9, offset: 0 }, 64), undefined);
    assert.equal(locateNearestNoteEvent(score, { part: 'up', measure: 0, offset: 0 }, 64), undefined);
    assert.equal(locateNearestNoteEvent(score, { part: 'nope', measure: 1, offset: 0 }, 64), undefined);
  });
});

describe('ScoreMarkVisitor：计数口径', () => {
  it('命中与未命中分别计数', () => {
    const score = makeScore([measure([[note(0), note(1536)]])]);
    const result = visitNoteMarks(score, [mark(0), mark(1), mark(2), mark(4)], { tolerance: 64, onHit: () => true });
    // offset 0 -> 0 tick 命中；1 -> 384 未命中；2 -> 768 未命中；4 -> 1536 命中
    assert.deepEqual(result, { applied: 2, missed: 2 });
  });

  it('onHit 返回 false 计入 missed（演奏法种类全不识别的情形）', () => {
    const score = makeScore([measure([[note(0)]])]);
    const result = visitNoteMarks(score, [mark(0)], { tolerance: 64, onHit: () => false });
    assert.deepEqual(result, { applied: 0, missed: 1 });
  });

  it('未知声部：默认计 missed，missOnUnknownPart=false 时静默跳过', () => {
    const score = makeScore([measure([[note(0)]])]);
    const marks = [{ part: 'nope', measure: 1, offset: 0 }];
    assert.deepEqual(visitNoteMarks(score, marks, { tolerance: 64, onHit: () => true }), {
      applied: 0,
      missed: 1
    });
    assert.deepEqual(visitNoteMarks(score, marks, { tolerance: 64, missOnUnknownPart: false, onHit: () => true }), {
      applied: 0,
      missed: 0
    });
  });

  it('已命中的记号按原顺序回传给 onHit', () => {
    const score = makeScore([measure([[note(0), note(192)]])]);
    const seen = [];
    visitNoteMarks(score, [mark(0.5), mark(0)], {
      tolerance: 64,
      onHit: (m, hit) => {
        seen.push([m.offset, hit.event.offset]);
        return true;
      }
    });
    assert.deepEqual(seen, [
      [0.5, 192],
      [0, 0]
    ]);
  });
});
