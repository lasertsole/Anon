/**
 * 吉他六线谱（TAB）布局与模型的守门用例。
 *
 * 断言的是「算得对不对」，不是「画得好不好看」：
 *  - 6 条弦线、1 弦在上 6 弦在下、线间距 = lineGap；
 *  - 品位数字画在自己那根弦线上（基线偏移 = 0.38 个 lineGap）；
 *  - 同一事件的多个品位数字共用同一个 x（和弦纵向对齐）；
 *  - 相邻数字的墨迹之间至少留 minFretGap（两位品位不会糊在一起）；
 *  - 分页切片后每页首条弦线落在同一基线（与钢琴谱的翻页约定一致）；
 *  - TAB 排版 / 模型完全不触碰钢琴谱的 DEFAULT_LAYOUT 与 Score 结构。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  DEFAULT_TAB_LAYOUT,
  fretBoxWidth,
  layoutTabScore,
  layoutTabStaff,
  stringLineY
} from '../app/composables/render/tabLayout.ts';
import { DEFAULT_LAYOUT, layoutScore } from '../app/composables/render/scoreLayout.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import {
  MAX_FRET,
  STANDARD_TUNING,
  addTabFret,
  countFrets,
  createDemoTabScore,
  createEmptyTabScore,
  fretToMidi,
  maxChordFrets,
  removeTabNote,
  tabMeasureStartTicks,
  validateTabScore
} from '../app/composables/tab/tabModel.ts';

/** 一份两小节的最小六线谱（4/4，384 tick/四分音符）。 */
function tinyTab(notesPerMeasure = 4) {
  const ticksPerQuarter = 384;
  const notes = Array.from({ length: notesPerMeasure }, (_, index) => ({
    id: `n${index}`,
    kind: 'note',
    offset: index * 96,
    onset: index * 96,
    duration: { num: 1, den: 4 },
    frets: [{ string: 2, fret: 1 }],
    voice: 0
  }));
  return {
    title: 'tiny',
    staves: [
      {
        tuning: STANDARD_TUNING,
        measures: [
          { index: 0, events: [notes], timeSignature: { num: 4, den: 4 }, lengthTicks: 1536 },
          { index: 1, events: [[]], timeSignature: { num: 4, den: 4 }, lengthTicks: 1536 }
        ]
      }
    ],
    tempoMap: [{ tick: 0, usPerQuarter: 600000 }],
    ticksPerQuarter,
    totalTicks: 3072,
    pickupTicks: 0
  };
}

describe('六线谱几何：6 条弦线', () => {
  it('每个系统正好 6 条弦线，1 弦在最上、6 弦在最下，间距 = lineGap', () => {
    const layout = layoutTabScore(createDemoTabScore());
    assert.ok(layout.systems.length > 0);
    for (const system of layout.systems) {
      assert.equal(system.stringLines.length, 6);
      assert.deepEqual(
        system.stringLines,
        [0, 1, 2, 3, 4, 5].map(index => system.y + index * DEFAULT_TAB_LAYOUT.lineGap)
      );
      for (let i = 1; i < system.stringLines.length; i += 1) {
        assert.equal(system.stringLines[i] - system.stringLines[i - 1], DEFAULT_TAB_LAYOUT.lineGap);
      }
    }
  });

  it('stringLineY：1 弦 = top，6 弦 = top + 5 * lineGap', () => {
    assert.equal(stringLineY(100, 10, 1), 100);
    assert.equal(stringLineY(100, 10, 6), 150);
  });

  it('系统高度 = 5 个弦间距 + 行间距（与钢琴谱 120 的视觉节奏一致）', () => {
    const layout = layoutTabScore(createDemoTabScore());
    assert.equal(layout.systemHeight, DEFAULT_TAB_LAYOUT.lineGap * 5 + DEFAULT_TAB_LAYOUT.systemGap);
    assert.equal(layout.systemHeight, 120);
  });
});

