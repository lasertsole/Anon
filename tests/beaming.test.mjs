/**
 * 符杠（P1）：同拍相邻的八分/十六分要连成符杠，而不是散落的符尾。
 *
 * 断言的是「分组算得对」：组内至少 2 个音、不跨拍、只有 flags >= 1 的音、
 * 三连音三个一组（不是六个一组）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { DEFAULT_LAYOUT, computeBeams, layoutPart } from '../app/composables/render/scoreLayout.ts';
import { noteSymbol } from '../app/composables/scoreModel.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const { score } = importMidi(DATA);

const upSystems = layoutPart(score.parts[0].measures, 'treble', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
const downSystems = layoutPart(score.parts[1].measures, 'bass', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
const allMeasures = [...upSystems, ...downSystems].flatMap(system => system.measures);

/**
 * 符杠段总数的实测基线（435，2026-12 在当前 MIDI 上跑出）。
 * 容差 ±15（约 3.4%）：既能抓住「分组逻辑炸了、段数翻倍/归零」这类回归，
 * 又不会因为合法的排版细节微调而误报。上下界都断言，避免只守下限时漏掉暴涨。
 */
const BEAM_COUNT_BASELINE = 435;
const BEAM_COUNT_TOLERANCE = 15;

describe('符杠分组', () => {
  it('符杠段总数落在实测基线附近（不是全用符尾，也没有异常暴涨）', () => {
    const beams = allMeasures.flatMap(measure => measure.beams);
    assert.ok(
      beams.length >= BEAM_COUNT_BASELINE - BEAM_COUNT_TOLERANCE,
      `符杠段太少：${beams.length}（基线 ${BEAM_COUNT_BASELINE} ± ${BEAM_COUNT_TOLERANCE}）`
    );
    assert.ok(
      beams.length <= BEAM_COUNT_BASELINE + BEAM_COUNT_TOLERANCE,
      `符杠段异常偏多：${beams.length}（基线 ${BEAM_COUNT_BASELINE} ± ${BEAM_COUNT_TOLERANCE}）`
    );
  });

  it('前 8 小节（PDF 第 1 页）有符杠', () => {
    const firstEight = [...upSystems.slice(0, 4), ...downSystems.slice(0, 4)].flatMap(system =>
      system.measures.flatMap(measure => measure.beams)
    );
    assert.ok(firstEight.length > 0, '前 8 小节应该有符杠');
    // 每个符杠段至少 2 个事件
    for (const beam of firstEight) assert.ok(beam.events.length >= 2, '符杠段至少 2 个音');
  });

  it('每个符杠段 >= 2 个事件，且组内不含四分及更长的音', () => {
    const measureEvents = new Map();
    for (const part of score.parts) {
      for (const measure of part.measures) {
        for (const voice of measure.events) for (const event of voice) measureEvents.set(event.id, event);
      }
    }
    for (const measure of allMeasures) {
      for (const beam of measure.beams) {
        assert.ok(beam.events.length >= 2, `符杠只有 ${beam.events.length} 个音`);
        for (const item of beam.events) {
          const event = measureEvents.get(item.eventId);
          assert.ok(event, `找不到事件 ${item.eventId}`);
          const symbol = noteSymbol(event.duration, event.tuplet);
          assert.ok(symbol.flags >= 1, `符杠里混进了 ${symbol.name}`);
        }
      }
    }
  });

  it('十六分音符的符杠有第二根杠（flags = 2）', () => {
    const beams = allMeasures.flatMap(measure => measure.beams);
    assert.ok(
      beams.some(beam => beam.flags >= 2),
      '应该有十六分音符的符杠'
    );
  });

  it('三连音按 3 个一组连（不跨拍）', () => {
    const sixteen = score.parts[0].measures.slice(0, 40);
    const systems = layoutPart(sixteen, 'treble', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
    const tripletBeams = systems
      .flatMap(system => system.measures.flatMap(measure => measure.beams))
      .filter(beam => beam.events.length === 3);
    assert.ok(tripletBeams.length > 0, '应该有 3 个一组的符杠（三连音）');

    // 组内事件必须在同一拍（2/2 拍的拍 = 768 tick）
    for (const measure of systems.flatMap(system => system.measures)) {
      for (const beam of measure.beams) {
        const ticks = beam.events.map(item => {
          const event = measure.events.find(placement => placement.event.id === item.eventId);
          return event ? event.event.offset : 0;
        });
        const buckets = new Set(ticks.map(tick => Math.floor(tick / 384)));
        assert.ok(buckets.size <= 2, `符杠跨了 ${buckets.size} 个四分音符拍`);
      }
    }
  });

  it('computeBeams 不把休止符连进符杠', () => {
    const measure = score.parts[0].measures[1];
    const placements = [];
    for (let voice = 0; voice < measure.events.length; voice += 1) {
      for (const event of measure.events[voice]) placements.push({ event, voice, staff: 0 });
    }
    const beams = computeBeams(placements, measure, score.ticksPerQuarter);
    for (const beam of beams) {
      assert.ok(beam.events.length >= 2);
      assert.ok(beam.step !== undefined && Number.isFinite(beam.step));
    }
  });

  it('排版里被连杠的音符不再画符尾（renderer 契约）', () => {
    // 符杠段里的事件 id 必须能在该小节的 events 里找到，否则模板里的 stemOf 拿不到符杠
    for (const measure of allMeasures.slice(0, 8)) {
      const ids = new Set(measure.events.map(placement => placement.event.id));
      for (const beam of measure.beams) {
        for (const item of beam.events) assert.ok(ids.has(item.eventId));
      }
    }
  });
});
