/**
 * 乐队总谱（BandScore）守门用例。
 *
 * 断言的是**现实记谱规范**里可判定的那几条，而不是“画得好不好看”：
 *  - 乐器顺序 Vocal → Piano → Keyboard → Guitar → Bass → Drum（打击乐永远最底）；
 *  - 各乐器共享小节边界：拍号 / 小节长度统一，短缺的小节补空小节并在排版里标成全休止；
 *  - 移调：concert / transposed 两种谱里吉他 / 贝斯相差一个八度（7 个谱表步进）；
 *  - 打击谱：kick 在最下面的间、snare 在第三间、hihat 在最上线且用 × 符头；
 *  - 播放：四个声部按 onset 合并成一条齐奏时间轴。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { frac } from '../app/composables/scoreModel.ts';
import { STANDARD_TUNING } from '../app/composables/tab/tabModel.ts';
import {
  BAND_INSTRUMENT_ORDER,
  buildBandScore,
  drumPartFromDrumScore,
  guitarPartFromTab,
  pianoPartFromScore,
  sortBandParts
} from '../app/composables/band/bandScore.ts';
import { DEFAULT_BAND_LAYOUT, layoutBandScore } from '../app/composables/render/scoreLayout.ts';
import { buildBandPreviewEvents, playBand } from '../app/composables/audio/bandPlayback.ts';

const TPQ = 384;
const BAR = 4 * TPQ;
const TIME = { num: 4, den: 4 };

/** 一个钢琴小节：上声部一个和弦、下声部一个低音。 */
function pianoMeasure(index, upMidi, downMidi) {
  return {
    index,
    events: [
      [
        {
          id: `up-${index}`,
          kind: 'note',
          offset: 0,
          onset: index * BAR,
          duration: frac(1),
          pitches: [{ midi: upMidi }],
          voice: 0,
          staff: 0
        }
      ],
      [
        {
          id: `down-${index}`,
          kind: 'note',
          offset: 0,
          onset: index * BAR,
          duration: frac(2),
          pitches: [{ midi: downMidi }],
          voice: 1,
          staff: 1
        }
      ]
    ],
    keySignature: 0,
    timeSignature: TIME,
    clef: 'treble',
    lengthTicks: BAR
  };
}

function pianoScore() {
  const measures = [pianoMeasure(0, 72, 48), pianoMeasure(1, 74, 50)];
  return {
    title: 'band test',
    parts: [
      { id: 'up', clef: 'treble', measures },
      {
        id: 'down',
        clef: 'bass',
        measures: measures.map(measure => ({
          ...measure,
          clef: 'bass',
          events: [measure.events[1]],
          keySignature: measure.keySignature
        }))
      }
    ],
    tempoMap: [{ tick: 0, usPerQuarter: 500000 }],
    ticksPerQuarter: TPQ,
    totalTicks: 2 * BAR,
    pickupTicks: 0
  };
}

function guitarScore() {
  return {
    title: 'band test',
    staves: [
      {
        tuning: STANDARD_TUNING,
        measures: [
          {
            index: 0,
            events: [
              [
                {
                  id: 'g0',
                  kind: 'note',
                  offset: 0,
                  onset: 0,
                  duration: frac(2),
                  frets: [{ string: 1, fret: 0 }],
                  voice: 0
                }
              ]
            ],
            timeSignature: TIME,
            lengthTicks: BAR,
            barlineRight: 'single'
          }
        ]
      }
    ],
    tempoMap: [{ tick: 0, usPerQuarter: 500000 }],
    ticksPerQuarter: TPQ,
    totalTicks: BAR,
    pickupTicks: 0
  };
}

function bassNotes() {
  return [
    { id: 'b0', midi: 40, duration: 'quarter' },
    { id: 'b1', midi: 43, duration: 'quarter' },
    { id: 'b2', midi: 45, duration: 'half' }
  ];
}

function drumScore() {
  return {
    title: 'band test',
    bpm: 120,
    ticksPerQuarter: TPQ,
    totalTicks: BAR,
    measures: [
      {
        index: 0,
        timeSignature: TIME,
        lengthTicks: BAR,
        notes: [
          { id: 'd0', drum: 'kick', onset: 0, duration: 96, velocity: 110 },
          { id: 'd1', drum: 'snare', onset: TPQ, duration: 96, velocity: 100 },
          { id: 'd2', drum: 'hihat', onset: 0, duration: 96, velocity: 90 }
        ]
      }
    ]
  };
}

