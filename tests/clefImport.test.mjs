/**
 * 换谱号（P0）：`.ly` 的 22 处 \clef 要落到小节上，并让音符按新谱号算纵向位置。
 *
 * 真值来源：`scores/pathetique-op13-m3/tools/extract_notation.py`
 * （右手 5 处 / 左手 17 处，与 `grep '\clef' pathetique-3.ly` 的 22 行一致）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { applyClefMarks } from '../app/composables/import/lyNotation.ts';
import { clefAtTick, layoutPart, staffStep } from '../app/composables/render/scoreLayout.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const NOTATION = JSON.parse(
  readFileSync(new URL('../app/assets/data/pathetique-notation.json', import.meta.url), 'utf8')
);
/**
 * MIDI 只解析一次。`applyClefMarks` 会就地改写 Score，而这里的每个用例都需要一份
 * 独立的乐谱，所以解析一次后用 structuredClone 复制；避免同一用例里重复 importMidi
 * （每次都要重解 210 小节）带来的无谓开销。
 */
const IMPORTED_SCORE = importMidi(DATA).score;
const freshScore = () => structuredClone(IMPORTED_SCORE);

/** 统计某声部若干小节的步进范围。 */
function stepRange(score, partId, from, to) {
  const part = score.parts.find(item => item.id === partId);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const measure of part.measures.slice(from - 1, to)) {
    for (const voice of measure.events) {
      for (const event of voice) {
        for (const pitch of event.pitches) {
          const clef = clefAtTick(measure, event.offset, measure.clef);
          const step = staffStep(pitch.midi, clef, measure.keySignature, pitch.spelling);
          min = Math.min(min, step);
          max = Math.max(max, step);
        }
      }
    }
  }
  return { min, max };
}

describe('换谱号数据（.ly -> JSON）', () => {
  it('共 22 处：右手 5 / 左手 17', () => {
    assert.equal(NOTATION.clefCount, 22);
    assert.deepEqual(NOTATION.clefCounts, { up: 5, down: 17 });
    assert.equal(NOTATION.clefs.length, 22);
  });

  it('每处都落在合法小节内（1..210）且谱号只有 treble / bass', () => {
    for (const mark of NOTATION.clefs) {
      assert.ok(mark.measure >= 1 && mark.measure <= 210, `小节号越界 ${mark.measure}`);
      assert.ok(mark.offset >= 0 && mark.offset < 4.0001, `偏移越界 ${mark.offset}`);
      assert.ok(['treble', 'bass'].includes(mark.clef));
    }
  });

  it('关键位置正确（含小节中途换谱号）', () => {
    const at = (part, measure) => NOTATION.clefs.find(mark => mark.part === part && mark.measure === measure);
    // 右手 m105 起换低音谱号（.ly 里写在第 104 小节的 `|` 之前）
    assert.deepEqual([at('up', 105).clef, at('up', 105).offset], ['bass', 0]);
    assert.deepEqual([at('up', 109).clef, at('up', 109).offset], ['treble', 0]);
    // 左手：m34 小节内第 1 拍、m99 小节内第 2.5 拍换谱号
    assert.deepEqual([at('down', 34).clef, at('down', 34).offset], ['treble', 1]);
    assert.deepEqual([at('down', 99).clef, at('down', 99).offset], ['treble', 2.5]);
  });
});

