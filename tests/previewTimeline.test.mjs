/**
 * 编辑器预览时间轴（P1：从 usePianoPlayer 的 setTimeout 链抽成纯计算）。
 *
 * 这里守住三件事，保证「改用 Tone.Synth 之后行为不变」：
 *  1) 时值/速度换算与旧引擎一致（120 BPM 下全音符 2 秒）；
 *  2) 延音线只击弦一次、时值相加；
 *  3) 反复记号先经 buildPlaybackOrder 展开，再排时间轴。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPreviewTimeline, DEFAULT_PREVIEW_BPM } from '../app/composables/audio/previewTimeline.ts';
import { createSampleMelody } from '../app/composables/score.ts';

const notes = createSampleMelody();

describe('示例旋律的时间轴', () => {
  it('120 BPM 下 9.5 拍 = 4.75 秒，8 个音各击弦一次', () => {
    const { events, totalSec } = buildPreviewTimeline(notes);
    assert.equal(DEFAULT_PREVIEW_BPM, 120);
    assert.equal(events.length, notes.length);
    assert.ok(Math.abs(totalSec - 4.75) < 1e-9, `总时长 ${totalSec}`);
    // 第一个音是全音符：2 秒，留 8% 间隙
    assert.ok(Math.abs(events[0].durationSec - 2 * 0.92) < 1e-9);
    assert.equal(events[0].noteId, notes[0].id);
    // 时间严格递增
    for (let index = 1; index < events.length; index += 1) {
      assert.ok(events[index].time > events[index - 1].time);
    }
  });

  it('速度翻倍时总时长减半', () => {
    const slow = buildPreviewTimeline(notes, 60);
    const fast = buildPreviewTimeline(notes, 240);
    assert.ok(Math.abs(slow.totalSec - 9.5) < 1e-9);
    assert.ok(Math.abs(fast.totalSec - 2.375) < 1e-9);
  });
});

describe('延音线', () => {
  it('tieToNext + 相邻同音高：合并成一个音，时值相加', () => {
    const tied = [
      { id: 'a', midi: 60, duration: 'quarter', tieToNext: true },
      { id: 'b', midi: 60, duration: 'quarter' },
    ];
    const { events, totalSec } = buildPreviewTimeline(tied, 120);
    assert.equal(events.length, 1, '延音线只该击弦一次');
    assert.equal(events[0].noteId, 'a');
    // 两个四分音符 = 1 秒，连音不留间隙
    assert.ok(Math.abs(events[0].durationSec - 1) < 1e-9);
    assert.ok(Math.abs(totalSec - 1) < 1e-9);
  });

  it('音高不同的 tieToNext 不合并', () => {
    const tied = [
      { id: 'a', midi: 60, duration: 'quarter', tieToNext: true },
      { id: 'b', midi: 62, duration: 'quarter' },
    ];
    const { events } = buildPreviewTimeline(tied, 120);
    assert.equal(events.length, 2);
  });
});

describe('反复记号', () => {
  it('‖: … :‖ 把区间演奏两遍（事件数翻倍）', () => {
    const plain = buildPreviewTimeline(notes, 120);
    const repeated = buildPreviewTimeline(notes, 120, [
      { id: 'm1', index: 0, type: 'repeatStart' },
      { id: 'm2', index: notes.length, type: 'repeatEnd' },
    ]);
    assert.equal(repeated.events.length, plain.events.length * 2);
    assert.ok(Math.abs(repeated.totalSec - plain.totalSec * 2) < 1e-9);
    // 第二遍从同样的旋律重新开始
    assert.equal(repeated.events[plain.events.length].midi, plain.events[0].midi);
  });
});
