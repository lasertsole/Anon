/**
 * 生成内置谱文件（`public/scores/*.anon.json`）与文件库清单（`public/scores/index.json`）。
 *
 * 为什么用脚本生成而不是手写：谱文件的真值是 MIDI + `.ly` 抽出来的谱号/拼写/演奏法，
 * 手抄必然出错；这里把「页面运行时做的那条加载链路」原样搬到构建期，产出的是
 * **完整**的《悲怆》Op.13 第三乐章（210 小节 / 2375 音），而不是片段。
 *
 * 与页面加载的唯一差别：力度曲线算出的 velocity 被**写进每个 NoteEvent**，
 * 所以文件自己携带力度，任何人拿到 `.anon.json` 都不必再读 `pathetique-dynamics.json`。
 * 同时把力度记号文件整体塞进 `concert.dynamics`，用于恢复谱面下方的力度记号文本。
 *
 * 用法：
 *   node scripts/build-score-file.mjs        （或 pnpm score-files）
 *   SCORE_FILE_SAVED_AT=$(date -Iseconds) node scripts/build-score-file.mjs
 *
 * 默认时间戳是固定的：脚本可重复运行且产物字节一致（好 review、好进 git）。
 * 需要真实生成时间时用环境变量覆盖。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { applyClefMarks, applySpellingMarks } from '../app/composables/import/lyNotation.ts';
import { applyNotations } from '../app/composables/import/articulations.ts';
import { createDynamicShape } from '../app/composables/dynamics.ts';
import { createSampleMelody } from '../app/composables/score.ts';
import { measureStartTicks } from '../app/composables/scoreModel.ts';
import { buildPlaybackPlan } from '../app/composables/audio/playbackPlan.ts';
import { DEFAULT_LAYOUT, layoutPart } from '../app/composables/render/scoreLayout.ts';
import {
  SCORE_INDEX_FORMAT,
  SCORE_INDEX_VERSION,
  createConcertScoreFile,
  createEditorScoreFile,
  deriveScoreStats,
  serializeScoreFile
} from '../app/composables/scoreFile.ts';

const SAVED_AT = process.env.SCORE_FILE_SAVED_AT ?? '2026-11-30T00:00:00.000Z';
const MIDI_URL = new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url);
const OUT_DIR = new URL('../public/scores/', import.meta.url);
const CONCERT_URL = new URL('pathetique-op13-m3.anon.json', OUT_DIR);
const EDITOR_URL = new URL('sample-melody.anon.json', OUT_DIR);
const INDEX_URL = new URL('index.json', OUT_DIR);

/** 读 JSON 资产。 */
function readJson(url) {
  return JSON.parse(readFileSync(url, 'utf8'));
}

/** 写文件（自动建目录），返回字节数。 */
function writeText(url, text) {
  mkdirSync(dirname(url.pathname), { recursive: true });
  writeFileSync(url, text);
  return Buffer.byteLength(text);
}

// ---------------------------------------------------------------------------
// 1) 《悲怆》Op.13 III：与页面同一条加载链路
// ---------------------------------------------------------------------------

const dynamicsFile = readJson(new URL('../app/assets/data/pathetique-dynamics.json', import.meta.url));
const notationFile = readJson(new URL('../app/assets/data/pathetique-notation.json', import.meta.url));

const { score, stats: importStats } = importMidi(new Uint8Array(readFileSync(MIDI_URL)), {
  title: 'Pathétique Op.13 · III'
});
score.composer = 'Ludwig van Beethoven';
score.source = 'scores/pathetique-op13-m3/pathetique-3.mid';

applyClefMarks(score, notationFile.clefs ?? []);
applySpellingMarks(score, notationFile.spellings ?? []);
applyNotations(score, dynamicsFile.notations ?? []);

const starts = measureStartTicks(score);
const shape = createDynamicShape(dynamicsFile.marks, {
  ticksPerQuarter: score.ticksPerQuarter,
  measureStartTicks: starts
});

// 力度写进事件本身：0-127 整数，休止符不写。
let velocityNotes = 0;
let velocityMin = Number.POSITIVE_INFINITY;
let velocityMax = 0;
for (const part of score.parts) {
  for (const measure of part.measures) {
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind !== 'note') continue;
        const velocity = Math.max(1, Math.min(127, Math.round(shape.velocityFor(event.onset))));
        event.velocity = velocity;
        velocityNotes += 1;
        velocityMin = Math.min(velocityMin, velocity);
        velocityMax = Math.max(velocityMax, velocity);
      }
    }
  }
}

// 谱文件里记的统计：noteCount 用导入器实测的 MIDI note-on 数（2375），
// 其余（小节数 / 音高总数 / 装饰音 / 延音线段 / 最大和弦）由 Score 反算，两者互相交叉校验。
const fileStats = { ...deriveScoreStats(score), noteCount: importStats.noteOns };
const bars = fileStats.measureCount;
const bpm = fileStats.bpm;
const noteEvents = fileStats.noteCount;

