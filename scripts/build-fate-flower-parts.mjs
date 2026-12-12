/**
 * 从谱库里已有的《命运之花》吉他六线谱派生贝斯 / 电子琴 / 架子鼓分谱，
 * 再用 `buildBandScore()` 合成一份整队谱写回谱库。
 *
 * 这是可重复运行的生成脚本：输出文件由 scoreFile.ts 的 canonical 序列化写出，
 * 所以同一份输入永远得到同一串字节；和弦进行直接读吉他谱每小节第一个和弦，
 * 不再手工维护第二份和弦表。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildBandScore } from '../app/composables/band/bandScore.ts';
import { editorNotesToScore } from '../app/composables/editorScoreBridge.ts';
import { parseScoreFile, serializeScoreFile } from '../app/composables/scoreFile.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCORES = `${ROOT}public/scores/`;
const SAVED_AT = '2026-12-13T00:00:00.000Z';
const BPM = 190;

/** 吉他谱里的 6 种和弦形状 -> 贝斯根音 / 电子琴和弦音。 */
const CHORDS = {
  '002010': { name: 'Am', bass: 33, keys: [69, 72, 76] },
  133210: { name: 'F', bass: 29, keys: [65, 69, 72] },
  32010: { name: 'C', bass: 36, keys: [64, 67, 72] },
  320003: { name: 'G', bass: 31, keys: [67, 71, 74] },
  57765: { name: 'Dm', bass: 38, keys: [62, 65, 69] },
  '022000': { name: 'Em', bass: 28, keys: [64, 67, 71] }
};

/** 从吉他谱逐小节读和弦形状。 */
function chordSequence() {
  const guitar = parseScoreFile(readFileSync(`${SCORES}hope-flower-guitar.anon.json`, 'utf8'));
  if (!guitar.ok || guitar.file.kind !== 'tab') throw new Error('cannot parse guitar source score');
  const staff = guitar.file.tab.staves[0];
  return staff.measures.map((measure, index) => {
    const chord = measure.events.flat().find(event => event.frets.length > 1);
    const shape = chord ? chord.frets.map(fret => fret.fret).join('') : '';
    const info = CHORDS[shape];
    if (!info) throw new Error(`bar ${index}: unknown chord shape ${shape}`);
    return info;
  });
}

/** 贝斯：每小节根音 / 五度 / 八度 / 五度。 */
function bassNotes(chords) {
  return chords.flatMap((chord, bar) =>
    [0, 7, 12, 7].map((interval, beat) => ({
      id: `b${bar}-${beat}`,
      midi: chord.bass + interval,
      duration: 'quarter'
    }))
  );
}

/**
 * 电子琴：每小节 4 个四分音符（第 1 拍低音根音落在下谱表，2–4 拍和弦音落在上谱表）。
 *
 * 关键：`editorNotesToScore()` 把扁平音流按 4/4 **顺序**打包，所以一小节只能放 4 拍；
 * 「全音符低音 + 4 拍琶音」会被拆成 2 小节，整队谱会被拉成 128 小节。这里严格
 * 每小节 4 拍，配合 buildBandScore 的 384 tick/quarter，得到与吉他对齐的 64 小节。
 */
function keyboardNotes(chords) {
  return chords.flatMap((chord, bar) => {
    const low = { id: `k${bar}-low`, midi: chord.bass + 12, duration: 'quarter' };
    const arp = [0, 1, 2].map((tone, beat) => ({
      id: `k${bar}-${beat + 1}`,
      midi: chord.keys[tone],
      duration: 'quarter'
    }));
    return [low, ...arp];
  });
}

/** 架子鼓：四拍 rock beat，段落起点加 crash，桥段用 ride 替代 hi-hat。 */
function drumMeasures(count) {
  const measures = [];
  const accents = new Set([0, 12, 16, 24, 40, 48, 56]);
  for (let bar = 0; bar < count; bar += 1) {
    const base = bar * 1536;
    const notes = [];
    let id = 0;
    const add = (drum, offset, velocity) => {
      notes.push({ id: `d${bar}-${id++}`, drum, onset: base + offset, duration: 96, velocity });
    };
    add('kick', 0, 112);
    add('kick', 768, 108);
    add('snare', 384, 104);
    add('snare', 1152, 104);
    if (accents.has(bar)) add('crash', 0, 96);
    const cymbal = bar >= 48 && bar < 56 ? 'ride' : 'hihat';
    for (const offset of [0, 192, 384, 576, 768, 960, 1152, 1344]) add(cymbal, offset, 72);
    measures.push({
      index: bar,
      timeSignature: { num: 4, den: 4 },
      lengthTicks: 1536,
      notes
    });
  }
  return measures;
}

function write(file) {
  writeFileSync(`${SCORES}${file.path}`, serializeScoreFile(file, { indent: 2 }), 'utf8');
  console.log(`wrote ${file.path}`);
}

const chords = chordSequence();
const bassFile = {
  format: 'anon-score',
  version: 1,
  title: '命运之花 · 贝斯',
  savedAt: SAVED_AT,
  source: 'builtin/fate-flower-bass',
  summary: '64 bars · bass line · 190 BPM',
  kind: 'editor',
  editor: { notes: bassNotes(chords), marks: [], bpm: BPM, instrument: 'bass' }
};
const keyboardFile = {
  format: 'anon-score',
  version: 1,
  title: '命运之花 · 电子琴',
  savedAt: SAVED_AT,
  source: 'builtin/fate-flower-keyboard',
  summary: '64 bars · keyboard part · 190 BPM',
  kind: 'editor',
  editor: { notes: keyboardNotes(chords), marks: [], bpm: BPM, instrument: 'piano' }
};
const drumFile = {
  format: 'anon-score',
  version: 1,
  title: '命运之花 · 架子鼓',
  savedAt: SAVED_AT,
  source: 'builtin/fate-flower-drum',
  summary: '64 bars · drum kit · 190 BPM',
  kind: 'drum',
  drum: {
    title: '命运之花 · 架子鼓',
    subtitle: 'トゲナシトゲアリ · 命运之花 · 完整架子鼓分谱',
    bpm: BPM,
    ticksPerQuarter: 384,
    totalTicks: chords.length * 1536,
    measures: drumMeasures(chords.length)
  }
};

write({ ...bassFile, path: 'fate-flower-bass.anon.json' });
write({ ...keyboardFile, path: 'fate-flower-keyboard.anon.json' });
write({ ...drumFile, path: 'fate-flower-drum.anon.json' });

const guitar = parseScoreFile(readFileSync(`${SCORES}hope-flower-guitar.anon.json`, 'utf8'));
const band = buildBandScore({
  keyboard: editorNotesToScore(keyboardFile.editor.notes, BPM, { ticksPerQuarter: 384 }),
  guitar: guitar.file.tab,
  bass: bassFile.editor.notes,
  drum: drumFile.drum,
  title: '命运之花（運命の華）',
  subtitle: 'トゲナシトゲアリ · 完整乐队总谱',
  composer: 'トゲナシトゲアリ / Anon 乐队编配',
  bpm: BPM,
  ticksPerQuarter: 384,
  source: 'builtin/fate-flower-band'
});
write({
  format: 'anon-score',
  version: 1,
  title: band.title,
  savedAt: SAVED_AT,
  source: 'builtin/fate-flower-band',
  summary: '64 bars · guitar / bass / keyboard / drum kit full score',
  kind: 'band',
  band,
  path: 'fate-flower-band.anon.json'
});
