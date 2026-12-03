/**
 * 《悲怆》第三乐章谱文件的**唯一**构建逻辑（`.ly` + `.mid` → `.anon.json` 文本）。
 *
 * 为什么抽到这里
 * --------------
 * 以前 `scripts/build-pathetique-from-ly.mjs` 把「解析 → 对齐音高 → 谱号 → 力度 →
 * 序列化」全写在脚本顶层，产物固定写到 `public/scores/pathetique-op13-m3.anon.json`。
 * 测试只能读那份**已提交的产物**，于是：
 *   - 产物一旦过期，测试就在验证一个陈旧文件（改了 `.ly` 或解析器，测试照样绿）；
 *   - 想验证「重建出来的真实数字」就得跑脚本，而脚本会改写工作区里的产物。
 *
 * 现在构建逻辑只在这里写一次，脚本和测试都调它：
 *   - `buildPathetiqueScoreFile()` 返回 `{ file, text, stats, derived, snap, clefStats }`，
 *     不碰磁盘；
 *   - `writePathetiqueScoreFile(outPath)` 才落盘，输出路径由调用方给（脚本默认仍是
 *     `public/scores/pathetique-op13-m3.anon.json`，测试给 `os.tmpdir()` 下的临时文件）。
 *
 * 解析器本身（`app/composables/import/lyParser.ts` 等）一行都没有复制。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseLy } from '../../app/composables/import/lyParser.ts';
import { applyClefMarks } from '../../app/composables/import/lyNotation.ts';
import { createDynamicShape } from '../../app/composables/dynamics.ts';
import { createConcertScoreFile, deriveScoreStats, serializeScoreFile } from '../../app/composables/scoreFile.ts';
import { readMidiNotes, snapPitchesToMidi } from './read-midi-notes.mjs';

/** `.ly` 源文件（记谱的权威）。 */
export const LY_URL = new URL('../../scores/pathetique-op13-m3/pathetique-3.ly', import.meta.url);
/** LilyPond 导出的 MIDI（音高的权威，用来纠正 `\relative` 的八度推断）。 */
export const MIDI_URL = new URL('../../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url);
/** 脚本的默认产物路径（测试**不要**用这个，用临时目录）。 */
export const DEFAULT_OUT_URL = new URL('../../public/scores/pathetique-op13-m3.anon.json', import.meta.url);
/** 默认时间戳固定，产物可重复（便于 review 与 diff）。 */
export const DEFAULT_SAVED_AT = '2026-12-03T00:00:00.000Z';

/**
 * 从 `.ly` + `.mid` 重建谱文件（纯内存，不写盘）。
 *
 * @param {object} [options]
 * @param {string} [options.savedAt] 写进文件的 `savedAt`（默认固定值，产物可重复）。
 * @returns {{file: object, text: string, stats: object, derived: object, snap: object, clefStats: object}}
 */
export function buildPathetiqueScoreFile({ savedAt = DEFAULT_SAVED_AT } = {}) {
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
      savedAt,
      source: 'scores/pathetique-op13-m3/pathetique-3.ly',
      summary: `${derived.measureCount} bars · ${derived.noteCount} notes · ♩=${derived.bpm}`
    }
  );

  return { file, text: serializeScoreFile(file, { indent: 0 }), stats, derived, snap, clefStats };
}

/**
 * 重建并落盘。
 *
 * @param {URL|string} [outUrl] 输出路径；默认仍是 `public/scores/pathetique-op13-m3.anon.json`。
 * @param {object} [options] 透传给 {@link buildPathetiqueScoreFile}。
 * @returns {ReturnType<typeof buildPathetiqueScoreFile> & {outUrl: URL|string}}
 */
export function writePathetiqueScoreFile(outUrl = DEFAULT_OUT_URL, options = {}) {
  const built = buildPathetiqueScoreFile(options);
  writeFileSync(outUrl, built.text);
  return { ...built, outUrl };
}