// 播放计划只用来核对「文件里的力度真的能被播放器用上」（这里不传 velocityAt）。
const plan = buildPlaybackPlan(score);
const plannedVelocities = new Set(plan.notes.map(note => note.velocity));

const concertFile = createConcertScoreFile(
  {
    score,
    stats: fileStats,
    dynamics: {
      source: dynamicsFile.source,
      count: dynamicsFile.marks.length,
      counts: dynamicsFile.counts ?? {},
      marks: dynamicsFile.marks
    }
  },
  {
    title: 'Pathétique Op.13 · III',
    savedAt: SAVED_AT,
    source: 'scores/pathetique-op13-m3/pathetique-3.mid',
    summary: `${bars} bars · ${noteEvents} notes · ♩=${bpm}`
  }
);
const concertBytes = writeText(CONCERT_URL, serializeScoreFile(concertFile));

// ---------------------------------------------------------------------------
// 2) 示例旋律（编辑器谱）：8 个音，BPM 120，无反复记号
// ---------------------------------------------------------------------------

const sampleNotes = createSampleMelody();
const editorFile = createEditorScoreFile(
  { notes: sampleNotes, marks: [], bpm: 120 },
  {
    title: 'Sample Melody',
    savedAt: SAVED_AT,
    source: 'app/composables/score.ts#createSampleMelody',
    summary: `${sampleNotes.length} notes · ♩=120 · 5 durations`
  }
);
const editorBytes = writeText(EDITOR_URL, serializeScoreFile(editorFile));

// ---------------------------------------------------------------------------
// 3) 文件库清单
// ---------------------------------------------------------------------------

const index = {
  format: SCORE_INDEX_FORMAT,
  version: SCORE_INDEX_VERSION,
  generatedAt: SAVED_AT,
  files: [
    {
      id: 'pathetique-op13-m3',
      title: 'Pathétique Op.13 · III',
      kind: 'concert',
      path: '/scores/pathetique-op13-m3.anon.json',
      summary: `${bars} bars · ${noteEvents} notes · ♩=${bpm}`,
      composer: 'Ludwig van Beethoven'
    },
    {
      id: 'sample-melody',
      title: 'Sample Melody',
      kind: 'editor',
      path: '/scores/sample-melody.anon.json',
      summary: `${sampleNotes.length} notes · ♩=120 · 5 durations`
    },
    {
      // 六线谱示范曲：文件本体随仓库提交（public/scores/hope-flower-guitar.anon.json），
      // 源文件保留在 app/assets/data/。清单重生成时不能把它丢掉。
      id: 'hope-flower-guitar',
      title: '命运之花（運命の華）',
      kind: 'tab',
      path: '/scores/hope-flower-guitar.anon.json',
      summary: '64-bar complete arrangement · guitar TAB',
      composer: 'トゲナシトゲアリ / Anon 吉他编配'
    }
  ]
};
const indexBytes = writeText(INDEX_URL, `${JSON.stringify(index, null, 2)}\n`);

// 符杠段数 / 换谱号数：报告要引用，顺手算出来，避免报告数字与代码脱节。
const upSystems = layoutPart(score.parts[0].measures, 'treble', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
const downSystems = layoutPart(score.parts[1].measures, 'bass', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
const beamCount = [...upSystems, ...downSystems]
  .flatMap(system => system.measures)
  .reduce((sum, measure) => sum + measure.beams.length, 0);
const clefChanges = score.parts.reduce(
  (sum, part) => sum + part.measures.filter(measure => measure.clefChange).length,
  0
);

console.log(
  JSON.stringify(
    {
      concert: {
        path: CONCERT_URL.pathname,
        bytes: concertBytes,
        bars,
        noteCount: fileStats.noteCount,
        pitchCount: fileStats.pitchCount,
        graceCount: fileStats.graceCount,
        tiedCount: fileStats.tiedCount,
        maxChord: fileStats.maxChord,
        bpm,
        velocityNotes,
        velocityRange: [velocityMin, velocityMax],
        distinctPlannedVelocities: plannedVelocities.size,
        dynamicsMarks: dynamicsFile.marks.length,
        clefsApplied: notationFile.clefs?.length ?? 0,
        clefChanges,
        beams: beamCount,
        importedNoteOns: importStats.noteOns,
        derivedNoteCount: deriveScoreStats(score).noteCount
      },
      editor: { path: EDITOR_URL.pathname, bytes: editorBytes, notes: sampleNotes.length, bpm: 120 },
      index: { path: INDEX_URL.pathname, bytes: indexBytes, entries: index.files.length },
      savedAt: SAVED_AT
    },
    null,
    1
  )
);
