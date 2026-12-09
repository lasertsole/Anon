/**
 * 六线谱 -> 预览事件适配器（`tabPlayback.ts`）的守门测试。
 *
 * 编辑器吉他视图显示的是 `TabScore`，播放却走和钢琴同一条 `useTonePreview`。
 * 这里钉住适配器的三件事：
 *  1) 音高 = 定弦 + 品位 + 变调夹（`fretToMidi`，不是另算一套）；
 *  2) 时机 = `TabNote.onset` 按 `tempoMap` 换算成秒（120 BPM 下 384 tick = 0.5 秒）；
 *  3) 时值 / 收尾间隙与 `buildPreviewTimeline` 的普通音一致，两套谱听感同规格。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPreviewTimeline } from '../app/composables/audio/previewTimeline.ts';
import { frac } from '../app/composables/scoreModel.ts';
import { STANDARD_TUNING, fretToMidi } from '../app/composables/tab/tabModel.ts';
import { tabTickToSeconds, tabToPreviewEvents } from '../app/composables/tab/tabPlayback.ts';

/** 每四分音符 tick 数（与 tabModel 一致）。 */
const TPQ = 384;
/** 120 BPM = 每四分音符 0.5 秒。 */
const US_PER_QUARTER_120 = 500_000;

/** 造一份最小可用的 TabScore：一个小节 4/4。 */
function makeScore({ capo, tempoMap = [{ tick: 0, usPerQuarter: US_PER_QUARTER_120 }] } = {}) {
  return {
    title: 'test',
    staves: [
      {
        tuning: [...STANDARD_TUNING],
        ...(capo === undefined ? {} : { capo }),
        measures: [
          {
            index: 0,
            timeSignature: { num: 4, den: 4 },
            lengthTicks: 4 * TPQ,
            events: [
              [
                // 1 弦空弦（E4 = 64）：1 拍
                {
                  id: 't0',
                  kind: 'note',
                  offset: 0,
                  onset: 0,
                  duration: frac(1),
                  frets: [{ string: 1, fret: 0 }],
                  voice: 0
                },
                // 和弦：6 弦 3 品（G2 = 43）+ 5 弦 2 品（B2 = 47），与上一个音相邻 1 拍
                {
                  id: 't1',
                  kind: 'note',
                  offset: TPQ,
                  onset: TPQ,
                  duration: frac(1),
                  frets: [
                    { string: 6, fret: 3 },
                    { string: 5, fret: 2 }
                  ],
                  voice: 0
                },
                // 休止：不发声
                { id: 't2', kind: 'rest', offset: 2 * TPQ, onset: 2 * TPQ, duration: frac(1), frets: [], voice: 0 },
                // 1 弦 12 品（E5 = 76）：2 拍
                {
                  id: 't3',
                  kind: 'note',
                  offset: 3 * TPQ,
                  onset: 3 * TPQ,
                  duration: frac(2),
                  frets: [{ string: 1, fret: 12 }],
                  voice: 0
                }
              ]
            ]
          }
        ]
      }
    ],
    tempoMap,
    ticksPerQuarter: TPQ,
    totalTicks: 4 * TPQ,
    pickupTicks: 0
  };
}

describe('tabToPreviewEvents：音高 / 时机 / 时值', () => {
  it('单个音的 MIDI 来自 fretToMidi，时间来自 onset', () => {
    const score = makeScore();
    const events = tabToPreviewEvents(score);
    const first = events[0];

    assert.equal(first.time, 0);
    assert.equal(first.midi, fretToMidi(score.staves[0], { string: 1, fret: 0 }));
    assert.equal(first.midi, 64, '1 弦空弦应为 E4');
    assert.equal(first.noteId, 't0');
    // 1 拍 = 0.5 秒，留 8% 间隙（与 buildPreviewTimeline 一致）
    assert.ok(Math.abs(first.durationSec - 0.5 * 0.92) < 1e-9, `时值 ${first.durationSec}`);
  });

  it('和弦的每根弦各算一个事件，同 onset 同时间', () => {
    const events = tabToPreviewEvents(makeScore());
    const chord = events.filter(event => event.noteId === 't1');

    assert.equal(chord.length, 2);
    assert.deepEqual(
      chord.map(event => event.midi),
      [43, 47],
      '6 弦 3 品 + 5 弦 2 品'
    );
    for (const event of chord) assert.ok(Math.abs(event.time - 0.5) < 1e-9, `时间 ${event.time}`);
  });

  it('休止符不发声，事件按时间升序', () => {
    const events = tabToPreviewEvents(makeScore());
    assert.equal(
      events.some(event => event.noteId === 't2'),
      false,
      '休止符不应出现在预览事件里'
    );
    for (let index = 1; index < events.length; index += 1) {
      assert.ok(events[index].time >= events[index - 1].time);
    }
  });

  it('变调夹整体升高音高', () => {
    const plain = tabToPreviewEvents(makeScore());
    const capoed = tabToPreviewEvents(makeScore({ capo: 2 }));
    assert.equal(capoed[0].midi, plain[0].midi + 2);
  });
});

