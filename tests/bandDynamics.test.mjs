/**
 * 总谱力度层守门用例。
 *
 * 锁的是三件用户能听出来的事：
 *  1. 缺力度 / 恒定力度（AI 扒谱 127 铺满）的声部会被补出**逐音起伏**；
 *  2. 已经有真实力度分布的声部不被覆盖；
 *  3. 乐器之间有默认主次（人声 > 伴奏），配比可调、可静音。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { frac } from '../app/composables/scoreModel.ts';
import {
  BAND_DEFAULT_MIX,
  bandDefaultMix,
  bandEventGain,
  bandGainAt,
  baseVelocityOf,
  clampMix,
  clampVelocity,
  defaultMixOf,
  metricAccent,
  mixAt,
  mixSections,
  partAverageVelocity,
  rangeOfMeasure,
  shapePartDynamics,
  shapeBandScoreDynamics,
  velocityToLevel
} from '../app/composables/band/bandDynamics.ts';
import { buildBandScore } from '../app/composables/band/bandScore.ts';
import { buildBandPreviewEvents } from '../app/composables/audio/bandPlayback.ts';

const TPQ = 384;
const TIME = { num: 4, den: 4 };

/** 造一个单谱表声部：`offsets[i]` 是第 i 个音在小节内的 tick。 */
function makePart(id, offsets, velocities) {
  const measures = [];
  const perMeasure = 4;
  for (let start = 0; start < offsets.length; start += perMeasure) {
    const slice = offsets.slice(start, start + perMeasure);
    measures.push({
      index: measures.length,
      events: [
        slice.map((offset, index) => {
          const note = {
            id: `${id}-${start + index}`,
            kind: 'note',
            offset,
            onset: measures.length * 4 * TPQ + offset,
            duration: frac(1),
            pitches: [{ midi: id === 'bass' ? 40 + index : 60 + index }],
            voice: 0,
            staff: 0
          };
          const velocity = velocities?.[start + index];
          return velocity === undefined ? note : { ...note, velocity };
        })
      ],
      keySignature: 0,
      timeSignature: TIME,
      clef: 'treble',
      lengthTicks: 4 * TPQ
    });
  }
  return { id, clef: 'treble', measures };
}

const BEAT = TPQ;

