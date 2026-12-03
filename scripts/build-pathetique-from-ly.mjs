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
 * 构建逻辑本身在 `scripts/lib/build-pathetique.mjs`（测试也调它，见
 * `tests/lib/pathetiqueFixture.mjs`），这里只负责「落盘 + 自检打印」。
 *
 * 用法：
 *   node scripts/build-pathetique-from-ly.mjs
 *   SCORE_FILE_SAVED_AT=$(date -Iseconds) node scripts/build-pathetique-from-ly.mjs
 *   node scripts/build-pathetique-from-ly.mjs --out /tmp/x.anon.json   # 可选：换输出路径
 *
 * 默认时间戳固定，产物可重复（便于 review 与 diff）。
 */
import { DEFAULT_OUT_URL, DEFAULT_SAVED_AT, writePathetiqueScoreFile } from './lib/build-pathetique.mjs';

/** `--out <path>` 覆盖输出路径（默认仍是 public/scores/ 下的产物）。 */
function resolveOutUrl(argv) {
  const index = argv.indexOf('--out');
  if (index === -1) return DEFAULT_OUT_URL;
  const value = argv[index + 1];
  if (!value) throw new Error('--out 需要一个路径参数');
  return value;
}

const OUT_URL = resolveOutUrl(process.argv.slice(2));
const SAVED_AT = process.env.SCORE_FILE_SAVED_AT ?? DEFAULT_SAVED_AT;

const { text, stats, derived, snap, clefStats } = writePathetiqueScoreFile(OUT_URL, { savedAt: SAVED_AT });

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
checks.push(`written ${Buffer.byteLength(text)} bytes -> ${OUT_URL}`);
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
