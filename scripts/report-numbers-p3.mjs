/** P3 报告用的汇总数字（换谱号 / 符杠 / 踏板 / 拼写）。 */
import { readFileSync } from 'node:fs';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { applyClefMarks, applySpellingMarks } from '../app/composables/import/lyNotation.ts';
import { buildPlaybackPlan } from '../app/composables/audio/scoreScheduler.ts';
import { DEFAULT_LAYOUT, layoutPart, staffStep } from '../app/composables/render/scoreLayout.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const N = JSON.parse(readFileSync(new URL('../app/assets/data/pathetique-notation.json', import.meta.url), 'utf8'));

const score = importMidi(DATA).score;
const clefs = applyClefMarks(score, N.clefs);
const spell = applySpellingMarks(score, N.spellings);

const upSystems = layoutPart(score.parts[0].measures, 'treble', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
const downSystems = layoutPart(score.parts[1].measures, 'bass', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
const allMeasures = [...upSystems, ...downSystems].flatMap((systems) => systems.measures);
const beams = allMeasures.flatMap((measure) => measure.beams);
const firstEight = [...upSystems.slice(0, 4), ...downSystems.slice(0, 4)].flatMap((system) =>
  system.measures.flatMap((measure) => measure.beams),
);

const plan = buildPlaybackPlan(score);
const planDry = buildPlaybackPlan(score, { pedal: { enabled: false } });
const sustained = plan.notes.filter((note) => (note.sustainSec ?? 0) > 0);

const before = importMidi(DATA).score;
const withClefs = importMidi(DATA).score;
applyClefMarks(withClefs, N.clefs);
const count = (s, pred) => {
  let n = 0;
  for (const part of s.parts) {
    for (const m of part.measures) {
      for (const v of m.events) {
        for (const e of v) {
          for (const p of e.pitches) {
            if (pred(staffStep(p.midi, m.clef, m.keySignature, p.spelling))) n += 1;
          }
        }
      }
    }
  }
  return n;
};
const far = (step) => step < -2 || step > 10;
const absurd = (step) => step < -8 || step > 18;

console.log(
  JSON.stringify(
    {
      clefs: { total: N.clefCount, counts: N.clefCounts, applied: clefs, glyphs: allMeasures.reduce((s, m) => s + m.clefGlyphs.length, 0) },
      ledger: { farBefore: count(before, far), farAfter: count(withClefs, far), absurdBefore: count(before, absurd), absurdAfter: count(withClefs, absurd) },
      beams: { total: beams.length, firstEight: firstEight.length, withSecondBeam: beams.filter((b) => b.flags >= 2).length, groups3: beams.filter((b) => b.events.length === 3).length },
      pedal: { notes: plan.notes.length, sustained: sustained.length, maxSustain: Math.max(...sustained.map((n) => n.sustainSec)), drySustained: planDry.notes.filter((n) => (n.sustainSec ?? 0) > 0).length },
      spelling: { groups: N.spellings.length, notes: N.spellingCount, ...spell },
    },
    null,
    1,
  ),
);