describe('把谱号合并进 Score', () => {
  const score = freshScore();
  const stats = applyClefMarks(score, NOTATION.clefs);

  it('22 处全部落到小节上，没有丢的', () => {
    assert.equal(stats.applied, 22);
    assert.equal(stats.missed, 0);
    // 15 处落在小节起点（含两处行首声明），7 处在小节中途
    assert.equal(stats.measureChanges, 15);
    assert.equal(stats.midMeasureChanges, 7);
  });

  it('Measures 的 clef 跟着换（右手 m105 = bass；左手 m34 是「小节中途」换）', () => {
    const up = score.parts.find(part => part.id === 'up');
    const down = score.parts.find(part => part.id === 'down');
    assert.equal(up.measures[104].clef, 'bass');
    assert.equal(up.measures[108].clef, 'treble');
    // 左手的 m34 是「小节内第 1 拍」换谱号：小节起点仍是 bass，变化在 clefChange
    assert.equal(down.measures[33].clef, 'bass');
    assert.equal(down.measures[33].clefChange.clef, 'treble');
    assert.equal(down.measures[33].clefChange.offset, 384);
    assert.equal(down.measures[37].clef, 'bass');
  });

  it('小节中途换谱号写进 clefChange，且该 tick 之后才生效', () => {
    const down = score.parts.find(part => part.id === 'down');
    const measure = down.measures[98]; // m99
    assert.ok(measure.clefChange, 'm99 应该有中途换谱号');
    assert.equal(measure.clefChange.clef, 'treble');
    assert.equal(measure.clefChange.offset, 960); // 2.5 拍 × 384
    assert.equal(clefAtTick(measure, 0, measure.clef), 'bass');
    assert.equal(clefAtTick(measure, 959, measure.clef), 'bass');
    assert.equal(clefAtTick(measure, 960, measure.clef), 'treble');
  });
});

describe('纵向位置：换谱号后不再是一堆荒谬的加线', () => {
  it('左手 m34-37：从 3 条上加线回到谱表内', () => {
    const before = freshScore();
    const after = freshScore();
    applyClefMarks(after, NOTATION.clefs);
    const b = stepRange(before, 'down', 34, 37);
    const a = stepRange(after, 'down', 34, 37);
    assert.ok(b.max >= 14, `未换谱号时应有 14 步以上的上加线，实测 ${b.max}`);
    assert.ok(a.max <= 6, `换谱号后最高不应超过 6 步（1 条上加线内），实测 ${a.max}`);
    assert.ok(a.min >= -4);
  });

  it('左手 m99-101 的「荒谬音」（步进 22）回落到 15 以内', () => {
    const before = freshScore();
    const after = freshScore();
    applyClefMarks(after, NOTATION.clefs);
    assert.ok(stepRange(before, 'down', 99, 101).max >= 20);
    assert.ok(stepRange(after, 'down', 99, 101).max <= 15);
  });

  it('全曲「荒谬加线」的数量下降（< -8 或 > 18 的步进）', () => {
    const countAbsurd = score => {
      let count = 0;
      for (const part of score.parts) {
        for (const measure of part.measures) {
          for (const voice of measure.events) {
            for (const event of voice) {
              for (const pitch of event.pitches) {
                const step = staffStep(pitch.midi, measure.clef, measure.keySignature, pitch.spelling);
                if (step < -8 || step > 18) count += 1;
              }
            }
          }
        }
      }
      return count;
    };
    const before = freshScore();
    const after = freshScore();
    applyClefMarks(after, NOTATION.clefs);
    assert.ok(countAbsurd(after) < countAbsurd(before), `${countAbsurd(after)} 不小于 ${countAbsurd(before)}`);
  });
});

describe('排版：谱号图形的锚点', () => {
  it('换谱号处产出谱号图形，系统行首用本系统实际谱号', () => {
    const score = freshScore();
    applyClefMarks(score, NOTATION.clefs);
    const up = score.parts.find(part => part.id === 'up');
    const systems = layoutPart(up.measures, 'treble', -3, undefined, 384);
    const glyphs = systems.flatMap(system => system.measures.flatMap(measure => measure.clefGlyphs));
    assert.ok(glyphs.length > 0, '应该至少有一个换谱号图形');
    assert.ok(glyphs.length <= 5, `右手的 5 处谱号最多产生 5 个图形，实测 ${glyphs.length}`);
    const m105 = systems.flatMap(system => system.measures).find(measure => measure.index === 104);
    assert.ok(m105 && m105.clefAtStart === 'bass');
    const firstBass = systems.find(system => system.clefs.upper === 'bass');
    assert.ok(firstBass, '应该有系统以低音谱号开头（右手换谱号后）');
  });
});
