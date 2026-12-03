/**
 * 由 `.ly` 重新生成内置《悲怆》第三乐章谱文件（`public/scores/pathetique-op13-m3.anon.json`）。
 *
 * 与旧的 `build-score-file.mjs`（MIDI → Score）的区别：
 *  - 音符、时值、**三连音编号、连音线、延音线、装饰音、断奏/延长记号**全部来自 `.ly`；
 *    MIDI 只能表达音高与时间，`inferTuplet` 那种「按时值反推三连音」会把普通八分
 *    音符全标成三连音（实测 1872/2503）。
 *  - 谱号仍用 `pathetique-notation.json` 的 22 条记录合并（与页面运行时同一条路径）。
 *  - 力度：`.ly` 抽出的 70 条记号 → 力度曲线 → 写进每个事件的 velocity。
 *
 * 用法：
 *   node scripts/build-pathetique-from-ly.mjs
 *   SCORE_FILE_SAVED_AT=$(date -Iseconds) node scripts/build-pathetique-from-ly.mjs
 *
 * 默认时间戳固定，产物可重复（便于 review 与 diff）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseLy } from '../app/composables/import/lyParser.ts';
import { applyClefMarks } from '../app/composables/import/lyNotation.ts';
import { createDynamicShape } from '../app/composables/dynamics.ts';
import { createConcertScoreFile, deriveScoreStats, serializeScoreFile } from '../app/composables/scoreFile.ts';
import { readMidiNotes, snapPitchesToMidi } from './lib/read-midi-notes.mjs';

const LY_URL = new URL('../scores/pathetique-op13-m3/pathetique-3.ly', import.meta.url);
const MIDI_URL = new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url);
const OUT_URL = new URL('../public/scores/pathetique-op13-m3.anon.json', import.meta.url);
const SAVED_AT = process.env.SCORE_FILE_SAVED_AT ?? '2026-12-03T00:00:00.000Z';

const source = readFileSync(LY_URL, 'utf8');
const parsed = parseLy(source);
const { score, dynamics, clefs, stats } = parsed;

// `\relative` 的八度推断在少数和弦上会差八度：用 LilyPond 导出的 MIDI 按音级对齐
const midiNotes = readMidiNotes(new Uint8Array(readFileSync(MIDI_URL))).notes;
const snap = snapPitchesToMidi(score, midiNotes);

const clefStats = applyClefMarks(score, clefs);

// 力度曲线：和页面运行时（score.vue → createDynamicShape）同一套算法
const measureStartTicks = [];
let tick = 0;
for (const measure of score.parts[0].measures) {
  measureStartTicks.push(tick);
  tick += measure.lengthTicks;
}
const shape = createDynamicShape(dynamics.marks, {
  ticksPerQuarter: score.ticksPerQuarter,
  measureStartTicks
});

for (const part of score.parts) {
  for (const measure of part.measures) {
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind !== 'note') continue;
        event.velocity = Math.max(1, Math.min(127, Math.round(shape.velocityFor(event.onset))));
      }
    }
  }
}

const derived = deriveScoreStats(score);
const file = createConcertScoreFile(
  { score, stats: derived, dynamics },
  {
    title: score.title,
    savedAt: SAVED_AT,
    source: 'scores/pathetique-op13-m3/pathetique-3.ly',
    summary: `${derived.measureCount} bars · ${derived.noteCount} notes · ♩=${derived.bpm}`
  }
);

const text = serializeScoreFile(file, { indent: 0 });
writeFileSync(OUT_URL, text);

// ---- 自检：全部打印出来，构建失败一眼可见 ----
const checks = [];
checks.push(`measures up=${stats.measureCounts.up} down=${stats.measureCounts.down}`);
checks.push(`events=${stats.noteEvents} pitches=${stats.pitchCount} accidentals=${stats.accidentals}`);
checks.push(`midi-snap: ${snap.snapped} pitches corrected, ${snap.missed} not matched`);
checks.push(`tuplets groups=${stats.tupletGroups} events=${stats.tupletEvents}`);
checks.push(
  `slurs=${stats.slurStarts}/${stats.slurEnds} ties=${stats.ties} grace=${stats.graceGroups}x${stats.graceNotes}`
);
checks.push(`dynamics=${stats.dynamics} clefs=${clefStats.applied} (missed ${clefStats.missed})`);
checks.push(`articulations=${JSON.stringify(stats.articulations)}`);
checks.push(`warnings=${stats.warnings.length} measureIssues=${stats.measureIssues.length}`);
if (stats.warnings.length) checks.push(`  warnings: ${stats.warnings.slice(0, 5).join(' | ')}`);
if (stats.measureIssues.length) checks.push(`  issues: ${stats.measureIssues.slice(0, 5).join(' | ')}`);
checks.push(`stats: ${JSON.stringify(derived)}`);
checks.push(`written ${Buffer.byteLength(text)} bytes -> ${OUT_URL.pathname}`);
console.log(checks.join('\n'));

const hardFailures = [];
if (stats.measureCounts.up !== 211 || stats.measureCounts.down !== 211) hardFailures.push('小节数不是 211');
if (stats.tupletGroups !== 63) hardFailures.push(`三连音组数 ${stats.tupletGroups} != 63`);
if (stats.slurStarts !== stats.slurEnds) hardFailures.push('连音线起点/终点不成对');
if (stats.graceGroups !== 18) hardFailures.push(`装饰音组数 ${stats.graceGroups} != 18`);
if (stats.measureIssues.length) hardFailures.push(`小节时值不合拍 ${stats.measureIssues.length} 处`);
if (clefStats.missed) hardFailures.push(`谱号未落位 ${clefStats.missed} 处`);

if (hardFailures.length) {
  console.error('\nFAILED:\n' + hardFailures.map(item => ` - ${item}`).join('\n'));
  process.exitCode = 1;
} else {
  console.log('\nOK: 与 .ly 的结构自检全部通过');
}