describe('品位数字（fret number）', () => {
  it('数字画在自己那根弦线上：弦线 y + 0.38 个 lineGap 的显式基线', () => {
    const layout = layoutTabScore(createDemoTabScore());
    const system = layout.systems[0];
    const event = system.measures[0].events[0];
    const placement = event.frets[0];
    assert.equal(placement.string, 2);
    assert.equal(placement.y, stringLineY(system.y, DEFAULT_TAB_LAYOUT.lineGap, placement.string));
    assert.equal(placement.baselineY, placement.y + DEFAULT_TAB_LAYOUT.lineGap * 0.38);
    // 数字框以弦线为中心，并给足白底遮住穿过的弦线
    assert.equal(placement.box.height, DEFAULT_TAB_LAYOUT.lineGap);
    assert.ok(placement.box.width > DEFAULT_TAB_LAYOUT.lineGap * 0.5);
    assert.equal(placement.box.y, placement.y - placement.box.height / 2);
  });

  it('空弦 0 也照常画数字，且一位 / 两位品位的框宽不同', () => {
    const layout = layoutTabScore(createDemoTabScore());
    const texts = layout.systems.flatMap(system =>
      system.measures.flatMap(measure => measure.events.flatMap(event => event.frets.map(f => f.text)))
    );
    assert.ok(texts.includes('0'), '示例谱里应包含空弦 0');
    assert.ok(fretBoxWidth(9) < fretBoxWidth(12), '两位品位的框必须比一位宽');
  });

  it('同 x 和弦：5 根弦的品位数字共用同一个 x', () => {
    const layout = layoutTabScore(createDemoTabScore());
    const chord = layout.systems[1].measures[3].events.at(-1);
    assert.ok(chord);
    assert.equal(chord.frets.length, 5);
    const xs = new Set(chord.frets.map(fret => fret.x));
    assert.equal(xs.size, 1, `和弦各弦的 x 不一致：${[...xs].join(', ')}`);
    // 5 根弦落在 5 条不同的弦线上
    const ys = new Set(chord.frets.map(fret => fret.y));
    assert.equal(ys.size, 5);
  });

  it('相邻数字避让：两个几乎同位置的两位品位数字之间至少留 minFretGap 的墨迹间隙', () => {
    const ticksPerQuarter = 384;
    const score = {
      title: 'avoid',
      staves: [
        {
          tuning: STANDARD_TUNING,
          measures: [
            {
              index: 0,
              timeSignature: { num: 4, den: 4 },
              lengthTicks: 1536,
              events: [
                [
                  {
                    id: 'a',
                    kind: 'note',
                    offset: 0,
                    onset: 0,
                    duration: { num: 1, den: 1 },
                    frets: [{ string: 1, fret: 12 }],
                    voice: 0
                  },
                  {
                    id: 'b',
                    kind: 'note',
                    offset: 1,
                    onset: 1,
                    duration: { num: 1, den: 1 },
                    frets: [{ string: 2, fret: 15 }],
                    voice: 0
                  }
                ]
              ]
            }
          ]
        }
      ],
      tempoMap: [{ tick: 0, usPerQuarter: 600000 }],
      ticksPerQuarter,
      totalTicks: 1536,
      pickupTicks: 0
    };
    const layout = layoutTabScore(score);
    const events = layout.systems[0].measures[0].events;
    assert.equal(events.length, 2);
    const [first, second] = events;
    assert.ok(second.x > first.x, '避让后第二个事件的 x 必须更大');
    const inkGap = second.x - second.width / 2 - (first.x + first.width / 2);
    assert.ok(
      inkGap >= DEFAULT_TAB_LAYOUT.minFretGap - 1e-9,
      `两位品位数字的墨迹间隙 ${inkGap} 小于 minFretGap ${DEFAULT_TAB_LAYOUT.minFretGap}`
    );
  });

  it('节奏位置仍然决定 x：越靠后的事件 x 越大（避让不改变顺序）', () => {
    const layout = layoutTabScore(tinyTab(8));
    const events = layout.systems[0].measures[0].events;
    assert.equal(events.length, 8);
    for (let i = 1; i < events.length; i += 1) {
      assert.ok(events[i].x > events[i - 1].x, `第 ${i} 个事件没有排在上一个之后`);
    }
  });
});

describe('分页切片与钢琴谱互不干扰', () => {
  it('任意页首条弦线落在同一基线（topOffset = 11 个 lineGap）', () => {
    const layout = layoutTabScore(createDemoTabScore());
    const perPage = 1;
    const topOffset = DEFAULT_TAB_LAYOUT.lineGap * 11;
    for (let from = 0; from < layout.systems.length; from += perPage) {
      const page = layout.systems.slice(from, from + perPage);
      if (!page.length) continue;
      const shift = topOffset - page[0].y;
      assert.equal(page[0].stringLines[0] + shift, topOffset, `第 ${from + 1} 页首弦线位移不一致`);
    }
  });

  it('TAB 排版不修改钢琴谱的 DEFAULT_LAYOUT（两套参数各自独立）', () => {
    const snapshot = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
    layoutTabScore(createDemoTabScore());
    assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_LAYOUT)), snapshot);
    // 关键钢琴参数不能被 TAB 顺手改掉
    assert.equal(DEFAULT_LAYOUT.lineGap, 9);
    assert.equal(DEFAULT_LAYOUT.staffGap, 63);
    assert.equal(DEFAULT_LAYOUT.headerPadding, 80);
    assert.equal(DEFAULT_LAYOUT.measuresPerSystem, 4);
  });

  it('同一份 MIDI 的钢琴排版结果与 TAB 排版共存时完全不变', () => {
    const midi = new Uint8Array(
      readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url))
    );
    const { score } = importMidi(midi);
    const before = layoutScore(score, DEFAULT_LAYOUT);
    layoutTabScore(createDemoTabScore());
    const after = layoutScore(score, DEFAULT_LAYOUT);
    assert.equal(before.systemHeight, after.systemHeight);
    assert.equal(before.systems.up.length, after.systems.up.length);
    assert.equal(after.systems.up.length, 53);
    assert.deepEqual(after.systems.up[0].staffLines, before.systems.up[0].staffLines);
  });

  it('TAB 模型没有钢琴的 Pitch / Clef 字段，结构互不侵入', () => {
    const demo = createDemoTabScore();
    const firstNote = demo.staves[0].measures[0].events[0][0];
    assert.ok(!('pitches' in firstNote), 'TabNote 不应带 pitches');
    assert.ok(!('clef' in demo.staves[0]), 'TabStaff 不应带谱号');
    assert.deepEqual(validateTabScore(demo), { ok: true, errors: [] });
  });
});

