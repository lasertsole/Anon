/**
 * 编辑器记谱文档（editorDocument.ts）的守门用例。
 *
 * 对着 `TODO/release-blockers.md` 第 12 项的记号清单逐项验：和弦、休止、附点、
 * 三连音、倚音、slur、演奏法、力度、谱号变更、多声部、拍号 / 调号，以及
 * 「文档 -> Score -> 排版」这条渲染链真的能跑通。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addChordTone,
  addClefChange,
  addDynamic,
  createEditorDocument,
  createNoteEvent,
  createRestEvent,
  documentFromNotes,
  documentToNotes,
  documentToPreviewTimeline,
  documentToScore,
  durationFraction,
  durationSpecOf,
  insertEvent,
  isSimpleDocument,
  measureTicks,
  parseEditorDocument,
  removeEvent,
  setEventAccidental,
  setEventBeamGroup,
  setEventDuration,
  setEventGrace,
  setEventVoice,
  setKeySignature,
  setSlur,
  setTimeSignature,
  toggleArticulation,
  TRIPLET
} from '../app/composables/editor/editorDocument.ts';
import { layoutScore, layoutPart, DEFAULT_LAYOUT } from '../app/composables/render/scoreLayout.ts';
import { createSampleMelody } from '../app/composables/score.ts';

/** 文档里的全部事件（各声部拍平）。 */
function eventsOf(score) {
  return score.parts.flatMap(part => part.measures.flatMap(measure => measure.events.flat()));
}

describe('时值：附点与连音用精确分数表达', () => {
  it('附点四分 = 3/2，双附点二分 = 7/2', () => {
    assert.deepEqual(durationFraction({ base: 'quarter', dots: 1 }), { num: 3, den: 2 });
    assert.deepEqual(durationFraction({ base: 'half', dots: 2 }), { num: 7, den: 2 });
  });

  it('三连音八分 = 1/3，五连音十六分 = 1/5', () => {
    assert.deepEqual(durationFraction({ base: 'eighth', tuplet: TRIPLET }), { num: 1, den: 3 });
    assert.deepEqual(durationFraction({ base: 'sixteenth', tuplet: { num: 4, den: 5 } }), { num: 1, den: 5 });
  });

  it('分数能回显成同一个时值组合', () => {
    const spec = durationSpecOf({ num: 3, den: 2 });
    assert.equal(spec.base, 'quarter');
    assert.equal(spec.dots, 1);
    const triplet = durationSpecOf({ num: 1, den: 3 });
    assert.equal(triplet.base, 'eighth');
    assert.deepEqual(triplet.tuplet, TRIPLET);
  });
});

describe('和弦：同一 onset 叠加多音', () => {
  it('三个音写进同一个事件，排版后仍是一个事件三个音高', () => {
    let doc = createEditorDocument();
    const chord = createNoteEvent({ midis: [60, 64, 67], duration: { base: 'quarter' } });
    doc = insertEvent(doc, chord);
    const score = documentToScore(doc);
    const notes = eventsOf(score).filter(event => event.kind === 'note');
    assert.equal(notes.length, 1);
    assert.deepEqual(
      notes[0].pitches.map(pitch => pitch.midi),
      [60, 64, 67]
    );
  });

  it('addChordTone 叠音幂等，文档视图只暴露根音', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = addChordTone(doc, note.id, 67);
    doc = addChordTone(doc, note.id, 67);
    assert.equal(doc.events[0].pitches.length, 2);
    assert.equal(documentToNotes(doc)[0].midi, 60);
  });
});

describe('休止符', () => {
  it('休止事件不发声，但占小节位置', () => {
    let doc = createEditorDocument();
    doc = insertEvent(doc, createRestEvent({ duration: { base: 'quarter' } }));
    doc = insertEvent(doc, createNoteEvent({ midis: [72], duration: { base: 'quarter' } }));
    const score = documentToScore(doc);
    const measures = score.parts[0].measures;
    assert.equal(measures.length, 1);
    const up = measures[0].events.flat();
    assert.equal(up[0].kind, 'rest');
    const note = up.find(event => event.kind === 'note');
    assert.equal(note.offset, 480);
    assert.equal(documentToNotes(doc).length, 1, '休止不进入旧视图');
  });
});

