/**
 * 鼓谱模型与预览适配器的守门测试。
 *
 * 鼓是非音高乐器，但播放仍走编辑器同一条 `PreviewEvent` 时间轴：
 *  - `midi` 字段在这里是通用 MIDI 打击 key（kick=36 / snare=38 / hihat=42），不是音高；
 *  - `onset`（tick）按 `bpm + ticksPerQuarter` 换算成秒；
 *  - 同一时刻的不同鼓件各产一个事件，由 Tone.Part 并发触发。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DRUM_MIDI,
  createEmptyDrumScore,
  drumHitCount,
  toggleDrumHit,
  validateDrumScore
} from '../app/composables/drum/drumModel.ts';
import {
  buildDrumPreviewEvents,
  drumPreviewDuration,
  drumTickToSeconds
} from '../app/composables/drum/drumPlayback.ts';

const TPQ = 384;
const BAR = 4 * TPQ;

function scoreWithThreeHits() {
  return {
    title: 'test',
    bpm: 120,
    ticksPerQuarter: TPQ,
    totalTicks: BAR,
    measures: [
      {
        index: 0,
        timeSignature: { num: 4, den: 4 },
        lengthTicks: BAR,
        notes: [
          { id: 'd0', drum: 'kick', onset: 0, duration: 96, velocity: 110 },
          { id: 'd1', drum: 'snare', onset: TPQ, duration: 96, velocity: 100 },
          { id: 'd2', drum: 'hihat', onset: TPQ, duration: 96, velocity: 72 }
        ]
      }
    ]
  };
}

describe('鼓谱模型', () => {
  it('空谱有 8 小节 4/4，且能通过结构校验', () => {
    const score = createEmptyDrumScore();
    assert.equal(score.measures.length, 8);
    assert.equal(drumHitCount(score), 0);
    assert.deepEqual(validateDrumScore(score), { ok: true, errors: [] });
  });

  it('同一小节同一鼓件同一位置不能重复', () => {
    const score = scoreWithThreeHits();
    score.measures[0].notes.push({
      id: 'd3',
      drum: 'snare',
      onset: TPQ,
      duration: 96,
      velocity: 100
    });
    const result = validateDrumScore(score);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some(message => message.includes('duplicate hit')));
  });

  it('toggleDrumHit 放一次再点一次撤掉，返回新对象不改入参', () => {
    const empty = createEmptyDrumScore();
    const input = { measureIndex: 0, drum: 'kick', offset: 0 };
    const added = toggleDrumHit(empty, input);
    assert.equal(drumHitCount(added), 1);
    assert.equal(drumHitCount(empty), 0, '入参被原地改写了');
    const removed = toggleDrumHit(added, input);
    assert.equal(drumHitCount(removed), 0);
  });
});

describe('鼓谱 -> 预览事件', () => {
  it('tick 按 BPM 换算：120 BPM 下一拍 = 0.5 秒', () => {
    const score = scoreWithThreeHits();
    assert.equal(drumTickToSeconds(score, 0), 0);
    assert.equal(drumTickToSeconds(score, TPQ), 0.5);
    assert.equal(drumTickToSeconds(score, 4 * TPQ), 2);
  });

  it('每件鼓各有自己的触发 key，同时刻事件按 key 稳定排序', () => {
    const events = buildDrumPreviewEvents(scoreWithThreeHits());
    assert.equal(events.length, 3);
    assert.deepEqual(
      events.map(event => event.midi),
      [DRUM_MIDI.kick, DRUM_MIDI.snare, DRUM_MIDI.hihat]
    );
    assert.deepEqual(
      events.map(event => event.time),
      [0, 0.5, 0.5]
    );
    assert.deepEqual(
      events.map(event => event.noteId),
      ['d0', 'd1', 'd2']
    );
  });

  it('整段时长按最后一个事件的衰减尾端算，空谱为 0', () => {
    const events = buildDrumPreviewEvents(scoreWithThreeHits());
    assert.ok(drumPreviewDuration(events) > 0.5);
    assert.equal(drumPreviewDuration([]), 0);
  });
});
