/**
 * 把网友 AI 扒谱的《命运之花》人声单轨 MIDI 转成谱库里的「参考旋律谱」。
 *
 * 定位（重要，别误用）：
 *  - 这是**人声旋律参考**，只有 1 个声部、♩=120、523 音、音域 G3–G#5；
 *  - 它**不是**乐队分轨，也不能替代 `fate-flower-band.anon.json`（那份是 190 BPM 的四乐器整队谱）；
 *  - 与别的乐器合奏时速度对不上，请只用来对照旋律 / 音符。
 *
 * 来源见 MIDI 内注释与 index.json：MidiShow「【调教用】Girls Band Cry 運命の華/命运之花」，
 * 上传者「幻想乡最强baka」，简介写明「人声单轨 / 用 ai 扒的然后修了一下」。
 *
 * 可重复运行：源 MIDI 存在 `scores/fate-flower-melody/`，产物经 canonical 序列化，
 * 同一输入永远得到同一串字节。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { createConcertScoreFile, deriveScoreStats, serializeScoreFile } from '../app/composables/scoreFile.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SAVED_AT = '2026-12-13T00:00:00.000Z';
const SOURCE = 'MidiShow / 幻想乡最强baka · https://www.midishow.com/zh-tw/midi/202698.html (AI 扒人声单轨)';
const TITLE = '命运之花 · 参考旋律谱（AI 扒人声单轨）';

const midi = new Uint8Array(readFileSync(`${ROOT}scores/fate-flower-melody/fate-flower-melody.mid`));
const { score, stats } = importMidi(midi, { title: TITLE });
score.composer = '永澤和真 / 玉井健二 · 旋律参考（非官方乐队谱）';
score.source = SOURCE;

// 与 build-score-file.mjs 同一口径：统计由 Score 反算，noteCount 取 MIDI note-on 实测值。
const fileStats = { ...deriveScoreStats(score), noteCount: stats.noteOns };
const file = createConcertScoreFile(
  { score, stats: fileStats },
  {
    title: TITLE,
    savedAt: SAVED_AT,
    source: SOURCE,
    summary: `${fileStats.measureCount} bars · ${fileStats.noteCount} notes · ♩=${fileStats.bpm} · vocal melody reference (not band parts)`
  }
);

writeFileSync(`${ROOT}public/scores/fate-flower-melody.anon.json`, serializeScoreFile(file, { indent: 2 }), 'utf8');
console.log(
  `wrote fate-flower-melody.anon.json: ${fileStats.measureCount} bars, ${fileStats.noteCount} notes, ♩=${fileStats.bpm}`
);

// 追加谱库清单条目（已存在则跳过，保证可重复运行）。
const indexPath = `${ROOT}public/scores/index.json`;
const index = JSON.parse(readFileSync(indexPath, 'utf8'));
if (!index.files.some(entry => entry.id === 'fate-flower-melody')) {
  index.files.push({
    id: 'fate-flower-melody',
    title: TITLE,
    kind: 'concert',
    path: '/scores/fate-flower-melody.anon.json',
    summary: '95 bars · 523 notes · ♩=120 · AI-transcribed vocal melody reference (not band parts)',
    composer: '永澤和真 / 玉井健二 · 旋律参考（非官方乐队谱）'
  });
  writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  console.log('added fate-flower-melody to index.json');
}