describe('附点 / 三连音进入 Score', () => {
  it('附点四分事件时值 3/2 且只占一个小节', () => {
    let doc = createEditorDocument();
    doc = insertEvent(doc, createNoteEvent({ midis: [60], duration: { base: 'quarter', dots: 1 } }));
    const score = documentToScore(doc);
    const note = eventsOf(score).find(event => event.kind === 'note');
    assert.deepEqual(note.duration, { num: 3, den: 2 });
    assert.equal(score.parts[0].measures.length, 1);
  });

  it('三连音事件带 tuplet 标记（渲染数字 3 用）', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [60], duration: { base: 'eighth', tuplet: TRIPLET } });
    doc = insertEvent(doc, note);
    const score = documentToScore(doc);
    const event = eventsOf(score).find(item => item.kind === 'note');
    assert.deepEqual(event.duration, { num: 1, den: 3 });
    assert.deepEqual(event.tuplet, { num: 2, den: 3 });
  });

  it('setEventDuration 改完仍可精确回读', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = setEventDuration(doc, note.id, { base: 'eighth', tuplet: TRIPLET });
    assert.deepEqual(doc.events[0].duration, { num: 1, den: 3 });
    assert.deepEqual(doc.events[0].tuplet, { num: 2, den: 3 });
    doc = setEventDuration(doc, note.id, { base: 'half', dots: 1 });
    assert.equal(doc.events[0].tuplet, undefined, '改回普通时值要清掉连音标记');
  });
});

describe('倚音 / slur / 演奏法', () => {
  it('倚音不占主时值，挂在事件 grace 上', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [72], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = setEventGrace(doc, note.id, [71]);
    const score = documentToScore(doc);
    const event = eventsOf(score).find(item => item.kind === 'note');
    assert.deepEqual(
      event.grace.pitches.map(pitch => pitch.midi),
      [71]
    );
    assert.deepEqual(event.duration, { num: 1, den: 1 }, '主时值不变');
  });

  it('slur 起点 / 终点分别落在两个不同音高的事件上', () => {
    let doc = createEditorDocument();
    const first = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    const second = createNoteEvent({ midis: [62], duration: { base: 'quarter' } });
    doc = insertEvent(insertEvent(doc, first), second);
    doc = setSlur(doc, first.id, second.id);
    const score = documentToScore(doc);
    const notes = eventsOf(score).filter(event => event.kind === 'note');
    assert.equal(notes[0].slurStart, true);
    assert.equal(notes[1].slurEnd, true);
  });

  it('演奏法可加可摘', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = toggleArticulation(doc, note.id, 'staccato');
    doc = toggleArticulation(doc, note.id, 'fermata');
    assert.deepEqual(doc.events[0].articulations, ['staccato', 'fermata']);
    doc = toggleArticulation(doc, note.id, 'staccato');
    assert.deepEqual(doc.events[0].articulations, ['fermata']);
    const score = documentToScore(doc);
    assert.deepEqual(eventsOf(score).find(event => event.kind === 'note').articulations, ['fermata']);
  });
});

describe('力度记号', () => {
  it('锚到事件后换算成小节内偏移', () => {
    let doc = createEditorDocument();
    const first = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    const second = createNoteEvent({ midis: [62], duration: { base: 'quarter' } });
    doc = insertEvent(insertEvent(doc, first), second);
    doc = addDynamic(doc, { eventId: second.id, text: 'p', level: 'p' });
    const measure = documentToScore(doc).parts[0].measures[0];
    assert.equal(measure.dynamics.length, 1);
    assert.equal(measure.dynamics[0].offset, 480);
    assert.equal(measure.dynamics[0].text, 'p');
  });
});

describe('谱号变更', () => {
  it('小节中途换谱号写进 clefChanges，起点换谱号延续到后面小节', () => {
    let doc = createEditorDocument();
    const first = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    const second = createNoteEvent({ midis: [55], duration: { base: 'quarter' } });
    const third = createNoteEvent({ midis: [50], duration: { base: 'quarter' } });
    doc = insertEvent(insertEvent(insertEvent(doc, first), second), third);
    doc = addClefChange(doc, { part: 'up', eventId: second.id, clef: 'bass' });
    const up = documentToScore(doc).parts[0];
    assert.equal(up.measures[0].clefChanges.length, 1);
    assert.equal(up.measures[0].clefChanges[0].offset, 480);
    assert.equal(up.clef, 'treble', 'Part 起始谱号不变');
  });
});