const BAND = buildBandScore({
  piano: pianoScore(),
  guitar: guitarScore(),
  bass: bassNotes(),
  drum: drumScore()
});

describe('BandScore 聚合：乐器顺序与对齐', () => {
  it('乐器顺序遵循 BAND_INSTRUMENT_ORDER（传入顺序不影响，缺席的乐器不占位）', () => {
    // BAND fixture 没有 keyboard，排序只按实际存在的声部，缺席的乐器不占位。
    const expected = BAND_INSTRUMENT_ORDER.filter(id => BAND.parts.some(part => part.id === id));
    assert.deepEqual(
      BAND.parts.map(part => part.id),
      expected
    );
    const shuffled = sortBandParts([BAND.parts[3], BAND.parts[1], BAND.parts[0], BAND.parts[2]]);
    assert.deepEqual(
      shuffled.map(part => part.id),
      expected
    );
  });

  it('电子琴作为独立声部插在钢琴与吉他之间，缺席时不占位', () => {
    const withKeyboard = buildBandScore({
      piano: pianoScore(),
      keyboard: pianoScore(),
      guitar: guitarScore(),
      bass: bassNotes(),
      drum: drumScore()
    });
    assert.deepEqual(
      withKeyboard.parts.map(part => part.id),
      BAND_INSTRUMENT_ORDER.filter(id => withKeyboard.parts.some(part => part.id === id))
    );
    const keyboard = withKeyboard.parts.find(part => part.id === 'keyboard');
    assert.equal(keyboard.instrument.staves, 2, '电子琴用大谱表（双手）');
    assert.deepEqual(keyboard.instrument.clef, ['treble', 'bass']);
    assert.equal(keyboard.instrument.transposition, 0, '电子琴不移调');
    assert.equal(keyboard.instrument.notation, 'pitched');
    // 键盘只在一侧提供时也应排在吉他前，且其余声部照常聚合。
    const keyboardOnly = buildBandScore({ keyboard: pianoScore(), guitar: guitarScore() });
    assert.deepEqual(
      keyboardOnly.parts.map(part => part.id),
      ['keyboard', 'guitar']
    );
  });

  it('人声排在最上，单谱表高音谱号且不移调', () => {
    const withVocal = buildBandScore({
      vocal: pianoScore(),
      piano: pianoScore(),
      guitar: guitarScore(),
      bass: bassNotes(),
      drum: drumScore()
    });
    assert.deepEqual(
      withVocal.parts.map(part => part.id),
      BAND_INSTRUMENT_ORDER.filter(id => withVocal.parts.some(part => part.id === id))
    );
    const vocal = withVocal.parts.find(part => part.id === 'vocal');
    assert.equal(vocal.instrument.staves, 1);
    assert.deepEqual(vocal.instrument.clef, ['treble']);
    assert.equal(vocal.instrument.transposition, 0);
    assert.equal(vocal.instrument.notation, 'pitched');
    for (const measure of vocal.measures) {
      assert.ok(
        measure.events.flat().every(event => event.staff === 0),
        '人声只占一行谱表'
      );
    }
    // 只有人声时也要能独立成总谱（谱库里的人声旋律谱可直接这样打开）。
    const vocalOnly = buildBandScore({ vocal: pianoScore() });
    assert.deepEqual(
      vocalOnly.parts.map(part => part.id),
      ['vocal']
    );
  });

  it('每件乐器的谱表数与谱号符合规范（piano 2 谱表、bass 低音谱号、drum 打击谱号）', () => {
    const piano = BAND.parts.find(part => part.id === 'piano');
    const guitar = BAND.parts.find(part => part.id === 'guitar');
    const bass = BAND.parts.find(part => part.id === 'bass');
    const drum = BAND.parts.find(part => part.id === 'drum');
    assert.equal(piano.instrument.staves, 2);
    assert.deepEqual(piano.instrument.clef, ['treble', 'bass']);
    assert.equal(guitar.instrument.staves, 1);
    assert.equal(bass.instrument.clef[0], 'bass');
    assert.equal(drum.instrument.clef[0], 'percussion');
    assert.equal(drum.instrument.notation, 'percussion');
  });

  it('吉他 / 贝斯的移调是 −12（记谱比实际高八度），钢琴 / 鼓不移调', () => {
    const transposition = Object.fromEntries(BAND.parts.map(part => [part.id, part.instrument.transposition]));
    assert.deepEqual(transposition, { piano: 0, guitar: -12, bass: -12, drum: 0 });
  });

  it('小节数取最长者，短缺的乐器补空小节且共用同一套拍号 / 小节长度', () => {
    for (const part of BAND.parts) {
      assert.equal(part.measures.length, 2, `${part.id} 没有对齐到 2 小节`);
      for (const measure of part.measures) {
        assert.deepEqual(measure.timeSignature, TIME);
        assert.equal(measure.lengthTicks, BAR);
      }
    }
    const guitarTail = BAND.parts.find(part => part.id === 'guitar').measures[1];
    assert.equal(guitarTail.events.length, 0, '补出来的空小节不应有音符');
    assert.equal(BAND.totalTicks, 2 * BAR);
  });

  it('钢琴两只手合并成一个两谱表 Part，事件按谱表号分开', () => {
    const piano = pianoPartFromScore(pianoScore());
    assert.equal(piano.id, 'piano');
    const staffs = new Set(piano.measures[0].events.flat().map(event => event.staff));
    assert.deepEqual([...staffs].sort(), [0, 1]);
    assert.equal(piano.measures[0].staffClefs[0], 'treble');
    assert.equal(piano.measures[0].staffClefs[1], 'bass');
  });

  it('吉他转换用实际音高（高音 e 空弦 = E4 = 64），打击谱用 GM key', () => {
    const guitar = guitarPartFromTab(guitarScore());
    assert.equal(guitar.measures[0].events[0][0].pitches[0].midi, 64);
    const drum = drumPartFromDrumScore(drumScore());
    const midis = drum.measures[0].events[0].map(event => event.pitches[0].midi).sort((a, b) => a - b);
    assert.deepEqual(midis, [36, 38, 42]);
  });
});

