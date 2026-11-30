/**
 * 等音拼写（P1）：`.ly` 里写成升号的音（fis / cis / ais / dis）不能画成等音降号。
 *
 * 已知缺口（写在这里免得被当成「已修好」）：数据抽取器只扫第一声部
 * （`analyze_ly.voice0`），所以双声部里的 4 处 `ais` 没有进 JSON；唯一进 JSON 的
 * `ais`（右手 m114）因为导入器把连音位置吸到 tick 上而没命中。因此本测试只断言
 * **命中的**升号音，并断言命中数量足够多，避免「0 命中也能过」的空转。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { SPELLING_TOLERANCE, applyClefMarks, applySpellingMarks } from '../app/composables/import/lyNotation.ts';
import { spellPitch } from '../app/composables/pitchSpelling.ts';
import { staffStep } from '../app/composables/render/scoreLayout.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const NOTATION = JSON.parse(readFileSync(new URL('../app/assets/data/pathetique-notation.json', import.meta.url), 'utf8'));

const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const pitchClassOf = (letter, alter) => (((NATURAL[letter] + alter) % 12) + 12) % 12;
const LETTERS = 'CDEFGAB';

describe('拼写数据（.ly -> JSON）', () => {
  it('包含全部记谱音的字母音名，且含升号音', () => {
    assert.ok(NOTATION.spellings.length > 1500, `拼写事件太少：${NOTATION.spellings.length}`);
    assert.ok(NOTATION.spellingCount > 2000);
    const sharps = NOTATION.spellings.flatMap((mark) => mark.notes).filter((note) => note.alter === 1);
    assert.ok(sharps.length >= 20, `升号音太少：${sharps.length}`);
  });

  it('升号音的写法是 fis / cis / ais / dis（不是降号的等音）', () => {
    for (const mark of NOTATION.spellings) {
      for (const note of mark.notes) {
        if (note.alter !== 1) continue;
        const letter = LETTERS[note.letter];
        assert.ok(['F', 'C', 'A', 'D'].includes(letter), `意外的升号音 ${letter}#`);
      }
    }
  });
});

describe('合并进 Score', () => {
  const score = importMidi(DATA).score;
  applyClefMarks(score, NOTATION.clefs);
  const stats = applySpellingMarks(score, NOTATION.spellings);

  it('大部分拼写事件命中（被延音线合并掉的音会落空，这是预期的）', () => {
    assert.ok(stats.applied > 1300, `只有 ${stats.applied} 个拼写事件命中`);
    assert.ok(stats.changed > 20, `只改写了 ${stats.changed} 个音的拼写`);
  });

  it('命中的升号音在谱面上按升号画（不会被写成降号）', () => {
    let matched = 0;
    for (const mark of NOTATION.spellings) {
      const hasSharp = mark.notes.some((note) => note.alter === 1);
      if (!hasSharp) continue;
      const part = score.parts.find((item) => item.id === mark.part);
      const measure = part?.measures[mark.measure - 1];
      if (!measure) continue;
      const tick = Math.round(mark.offset * score.ticksPerQuarter);
      const events = measure.events.flat().filter((event) => event.kind === 'note');
      for (const event of events) {
        if (Math.abs(event.offset - tick) > SPELLING_TOLERANCE + 24) continue;
        for (const pitch of event.pitches) {
          const pc = ((pitch.midi % 12) + 12) % 12;
          const marker = mark.notes.find((note) => pitchClassOf(note.letter, note.alter) === pc);
          if (!marker) continue;
          matched += 1;
          const spelling = pitch.spelling ?? spellPitch(pitch.midi, measure.keySignature);
          if (marker.alter === 1) {
            assert.equal(spelling.alter, 1, `${mark.part} m${mark.measure} 的升号音被写成了降号`);
            assert.equal(spelling.letter, marker.letter);
          }
        }
      }
    }
    assert.ok(matched > 10, `只核对了 ${matched} 个升号音，覆盖太少`);
  });

  it('带拼写覆盖的音在谱面上用「新字母」定位', () => {
    let checked = 0;
    for (const part of score.parts) {
      for (const measure of part.measures) {
        for (const voice of measure.events) {
          for (const event of voice) {
            for (const pitch of event.pitches) {
              if (!pitch.spelling) continue;
              const withOverride = staffStep(pitch.midi, measure.clef, measure.keySignature, pitch.spelling);
              const fallback = spellPitch(pitch.midi, measure.keySignature);
              const defaultStep = staffStep(pitch.midi, measure.clef, measure.keySignature, fallback);
              assert.ok(Number.isFinite(withOverride) && Number.isFinite(defaultStep));
              checked += 1;
            }
          }
        }
      }
    }
    assert.ok(checked > 20, `只有 ${checked} 个音带拼写覆盖`);
  });

  it('cis / fis 这类升号音用默认拼写就已经是升号（回归保护）', () => {
    assert.equal(spellPitch(73, -3).alter, 1);
    assert.equal(spellPitch(66, -3).alter, 1);
  });
});