describe('多声部 / 拍号 / 调号', () => {
  it('两个声部各自排队，互不推动', () => {
    let doc = createEditorDocument();
    const main = createNoteEvent({ midis: [60], duration: { base: 'half' } });
    const second = createNoteEvent({ midis: [48], duration: { base: 'quarter' }, voice: 1, staff: 1 });
    doc = insertEvent(insertEvent(doc, main), second);
    doc = setEventVoice(doc, main.id, 0);
    const down = documentToScore(doc).parts[1];
    const events = down.measures[0].events;
    assert.equal(events.length >= 1, true);
    assert.equal(events[0][0].offset, 0, '第二声部从 0 起，不被上谱表的二分音符推走');
  });

  it('拍号 / 调号写进每个小节', () => {
    let doc = createEditorDocument();
    doc = insertEvent(doc, createNoteEvent({ midis: [60], duration: { base: 'quarter' } }));
    doc = setTimeSignature(doc, { num: 3, den: 4 });
    doc = setKeySignature(doc, -3);
    assert.equal(measureTicks(doc), 1440);
    const measure = documentToScore(doc).parts[0].measures[0];
    assert.deepEqual(measure.timeSignature, { num: 3, den: 4 });
    assert.equal(measure.keySignature, -3);
  });
});

describe('旧模型互为转换', () => {
  it('ScoreNote[] -> 文档 -> 视图，id / 时值 / tie / 谱表保持', () => {
    const notes = [
      { id: 'a', midi: 72, duration: 'quarter' },
      { id: 'b', midi: 72, duration: 'eighth', tieToNext: true },
      { id: 'c', midi: 48, duration: 'half' }
    ];
    const doc = documentFromNotes(notes, { bpm: 90 });
    assert.equal(doc.bpm, 90);
    assert.deepEqual(
      doc.events.map(event => [event.id, event.staff]),
      [
        ['a', 0],
        ['b', 0],
        ['c', 1]
      ]
    );
    const view = documentToNotes(doc);
    assert.deepEqual(
      view.map(note => note.id),
      ['a', 'b', 'c']
    );
    assert.equal(view[1].tieToNext, true);
    assert.equal(view[1].duration, 'eighth');
  });

  it('简单文档仍能走旧桥接的判断', () => {
    const doc = documentFromNotes(createSampleMelody());
    assert.equal(isSimpleDocument(doc), true);
  });

  it('和弦 / 附点 / 休止会离开简单文档的快路径', () => {
    let doc = createEditorDocument();
    doc = insertEvent(doc, createNoteEvent({ midis: [60, 64], duration: { base: 'quarter', dots: 1 } }));
    assert.equal(isSimpleDocument(doc), false);
  });
});

describe('反复记号锚点随插入 / 删除移动', () => {
  it('在记号前插入音符 -> 记号右移；删除 -> 左移', () => {
    let doc = createEditorDocument();
    doc = insertEvent(doc, createNoteEvent({ midis: [60], duration: { base: 'quarter' } }));
    doc = { ...doc, marks: [{ id: 'm1', type: 'segno', index: 1 }] };
    const inserted = insertEvent(doc, createNoteEvent({ midis: [62], duration: { base: 'quarter' } }), 0);
    assert.equal(inserted.marks[0].index, 2);
    const removed = removeEvent(inserted, inserted.events[0].id);
    assert.equal(removed.marks[0].index, 1);
  });
});

describe('规范化（存档 / 谱文件入口）', () => {
  it('JSON 往返保持结构与事件顺序', () => {
    let doc = createEditorDocument({ bpm: 132, timeSignature: { num: 6, den: 8 }, keySignature: -3 });
    doc = insertEvent(doc, createNoteEvent({ midis: [60, 64], duration: { base: 'eighth', tuplet: TRIPLET } }));
    const parsed = parseEditorDocument(JSON.parse(JSON.stringify(doc)));
    assert.ok(parsed);
    assert.equal(parsed.bpm, 132);
    assert.deepEqual(parsed.timeSignature, { num: 6, den: 8 });
    assert.equal(parsed.keySignature, -3);
    assert.equal(parsed.events.length, 1);
    assert.deepEqual(
      parsed.events[0].pitches.map(pitch => pitch.midi),
      [60, 64]
    );
    assert.deepEqual(parsed.events[0].tuplet, { num: 2, den: 3 });
  });

  it('脏数据返回 null 而不是抛异常', () => {
    assert.equal(parseEditorDocument(null), null);
    assert.equal(parseEditorDocument({ events: 'nope' }), null);
    assert.equal(parseEditorDocument({ events: [{ id: 1 }] }), null);
  });
});

