/** 汇总报告需要的验证数字（不参与构建 / 测试，可重复运行）。 */
import { readFileSync } from 'node:fs';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { applyNotations } from '../app/composables/import/articulations.ts';
import { buildPlaybackPlan } from '../app/composables/audio/scoreScheduler.ts';
import { createDynamicShape, countDynamicMarks, LEVEL_VELOCITY } from '../app/composables/dynamics.ts';
import { measureTimings, totalSeconds } from '../app/composables/scoreTimeline.ts';
import { countPitches, maxChordSize, measureCount } from '../app/composables/scoreModel.ts';
import { DEFAULT_LAYOUT, layoutScore } from '../app/composables/render/scoreLayout.ts';
import { pianoEnvelopePeak } from '../app/composables/audio/pianoVoice.ts';

const midi = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const { score, stats } = importMidi(midi);
const notationFile = JSON.parse(
  readFileSync(new URL('../app/assets/data/pathetique-dynamics.json', import.meta.url), 'utf8'),
);
const merge = applyNotations(score, notationFile.notations);

const starts = [];
let tick = 0;
for (const measure of score.parts[0].measures) {
  starts.push(tick);
  tick += measure.lengthTicks;
}
const shape = createDynamicShape(notationFile.marks, { ticksPerQuarter: 384, measureStartTicks: starts });
const plan = buildPlaybackPlan(score, {
  velocityAt: (measureIndex, offset) => shape.velocityFor(starts[measureIndex] + offset),
});
const slice = buildPlaybackPlan(score, { measureRange: { from: 1, to: 8 } });

const voiceHistogram = new Map();
for (const part of score.parts) {
  for (const measure of part.measures) {
    voiceHistogram.set(measure.events.length, (voiceHistogram.get(measure.events.length) ?? 0) + 1);
  }
}

const layout = layoutScore(score, DEFAULT_LAYOUT);
const velocities = plan.notes.map((note) => note.velocity);

console.log(
  JSON.stringify(
    {
      import: stats,
      pitches: countPitches(score),
      measureCount: measureCount(score),
      maxChord: maxChordSize(score),
      voiceHistogram: [...voiceHistogram.entries()].sort((a, b) => a[0] - b[0]),
      durationSec: totalSeconds(score),
      lastMeasure: measureTimings(score).at(-1),
      notations: merge,
      dynamicsMarks: countDynamicMarks(notationFile),
      dynamicCounts: notationFile.counts,
      articulationCounts: notationFile.articulationCounts,
      plan: {
        notes: plan.noteCount,
        durationSec: plan.durationSec,
        velocityMin: Math.min(...velocities),
        velocityMax: Math.max(...velocities),
        eightMeasuresSec: slice.durationSec,
      },
      peaks: {
        pp: pianoEnvelopePeak(LEVEL_VELOCITY.pp).toFixed(4),
        p: pianoEnvelopePeak(LEVEL_VELOCITY.p).toFixed(4),
        f: pianoEnvelopePeak(LEVEL_VELOCITY.f).toFixed(4),
        ff: pianoEnvelopePeak(LEVEL_VELOCITY.ff).toFixed(4),
        ratioPtoFF: (pianoEnvelopePeak(LEVEL_VELOCITY.p) / pianoEnvelopePeak(LEVEL_VELOCITY.ff)).toFixed(3),
      },
      layout: {
        systems: layout.systems.up.length,
        systemHeight: layout.systemHeight,
      },
    },
    null,
    1,
  ),
);