describe('总谱排版：N 谱表系统', () => {
  it('钢琴 2 + 吉他 1 + 贝斯 1 + 鼓 1 = 5 行谱表，系统里就排 5 行', () => {
    const layout = layoutBandScore(BAND, DEFAULT_BAND_LAYOUT);
    assert.equal(layout.staffCount, 5);
    for (const system of layout.systems) {
      assert.equal(system.staves.length, 5);
      for (const lines of system.staves) assert.equal(lines.length, 5);
    }
  });

  it('括号分组：只有钢琴（两谱表）画花括号，单谱表乐器不画', () => {
    const system = layoutBandScore(BAND, DEFAULT_BAND_LAYOUT).systems[0];
    const braces = system.groups.filter(group => group.brace).map(group => group.partId);
    assert.deepEqual(braces, ['piano']);
    const piano = system.groups.find(group => group.partId === 'piano');
    assert.deepEqual([piano.firstStaff, piano.lastStaff], [0, 1]);
    const guitar = system.groups.find(group => group.partId === 'guitar');
    assert.equal(guitar.firstStaff, guitar.lastStaff);
  });

  it('小节宽度跨乐器统一（同一个小节所有谱表共用 width / barlineX）', () => {
    const system = layoutBandScore(BAND, DEFAULT_BAND_LAYOUT).systems[0];
    const first = system.measures[0];
    // 小节对象只有一份宽度，五张谱表的音符都落在同一个 x 区间里
    for (const staff of first.staves) {
      for (const event of staff.events) {
        assert.ok(event.x > first.x && event.x < first.barlineX, `${event.partId} 的事件跑出了小节`);
      }
    }
    // 两个小节首尾相接，没有缝隙也没有重叠
    assert.equal(first.barlineX, system.measures[1].x);
  });

  it('无声的小节在谱表上标成全休止（吉他 / 贝斯 / 鼓 第 2 小节）', () => {
    const system = layoutBandScore(BAND, DEFAULT_BAND_LAYOUT).systems[0];
    const second = system.measures[1];
    assert.deepEqual(
      [...second.restStaves].sort((a, b) => a - b),
      [2, 3, 4]
    );
    assert.equal(second.staves[0].events.length > 0, true, '钢琴第 2 小节应有音符');
  });

  it('谱号：钢琴下谱表是低音谱号、鼓是打击谱号', () => {
    const system = layoutBandScore(BAND, DEFAULT_BAND_LAYOUT).systems[0];
    assert.equal(system.clefs[0].kind, 'treble');
    assert.equal(system.clefs[1].kind, 'bass');
    assert.equal(system.clefs[4].kind, 'percussion');
  });
});