describe('文档 -> Score -> 排版整链可跑', () => {
  it('一页能排出小节 / 事件，和弦与休止都在 placement 里', () => {
    let doc = createEditorDocument();
    doc = insertEvent(doc, createNoteEvent({ midis: [60, 64, 67], duration: { base: 'quarter', dots: 1 } }));
    doc = insertEvent(doc, createRestEvent({ duration: { base: 'eighth' } }));
    doc = insertEvent(doc, createNoteEvent({ midis: [72], duration: { base: 'half', tuplet: TRIPLET } }));
    doc = setSlur(doc, doc.events[0].id, doc.events[2].id);
    const layout = layoutScore(documentToScore(doc), DEFAULT_LAYOUT);
    const placements = layout.systems.up.flatMap(system => system.measures.flatMap(measure => measure.events));
    assert.ok(placements.length >= 3, `placement 只有 ${placements.length} 个`);
    assert.ok(
      placements.some(placement => placement.pitches.length === 3),
      '和弦没排出来'
    );
  });
});

describe('播放时间轴：各记号影响发声', () => {
  it('附点四分 120 BPM = 0.75 秒，三连音八分 = 1/6 秒', () => {
    let doc = createEditorDocument({ bpm: 120 });
    doc = insertEvent(doc, createNoteEvent({ midis: [60], duration: { base: 'quarter', dots: 1 } }));
    const dotted = documentToPreviewTimeline(doc);
    assert.equal(dotted.events.length, 1);
    assert.ok(Math.abs(dotted.events[0].durationSec - 0.75) < 1e-9);
    assert.ok(Math.abs(dotted.totalSec - 0.75) < 1e-9);

    let triplet = createEditorDocument({ bpm: 120 });
    triplet = insertEvent(triplet, createNoteEvent({ midis: [60], duration: { base: 'eighth', tuplet: TRIPLET } }));
    const third = documentToPreviewTimeline(triplet);
    assert.ok(Math.abs(third.events[0].durationSec - 1 / 6) < 1e-9);
  });

  it('和弦一次发三个音（同一时刻）', () => {
    let doc = createEditorDocument();
    doc = insertEvent(doc, createNoteEvent({ midis: [60, 64, 67], duration: { base: 'quarter' } }));
    const { events } = documentToPreviewTimeline(doc);
    assert.deepEqual(
      events.map(event => event.midi),
      [60, 64, 67]
    );
    assert.deepEqual(
      events.map(event => event.time),
      [0, 0, 0]
    );
  });

  it('断奏缩短一半、延长（fermata）加长 50%', () => {
    let doc = createEditorDocument({ bpm: 120 });
    const note = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = toggleArticulation(doc, note.id, 'staccato');
    assert.equal(documentToPreviewTimeline(doc).events[0].durationSec, 0.25);
    doc = toggleArticulation(doc, note.id, 'staccato');
    doc = toggleArticulation(doc, note.id, 'fermata');
    assert.equal(documentToPreviewTimeline(doc).events[0].durationSec, 0.75);
  });

  it('倚音在主音之前发声，主音时刻不变', () => {
    let doc = createEditorDocument({ bpm: 120 });
    const note = createNoteEvent({ midis: [72], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = setEventGrace(doc, note.id, [71]);
    const { events } = documentToPreviewTimeline(doc);
    const grace = events.find(event => event.midi === 71);
    const main = events.find(event => event.midi === 72);
    assert.ok(grace.time < main.time);
    assert.ok(main.time < 0.1, '主音几乎不推迟（只为让倚音先响）');
  });

  it('延音线只击弦一次，时值相加', () => {
    let doc = createEditorDocument({ bpm: 120 });
    const first = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    const second = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    doc = insertEvent(insertEvent(doc, first), second);
    doc = {
      ...doc,
      events: doc.events.map(event =>
        event.id === first.id ? { ...event, pitches: [{ midi: 60, tieToNext: true }] } : event
      )
    };
    const { events } = documentToPreviewTimeline(doc);
    assert.equal(events.length, 1, '第二个同音高音符不再击弦');
    assert.equal(events[0].durationSec, 1);
  });
});

describe('显式临时记号（编辑器录入 + 存档往返）', () => {
  it('setEventAccidental 写到事件的每个音高，null 清除', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [60, 64], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = setEventAccidental(doc, note.id, 'sharp');
    const event = doc.events[0];
    assert.ok(event.pitches.every(pitch => pitch.accidental === 'sharp'));
    doc = setEventAccidental(doc, note.id, null);
    assert.ok(doc.events[0].pitches.every(pitch => pitch.accidental === undefined));
  });

  it('显式临时记号进 Score，被排版层读到 placement（画不画记号）', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [61], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = setEventAccidental(doc, note.id, 'sharp');
    const score = documentToScore(doc);
    const event = eventsOf(score).find(item => item.id === note.id);
    assert.equal(event.pitches[0].accidental, 'sharp');
    // 排版层把它带到 placement.pitches[].accidental，ScorePage 据此画 ♯。
    const systems = layoutPart(score.parts[0].measures, 'treble', 0, DEFAULT_LAYOUT, score.ticksPerQuarter);
    const placement = systems
      .flatMap(system => system.measures.flatMap(measure => measure.events))
      .find(item => item.event.id === note.id);
    assert.equal(placement.pitches[0].accidental, 'sharp');
  });

  it('parseEditorDocument 往返保留 accidental（含非法值过滤）', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [62], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    doc = setEventAccidental(doc, note.id, 'flat');
    const round = parseEditorDocument(JSON.parse(JSON.stringify(doc)));
    assert.equal(round.events[0].pitches[0].accidental, 'flat');
    const dirty = JSON.parse(JSON.stringify(doc));
    dirty.events[0].pitches[0].accidental = 'not-a-real-accidental';
    assert.equal(parseEditorDocument(dirty).events[0].pitches[0].accidental, undefined);
  });

  it('带显式临时记号的文档离开"简单文档"快路径', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [60], duration: { base: 'quarter' } });
    doc = insertEvent(doc, note);
    assert.equal(isSimpleDocument(doc), true);
    doc = setEventAccidental(doc, note.id, 'natural');
    assert.equal(isSimpleDocument(doc), false);
  });
});