describe('tabToPreviewEvents：tempoMap -> 秒', () => {
  it('onset 按 60 BPM 换算：384 tick = 1 秒', () => {
    const score = makeScore({ tempoMap: [{ tick: 0, usPerQuarter: 1_000_000 }] });
    const events = tabToPreviewEvents(score);
    const chord = events.find(event => event.noteId === 't1');
    assert.ok(Math.abs(chord.time - 1) < 1e-9, `时间 ${chord.time}`);
    assert.ok(Math.abs(events[0].durationSec - 1 * 0.92) < 1e-9, `时值 ${events[0].durationSec}`);
  });

  it('中途变速：前一区间用旧速度累加，之后的音按新速度', () => {
    const score = makeScore({
      tempoMap: [
        { tick: 0, usPerQuarter: US_PER_QUARTER_120 },
        { tick: 2 * TPQ, usPerQuarter: 1_000_000 }
      ]
    });
    // 0..768 tick 用 120 BPM（1.0 秒），768..1152 用 60 BPM（1.0 秒）
    assert.ok(Math.abs(tabTickToSeconds(score.tempoMap, TPQ, 3 * TPQ) - 2) < 1e-9);
    const last = tabToPreviewEvents(score).find(event => event.noteId === 't3');
    assert.ok(Math.abs(last.time - 2) < 1e-9, `时间 ${last.time}`);
    // 2 拍 * 1 秒/拍 * 0.92
    assert.ok(Math.abs(last.durationSec - 1.84) < 1e-9, `时值 ${last.durationSec}`);
  });

  it('缺 speed 表时 fallbackBpm 兜底，不出现 NaN', () => {
    const score = makeScore({ tempoMap: [] });
    const events = tabToPreviewEvents(score, 120);
    assert.equal(
      events.every(event => Number.isFinite(event.time)),
      true
    );
    assert.ok(Math.abs(events[0].durationSec - 0.46) < 1e-9);
  });
});

describe('与钢琴预览时间轴同规格', () => {
  it('120 BPM 下同样的四分音符序列，时间 / 时值与 buildPreviewTimeline 一致', () => {
    const score = makeScore();
    // 只取没有休止、没有和弦的 4 个四分音符做对照
    const tabScore = {
      ...score,
      staves: [
        {
          ...score.staves[0],
          measures: [
            {
              ...score.staves[0].measures[0],
              events: [
                Array.from({ length: 4 }, (_, index) => ({
                  id: `t${index}`,
                  kind: 'note',
                  offset: index * TPQ,
                  onset: index * TPQ,
                  duration: frac(1),
                  frets: [{ string: 1, fret: 0 }],
                  voice: 0
                }))
              ]
            }
          ]
        }
      ]
    };
    const notes = Array.from({ length: 4 }, (_, index) => ({
      id: `n${index}`,
      midi: 64,
      duration: 'quarter'
    }));

    const tabEvents = tabToPreviewEvents(tabScore);
    const piano = buildPreviewTimeline(notes, 120).events;

    assert.equal(tabEvents.length, piano.length);
    for (let index = 0; index < piano.length; index += 1) {
      assert.ok(Math.abs(tabEvents[index].time - piano[index].time) < 1e-9);
      assert.ok(Math.abs(tabEvents[index].durationSec - piano[index].durationSec) < 1e-9);
    }
  });
});