describe('移调：concert vs transposed', () => {
  it('吉他同一个音在两种谱里差一个八度（7 个步进）', () => {
    const concert = layoutBandScore(BAND, { ...DEFAULT_BAND_LAYOUT, mode: 'concert' }).systems[0];
    const transposed = layoutBandScore(BAND, { ...DEFAULT_BAND_LAYOUT, mode: 'transposed' }).systems[0];
    const noteOf = system => {
      const staff = system.measures[0].staves[2];
      return staff.events.find(event => event.partId === 'guitar');
    };
    const concertNote = noteOf(concert);
    const transposedNote = noteOf(transposed);
    assert.equal(concertNote.pitches[0].midi, transposedNote.pitches[0].midi, '两种谱的音高数据应一致');
    assert.equal(transposedNote.pitches[0].step - concertNote.pitches[0].step, 7, 'transposed 谱应高一个八度');
  });

  it('钢琴不参与移调（两种谱位置相同）', () => {
    const concert = layoutBandScore(BAND, { ...DEFAULT_BAND_LAYOUT, mode: 'concert' }).systems[0];
    const transposed = layoutBandScore(BAND, { ...DEFAULT_BAND_LAYOUT, mode: 'transposed' }).systems[0];
    const stepOfPiano = system =>
      system.measures[0].staves[0].events.find(event => event.partId === 'piano').pitches[0].step;
    assert.equal(stepOfPiano(concert), stepOfPiano(transposed));
  });
});

describe('打击谱记法：鼓件位置与符头', () => {
  it('kick 在最下面的间、snare 在第三间、hihat 在最上线并用 × 符头', () => {
    const system = layoutBandScore(BAND, DEFAULT_BAND_LAYOUT).systems[0];
    const drumStaff = system.measures[0].staves[4];
    const positions = drumStaff.events.map(event => ({
      midi: event.pitches[0].midi,
      step: event.pitches[0].step,
      head: event.pitches[0].head
    }));
    const kick = positions.find(item => item.midi === 36);
    const snare = positions.find(item => item.midi === 38);
    const hihat = positions.find(item => item.midi === 42);
    assert.deepEqual(kick, { midi: 36, step: 1, head: 'normal' });
    assert.deepEqual(snare, { midi: 38, step: 5, head: 'normal' });
    assert.deepEqual(hihat, { midi: 42, step: 8, head: 'x' });
  });

  it('鼓件位置不改写音高：Pitch.midi 仍是 GM 打击 key', () => {
    const system = layoutBandScore(BAND, DEFAULT_BAND_LAYOUT).systems[0];
    const drumStaff = system.measures[0].staves[4];
    for (const event of drumStaff.events) assert.ok([36, 38, 42].includes(event.pitches[0].midi));
  });
});

describe('总谱播放：齐奏时间轴', () => {
  it('四个声部的音符合并成一条按 onset 升序的时间轴', () => {
    const plan = buildBandPreviewEvents(BAND);
    const parts = new Set(plan.events.map(event => event.partId));
    assert.deepEqual([...parts].sort(), ['bass', 'drum', 'guitar', 'piano']);
    for (let i = 1; i < plan.events.length; i += 1) {
      assert.ok(plan.events[i - 1].time <= plan.events[i].time, '时间轴没有按 onset 排序');
    }
    assert.ok(plan.totalSec > 0);
  });

  it('playBand 把每个事件交给音色 sink（各乐器同步）', () => {
    const received = [];
    const plan = playBand(BAND, { schedule: event => received.push(event) });
    assert.equal(received.length, plan.events.length);
    const t0 = received.filter(event => event.time === 0).map(event => event.partId);
    assert.ok(t0.includes('piano') && t0.includes('drum'), '齐奏起点应同时有钢琴与鼓');
  });
});