describe('手动符杠组（覆盖自动分组）', () => {
  it('setEventBeamGroup 设 / 清，存档往返保留', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [64], duration: { base: 'eighth' } });
    doc = insertEvent(doc, note);
    doc = setEventBeamGroup(doc, note.id, 'A');
    assert.equal(doc.events[0].beamGroup, 'A');
    const round = parseEditorDocument(JSON.parse(JSON.stringify(doc)));
    assert.equal(round.events[0].beamGroup, 'A');
    doc = setEventBeamGroup(doc, note.id, null);
    assert.equal(doc.events[0].beamGroup, undefined);
  });

  it('beamGroup 进 Score 事件，排版层按组强制连杠（跨拍也连）', () => {
    let doc = createEditorDocument({ timeSignature: { num: 4, den: 4 } });
    // 4 个八分音，默认 4/4 下每拍 2 个会自动分成两杠；同组应强制并成一杠。
    const notes = [0, 1, 2, 3].map(() => createNoteEvent({ midis: [72], duration: { base: 'eighth' } }));
    for (const note of notes) doc = insertEvent(doc, note);
    const autoScore = documentToScore(doc);
    const manualDoc = notes.reduce((acc, note) => setEventBeamGroup(acc, note.id, 'A'), doc);
    const manualScore = documentToScore(manualDoc);
    assert.ok(notes.every(note => eventsOf(manualScore).find(e => e.id === note.id).beamGroup === 'A'));

    const beamsOf = score =>
      layoutPart(score.parts[0].measures, 'treble', 0, DEFAULT_LAYOUT, score.ticksPerQuarter).flatMap(system =>
        system.measures.flatMap(measure => measure.beams)
      );
    const autoBeams = beamsOf(autoScore);
    const manualBeams = beamsOf(manualScore);
    const covering = manualBeams.find(beam => beam.events.length === 4);
    assert.ok(covering, `手动同组应连成一条 4 音的杠，实际各组：${manualBeams.map(b => b.events.length).join(',')}`);
    assert.ok(
      autoBeams.every(beam => beam.events.length <= 2),
      '自动分组下不该出现 4 音一杠'
    );
  });

  it('带手动符杠组的文档离开"简单文档"快路径', () => {
    let doc = createEditorDocument();
    const note = createNoteEvent({ midis: [64], duration: { base: 'eighth' } });
    doc = insertEvent(doc, note);
    assert.equal(isSimpleDocument(doc), true);
    doc = setEventBeamGroup(doc, note.id, 'A');
    assert.equal(isSimpleDocument(doc), false);
  });
});