describe('总谱力度层', () => {
  it('拍位重音：正拍 > 反拍，第 1 拍最强', () => {
    assert.ok(metricAccent(0, TPQ) > metricAccent(1 * BEAT, TPQ));
    assert.ok(metricAccent(2 * BEAT, TPQ) > metricAccent(1 * BEAT, TPQ));
    assert.ok(metricAccent(1 * BEAT, TPQ) > metricAccent(BEAT / 2, TPQ));
    assert.equal(metricAccent(-1, TPQ), 0);
    assert.equal(metricAccent(0, 0), 0);
  });

  it('没有力度的声部：每个音都补上力度，且彼此不同', () => {
    const part = makePart('bass', [0, BEAT / 2, BEAT, 2 * BEAT, 3 * BEAT, 3 * BEAT + BEAT / 2]);
    const shaped = shapePartDynamics(part);
    const velocities = shaped.measures.flatMap(measure =>
      measure.events.flatMap(voice => voice.map(event => event.velocity))
    );
    assert.equal(velocities.length, 6);
    for (const velocity of velocities) {
      assert.ok(Number.isInteger(velocity));
      assert.ok(velocity >= 36 && velocity <= 120);
    }
    assert.ok(new Set(velocities).size >= 3, `力度没有起伏：${velocities.join(',')}`);
  });

  it('恒定力度（AI 扒谱 127 铺满）会被重塑', () => {
    const offsets = Array.from({ length: 8 }, (_, index) => (index % 4) * BEAT);
    const part = makePart(
      'keyboard',
      offsets,
      offsets.map(() => 127)
    );
    const shaped = shapePartDynamics(part);
    const velocities = shaped.measures.flatMap(measure =>
      measure.events.flatMap(voice => voice.map(event => event.velocity))
    );
    assert.ok(new Set(velocities).size >= 3);
    assert.ok(Math.max(...velocities) < 127);
  });

  it('已有真实力度分布的声部原样保留', () => {
    const offsets = [0, BEAT, 2 * BEAT, 3 * BEAT];
    const authored = [64, 80, 96, 72];
    const part = makePart('guitar', offsets, authored);
    const shaped = shapePartDynamics(part);
    const velocities = shaped.measures.flatMap(measure =>
      measure.events.flatMap(voice => voice.map(event => event.velocity))
    );
    assert.deepEqual(velocities, authored);
  });

  it('force 可以强制重算（页面「按小节重算力度」用）', () => {
    const part = makePart('guitar', [0, BEAT, 2 * BEAT, 3 * BEAT], [64, 80, 96, 72]);
    const shaped = shapePartDynamics(part, { force: true });
    const velocities = shaped.measures.flatMap(measure =>
      measure.events.flatMap(voice => voice.map(event => event.velocity))
    );
    assert.notDeepEqual(velocities, [64, 80, 96, 72]);
    assert.ok(new Set(velocities).size >= 2);
  });

  it('平均力度与档位字母', () => {
    const part = makePart('piano', [0, BEAT], [60, 90]);
    assert.equal(partAverageVelocity(part), 75);
    assert.equal(velocityToLevel(30), 'pp');
    assert.equal(velocityToLevel(50), 'p');
    assert.equal(velocityToLevel(64), 'mp');
    assert.equal(velocityToLevel(80), 'mf');
    assert.equal(velocityToLevel(96), 'f');
    assert.equal(velocityToLevel(120), 'ff');
  });

  it('配比：人声在伴奏之前，滑块可静音', () => {
    assert.ok(defaultMixOf('vocal') > defaultMixOf('piano'));
    assert.ok(defaultMixOf('piano') < defaultMixOf('bass'));
    assert.equal(BAND_DEFAULT_MIX.vocal, 1);
    assert.equal(clampMix(-1), 0);
    assert.equal(clampMix(9), 1.4);
    assert.equal(clampMix(Number.NaN), 1);
    assert.equal(bandEventGain(96, 0), 0);
  });

  it('bandDefaultMix：有人声时人声领奏，没有人声时最上面的键盘/吉他领奏', () => {
    const withVocal = bandDefaultMix(['vocal', 'piano', 'guitar', 'bass', 'drum']);
    assert.equal(withVocal.vocal, 1);
    assert.ok(withVocal.piano < withVocal.vocal);

    const noVocal = bandDefaultMix(['piano', 'keyboard', 'guitar', 'bass', 'drum']);
    assert.equal(noVocal.piano, 1, '没有主旋律时钢琴要顶到最前');
    assert.ok(noVocal.keyboard < noVocal.piano);
    assert.ok(noVocal.guitar < noVocal.piano);
    assert.ok(noVocal.bass < noVocal.piano);
    for (const gain of Object.values(noVocal)) assert.ok(gain > 0 && gain <= 1.4);
  });

  it('时间段：按小节切段，最后一段可以不足整段', () => {
    assert.deepEqual(mixSections(0), []);
    assert.deepEqual(mixSections(20, 8), [
      { from: 0, to: 7 },
      { from: 8, to: 15 },
      { from: 16, to: 19 }
    ]);
    assert.deepEqual(mixSections(8, 8), [{ from: 0, to: 7 }]);
  });

  it('段落配比覆盖全曲配比：同一小节不同时间段的强调顺序可以不同', () => {
    const global = { piano: 1, guitar: 0.7, bass: 0.85 };
    const ranges = [
      { from: 0, to: 7, mix: { guitar: 1.1 } }, // 主歌让吉他领奏
      { from: 8, to: 15, mix: { piano: 0.6 } } // 副歌压钢琴
    ];
    assert.equal(mixAt(global, ranges, 'guitar', 3), 1.1);
    assert.equal(mixAt(global, ranges, 'piano', 3), 1);
    assert.equal(mixAt(global, ranges, 'piano', 9), 0.6);
    assert.equal(mixAt(global, ranges, 'guitar', 9), 0.7);
    // 没有覆盖的段落回落全曲配比
    assert.equal(mixAt(global, ranges, 'guitar', 20), 0.7);
    // 覆盖里少写的乐器也回落全曲配比
    assert.equal(mixAt(global, ranges, 'bass', 3), 0.85);
    assert.equal(rangeOfMeasure(ranges, 9)?.from, 8);
    assert.equal(rangeOfMeasure(ranges, 18), undefined);
  });

  it('bandGainAt 按事件小节解析配比，主奏乐器在它领奏的段落里更响', () => {
    const state = {
      global: { piano: 1, guitar: 0.7 },
      ranges: [{ from: 8, to: 15, mix: { piano: 0.5, guitar: 1.2 } }]
    };
    const earlyGuitar = bandGainAt(100, 'guitar', 3, state);
    const chorusGuitar = bandGainAt(100, 'guitar', 12, state);
    const earlyPiano = bandGainAt(100, 'piano', 3, state);
    const chorusPiano = bandGainAt(100, 'piano', 12, state);
    assert.ok(chorusGuitar > earlyGuitar, '副歌里吉他应该更靠前');
    assert.ok(chorusPiano < earlyPiano, '副歌里钢琴应该退后');
  });

  it('平均力度可以只算一个时间段', () => {
    // 每小节 4 个音：第 1 小节全是 50，第 2 小节全是 100
    const part = makePart(
      'piano',
      [0, BEAT, 2 * BEAT, 3 * BEAT, 0, BEAT, 2 * BEAT, 3 * BEAT],
      [50, 50, 50, 50, 100, 100, 100, 100]
    );
    assert.equal(partAverageVelocity(part, 0, 0), 50);
    assert.equal(partAverageVelocity(part, 1, 1), 100);
    assert.equal(partAverageVelocity(part), 75);
  });

  it('响度：力度越大越响，配比越大越响，且不超过 1', () => {
    const quiet = bandEventGain(50, 1);
    const loud = bandEventGain(110, 1);
    assert.ok(loud > quiet);
    assert.ok(bandEventGain(96, 1) > bandEventGain(96, 0.7));
    assert.ok(bandEventGain(127, 1.4) <= 1);
    // 力度差要真的听得出来：ff 至少是 p 的两倍
    assert.ok(loud / quiet >= 1.9, `动态范围太窄：${quiet} → ${loud}`);
  });

  it('clampVelocity 把离谱值收进可听区间', () => {
    assert.equal(clampVelocity(-5), 36);
    assert.equal(clampVelocity(999), 120);
    assert.equal(clampVelocity(Number.NaN), baseVelocityOf('piano'));
  });

  it('shapeBandScoreDynamics：读谱库文件时就地补力度，别的声部不动', () => {
    const silentBass = makePart('bass', [0, BEAT, 2 * BEAT, 3 * BEAT]);
    const authoredGuitar = makePart('guitar', [0, BEAT, 2 * BEAT, 3 * BEAT], [64, 80, 96, 72]);
    const score = {
      title: '',
      parts: [authoredGuitar, silentBass],
      tempoMap: [],
      ticksPerQuarter: TPQ,
      totalTicks: 4 * TPQ,
      pickupTicks: 0,
      source: 'test'
    };
    const shaped = shapeBandScoreDynamics(score);
    const bassVelocities = shaped.parts[1].measures.flatMap(measure =>
      measure.events.flatMap(voice => voice.map(event => event.velocity))
    );
    assert.ok(bassVelocities.every(value => typeof value === 'number' && value >= 36));
    assert.deepEqual(
      shaped.parts[0].measures.flatMap(measure => measure.events.flatMap(voice => voice.map(event => event.velocity))),
      [64, 80, 96, 72]
    );
  });

  it('播放事件带小节号，段落配比才能按时间生效', () => {
    const part = makePart('piano', [0, BEAT], [80, 90]);
    const score = {
      title: '',
      parts: [part],
      tempoMap: [],
      ticksPerQuarter: TPQ,
      totalTicks: 4 * TPQ,
      pickupTicks: 0,
      source: 'test'
    };
    const plan = buildBandPreviewEvents(score);
    assert.ok(plan.events.length >= 2);
    assert.ok(plan.events.every(event => event.measureIndex === 0));
    assert.ok(plan.events.every(event => event.partId === 'piano'));
  });

  it('buildBandScore 默认给贝斯补力度，关掉时保留 undefined', () => {
    const bassNotes = Array.from({ length: 8 }, (_, index) => ({
      id: `b-${index}`,
      midi: 40,
      duration: 'quarter'
    }));
    const shaped = buildBandScore({ bass: bassNotes, bpm: 120 });
    const bassPart = shaped.parts.find(part => part.id === 'bass');
    const velocities = bassPart.measures.flatMap(measure =>
      measure.events.flatMap(voice => voice.map(event => event.velocity))
    );
    assert.equal(velocities.length, 8);
    assert.ok(velocities.every(value => typeof value === 'number'));
    assert.ok(new Set(velocities).size >= 2);

    const raw = buildBandScore({ bass: bassNotes, bpm: 120, shapeDynamics: false });
    const rawVelocities = raw.parts[0].measures.flatMap(measure =>
      measure.events.flatMap(voice => voice.map(event => event.velocity))
    );
    assert.ok(rawVelocities.every(value => value === undefined));
  });
});
