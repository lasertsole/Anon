/**
 * 把网友 AI 扒谱的《命运之花》人声单轨 MIDI 转成谱库里的**人声谱**。
 *
 * 定位（重要，别误用）：
 *  - 这是**人声旋律谱**，只有 1 个声部、♩=120、523 音、音域 G3–G#5；
 *  - 它用 `concert` 文件格式 + 清单里的 `instrument: 'vocal'` 标记，库页归入「人声」档；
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
const TITLE = '命运之花 · 人声谱（AI 扒单轨）';

const midi = new Uint8Array(readFileSync(`${ROOT}scores/fate-flower-melody/fate-flower-melody.mid`));
/**
 * 这份 MIDI 是「演奏型」的 AI 扒谱产物，不能直接记谱，必须做两件事：
 *  - 量化：起音/时值吸附到 1/16 网格（原始时值是 307 / 623 tick 这类演奏值），
 *    单声部清理把连奏压住的音尾剪到下一个音起点，否则每小节会被拆成两三个声部；
 *  - 调号：MIDI 里没有 key signature 元事件（读出来是 C 大调），而音级集合
 *    {G♯, A♯, C, C♯, D♯, F, G} 正好是 4 个降号的调（fifths = -4，A♭ 大调 / f 小调），
 *    按 C 大调写会让 205 个音各挂一个 ♯，谱面完全没法看。
 */
const { score } = importMidi(midi, {
  title: TITLE,
  keySignature: -4,
  quantize: { gridTicks: 240, monophonic: true }
});
score.composer = '永澤和真 / 玉井健二 · 旋律参考（非官方乐队谱）';
score.source = SOURCE;

// 与 build-score-file.mjs 同一口径：统计由 Score 反算。
const fileStats = deriveScoreStats(score);
const SUMMARY = `${fileStats.measureCount} bars · ${fileStats.noteCount} notes · ♩=${fileStats.bpm} · AI-transcribed vocal score (single track, not band parts)`;
const file = createConcertScoreFile(
  { score, stats: fileStats },
  {
    title: TITLE,
    savedAt: SAVED_AT,
    source: SOURCE,
    summary: SUMMARY
  }
);

writeFileSync(`${ROOT}public/scores/fate-flower-melody.anon.json`, serializeScoreFile(file, { indent: 2 }), 'utf8');
console.log(
  `wrote fate-flower-melody.anon.json: ${fileStats.measureCount} bars, ${fileStats.noteCount} notes, ♩=${fileStats.bpm}`
);

// 追加 / 更新谱库清单条目（按 id 幂等，保证改标题 / instrument 后可重复生成）。
const indexPath = `${ROOT}public/scores/index.json`;
const index = JSON.parse(readFileSync(indexPath, 'utf8'));
const entry = {
  id: 'fate-flower-melody',
  title: TITLE,
  kind: 'concert',
  instrument: 'vocal',
  path: '/scores/fate-flower-melody.anon.json',
  summary: SUMMARY,
  composer: '永澤和真 / 玉井健二 · 旋律参考（非官方乐队谱）'
};
const existing = index.files.findIndex(item => item.id === entry.id);
if (existing >= 0) index.files[existing] = entry;
else index.files.push(entry);
writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
console.log(`${existing >= 0 ? 'updated' : 'added'} fate-flower-melody in index.json`);
