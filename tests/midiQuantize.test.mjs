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
import { measureCount } from '../app/composables/scoreModel.ts';
import {
  detectKeySignature,
  gridTicksFor,
  importTranscribedMidi,
  midiTicksPerQuarter,
  pitchClassWeights
} from '../app/composables/import/transcribedScore.ts';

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

describe('转谱 MIDI 的导入策略（transcribedScore）', () => {
  it('网格跟着 MIDI 自己的 PPQ 走：960 PPQ -> 1/16 = 240 tick', () => {
    assert.equal(midiTicksPerQuarter(DATA()), 960);
    assert.equal(gridTicksFor(DATA()), GRID);
    // 不是合法 MIDI 时兜底 480，网格 120，不会算出 0。
    assert.equal(midiTicksPerQuarter(new Uint8Array(4)), 480);
    assert.equal(gridTicksFor(new Uint8Array(4)), 120);
  });

  it('默认按演奏型数据收拾：量化 + 连奏清理，音符一个不少', () => {
    const result = importTranscribedMidi(DATA());
    assert.equal(result.gridTicks, GRID);
    assert.ok(result.noteCount > 500, `音符数不该被清理吃掉（实际 ${result.noteCount}）`);
    assert.ok(measureCount(result.score) <= measureCount(importMidi(DATA()).score), '量化不该凭空多出小节');
  });

  it('没有调号元事件时按音级分布推断调号：这份人声谱是 4 个降号（f 小调 / A♭ 大调）', () => {
    const weights = pitchClassWeights(importMidi(DATA()).score);
    assert.deepEqual(weights.filter(value => value > 0).length, 7, '这份谱只用 7 个音级，调性应当很明确');
    assert.equal(detectKeySignature(importMidi(DATA()).score), -4);
  });

  it('推断出调号后全曲零临时记号（等价于谱库里那份人工定调的成品）', () => {
    const result = importTranscribedMidi(DATA());
    assert.equal(result.keySignature, -4);
    const accidentals = eventsOf(result.score)
      .filter(item => item.event.kind === 'note')
      .flatMap(item => item.event.pitches.filter(pitch => pitch.accidental));
    assert.equal(accidentals.length, 0, `推断调号后不该还剩临时记号：${accidentals.length}`);
  });

  it('MIDI 自己写了调号时不猜，原样尊重', () => {
    const result = importTranscribedMidi(DATA(), { keySignature: -3 });
    assert.equal(result.keySignature, -3);
  });

  it('关掉连奏清理时保留原延音（供编辑时比较）', () => {
    const polyphonicMeasures = score =>
      score.parts.flatMap(part =>
        part.measures.filter(measure => measure.events.filter(voice => voice.length > 0).length > 1)
      ).length;
    const kept = importTranscribedMidi(DATA(), { keepSustain: true });
    const cleaned = importTranscribedMidi(DATA());
    assert.ok(kept.noteCount > 500 && cleaned.noteCount > 500, '两种策略都不该丢音符');
    assert.ok(
      polyphonicMeasures(cleaned.score) < polyphonicMeasures(kept.score),
      '连奏清理应当减少「一小节多声部」的数量'
    );
  });
});
