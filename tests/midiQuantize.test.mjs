/**
 * 演奏型 MIDI（AI 扒谱）量化回归。
 *
 * 背景：`fate-flower-melody.mid` 是「AI 扒人声单轨」，时间戳是演奏时刻而不是记谱时值
 * （起音落在网格之间、音符长度是 307 / 623 tick 这种值、连奏还会压住下一个音的起点）。
 * 直接导入会得到「每小节拆成两三个声部 + 一堆 1/960 休止 + 205 个 ♯」的乱谱。
 *
 * 这里锁住三件事：
 *  1) `quantize` 是**可选**的：不传时导入结果与旧行为一致（LilyPond 等按拍源不受影响）；
 *  2) 传了之后起音 / 时值吸附到 1/16 网格，单声部清理把连奏拆成的第二声部消掉；
 *  3) 调号按谱库口径显式给 -4（4 个降号）时，全曲零临时记号——否则每个黑键都挂 ♯。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { importMidi } from '../app/composables/import/midiImporter.ts';

const MIDI_URL = new URL('../scores/fate-flower-melody/fate-flower-melody.mid', import.meta.url);
const DATA = () => new Uint8Array(readFileSync(MIDI_URL));
const GRID = 240; // 1/16 @ 960 PPQ

const eventsOf = score =>
  score.parts.flatMap(part =>
    part.measures.flatMap(measure => measure.events.flat().map(event => ({ event, measure })))
  );

describe('演奏型 MIDI 量化（fate-flower 人声单轨）', () => {
  it('不传 quantize 时保持原始演奏时值（量化是可选行为）', () => {
    const { score } = importMidi(DATA());
    const notes = eventsOf(score).filter(item => item.event.kind === 'note');
    const offGrid = notes.filter(
      item => Math.round((item.event.duration.num * score.ticksPerQuarter) / item.event.duration.den) % GRID !== 0
    );
    assert.ok(offGrid.length > 0, '原始 MIDI 应当存在非网格时值，否则这条用例失去意义');
  });

  it('量化后起音与时值都落在 1/16 网格上', () => {
    const { score } = importMidi(DATA(), { quantize: { gridTicks: GRID, monophonic: true } });
    for (const part of score.parts) {
      for (const measure of part.measures) {
        for (const voice of measure.events) {
          for (const event of voice) {
            assert.equal(event.offset % GRID, 0, `m${measure.index} 事件起音 ${event.offset} 不在网格上`);
            const ticks = Math.round((event.duration.num * score.ticksPerQuarter) / event.duration.den);
            assert.equal(ticks % GRID, 0, `m${measure.index} 事件时值 ${ticks} 不在网格上`);
          }
        }
      }
    }
  });

  it('单声部清理把连奏造成的重叠声部压回一条旋律线', () => {
    const polyphonicMeasures = score =>
      score.parts.flatMap(part =>
        part.measures.filter(measure => measure.events.filter(voice => voice.length > 0).length > 1)
      ).length;
    const raw = polyphonicMeasures(importMidi(DATA()).score);
    const quantized = polyphonicMeasures(importMidi(DATA(), { quantize: { gridTicks: GRID, monophonic: true } }).score);
    assert.ok(raw > 40, `原始导入应当有大量多声部小节（实际 ${raw}）`);
    assert.ok(quantized <= 8, `量化 + 单声部清理后多声部小节应降到个位数（实际 ${quantized}）`);
  });

  it('调号给 -4（4 个降号）时全曲没有临时记号', () => {
    const { score } = importMidi(DATA(), {
      keySignature: -4,
      quantize: { gridTicks: GRID, monophonic: true }
    });
    const notes = eventsOf(score).filter(item => item.event.kind === 'note');
    const accidentals = notes.flatMap(item => item.event.pitches.filter(pitch => pitch.accidental));
    assert.equal(accidentals.length, 0, `不该再有任何 ♯/♭：${accidentals.length}`);
  });
});