describe('TAB 数据模型', () => {
  it('标准调弦 + 品位 -> MIDI 音高', () => {
    const staff = { tuning: STANDARD_TUNING, measures: [] };
    assert.equal(fretToMidi(staff, { string: 1, fret: 0 }), 64); // 高音 e
    assert.equal(fretToMidi(staff, { string: 6, fret: 0 }), 40); // 低音 E
    assert.equal(fretToMidi(staff, { string: 2, fret: 1 }), 60); // B 弦 1 品 = 中央 C
    assert.equal(fretToMidi({ tuning: STANDARD_TUNING, capo: 2, measures: [] }, { string: 1, fret: 0 }), 66);
  });

  it('示例谱：8 小节、33 个品位数字、最大和弦 5 音、小节起点连续', () => {
    const demo = createDemoTabScore();
    assert.equal(demo.staves[0].measures.length, 8);
    assert.equal(countFrets(demo), 33);
    assert.equal(maxChordFrets(demo), 5);
    assert.deepEqual(tabMeasureStartTicks(demo), [0, 1536, 3072, 4608, 6144, 7680, 9216, 10752]);
    assert.equal(demo.totalTicks, 12288);
  });

  it('录入：同一拍位再录一根弦 -> 合并成和弦；同弦重复录 -> 覆盖品位', () => {
    let score = createEmptyTabScore();
    score = addTabFret(score, { measureIndex: 0, string: 2, fret: 1, offset: 0 });
    score = addTabFret(score, { measureIndex: 0, string: 3, fret: 0, offset: 0 });
    let notes = score.staves[0].measures[0].events[0];
    assert.equal(notes.length, 1, '同拍位应合并成一个事件');
    assert.equal(notes[0].frets.length, 2);

    score = addTabFret(score, { measureIndex: 0, string: 2, fret: 3, offset: 0 });
    notes = score.staves[0].measures[0].events[0];
    assert.equal(notes.length, 1);
    assert.deepEqual(
      notes[0].frets.map(fret => [fret.string, fret.fret]).sort((a, b) => a[0] - b[0]),
      [
        [2, 3],
        [3, 0]
      ]
    );

    // 不同拍位 -> 新事件，且按 offset 升序
    score = addTabFret(score, { measureIndex: 0, string: 2, fret: 1, offset: 384 });
    notes = score.staves[0].measures[0].events[0];
    assert.equal(notes.length, 2);
    assert.deepEqual(
      notes.map(note => note.offset),
      [0, 384]
    );
    assert.deepEqual(validateTabScore(score), { ok: true, errors: [] });
  });

  it('录入越界品位不落盘；删除事件按 id 生效', () => {
    const empty = createEmptyTabScore();
    assert.deepEqual(addTabFret(empty, { measureIndex: 0, string: 1, fret: MAX_FRET + 1, offset: 0 }), empty);

    let score = addTabFret(empty, { measureIndex: 0, string: 2, fret: 1, offset: 0 });
    const id = score.staves[0].measures[0].events[0][0].id;
    score = removeTabNote(score, 0, id);
    assert.equal(score.staves[0].measures[0].events[0].length, 0);
  });

  it('校验能抓出越界弦号 / 重复按弦', () => {
    const bad = tinyTab(1);
    bad.staves[0].measures[0].events[0][0].frets = [
      { string: 1, fret: 1 },
      { string: 1, fret: 5 }
    ];
    const result = validateTabScore(bad);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some(error => error.includes('twice')));
  });

  it('layoutTabStaff 直接吃 TabStaff（不要求整份 TabScore）', () => {
    const staff = createDemoTabScore().staves[0];
    const layout = layoutTabStaff(staff);
    assert.equal(layout.systems.length, 2);
    assert.equal(layout.systems[0].measures.length, 4);
  });
});
