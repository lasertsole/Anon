/**
 * 谱文件格式（`.anon.json`）的守门用例。
 *
 * 覆盖四类事情：
 *  1) **编辑器谱往返**：snapshot -> 文件 -> 解析，notes / marks / bpm 一字不差；
 *  2) **真实钢琴谱往返**：用前 8 小节 fixture 构造 Score，序列化再解析回来，
 *     小节数 / 音数 / 分辨率不变；带 `dynamics` 的文件能用 `createDynamicShape()`
 *     恢复力度曲线（谱面记号文本 + 播放力度）；
 *  3) **坏文件一律拒绝**：format / version / kind 不对，notes 的 midi 越界，
 *     marks 的 type 非法 —— 都必须返回 `{ ok: false }`，而不是抛异常；
 *  4) **内置谱文件真实存在且可解析**：`public/scores/index.json` + 两个 `.anon.json`，
 *     concert 文件必须是完整的 211 小节 / 2403 音。
 *
 * 运行：node --test tests/scoreFile.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  SCORE_FILE_ERROR,
  SCORE_FILE_EXTENSION,
  SCORE_FILE_FORMAT,
  SCORE_FILE_VERSION,
  buildScoreFileName,
  canonEditorContent,
  createConcertScoreFile,
  createEditorScoreFile,
  deriveScoreStats,
  isScoreFilePath,
  parseScoreFile,
  parseScoreIndex,
  serializeScoreFile
} from '../app/composables/scoreFile.ts';
import { createDynamicShape } from '../app/composables/dynamics.ts';
import {
  createEditorDocument,
  createNoteEvent,
  createRestEvent,
  insertEvent,
  addChordTone,
  setEventDuration,
  setSlur,
  toggleArticulation,
  TRIPLET
} from '../app/composables/editor/editorDocument.ts';
import { measureCount, measureStartTicks } from '../app/composables/scoreModel.ts';
import { buildPlaybackPlan } from '../app/composables/audio/playbackPlan.ts';
import { loadPathetiqueScoreFile } from './lib/pathetiqueFixture.mjs';

/** 项目根目录（本文件在 tests/ 下）。 */
const ROOT = new URL('..', import.meta.url);

/** 读一个相对项目根的 JSON。 */
function readJson(relative) {
  return JSON.parse(readFileSync(new URL(relative, ROOT), 'utf8'));
}

/** 读一个相对项目根的文本。 */
function readText(relative) {
  return readFileSync(new URL(relative, ROOT), 'utf8');
}

/**
 * 前 8 小节 fixture 补成一份完整 Score。
 *
 * fixture 是给「结构断言」用的（不含 totalTicks），这里按小节长度累加补上。
 */
function fixtureScore() {
  const fixture = readJson('./tests/data/pathetique-m1-8.json');
  const totalTicks = fixture.parts[0].measures.reduce((sum, measure) => sum + measure.lengthTicks, 0);
  return {
    title: fixture.title,
    composer: 'Ludwig van Beethoven',
    parts: fixture.parts,
    tempoMap: fixture.tempoMap,
    ticksPerQuarter: fixture.ticksPerQuarter,
    totalTicks,
    pickupTicks: fixture.pickupTicks,
    source: 'tests/data/pathetique-m1-8.json'
  };
}

/** 示例谱：8 个音 + 4 个反复记号 + BPM 132。 */
function sampleEditorContent() {
  return {
    notes: [
      { id: 'note-1', midi: 60, duration: 'whole' },
      { id: 'note-2', midi: 62, duration: 'half' },
      { id: 'note-3', midi: 64, duration: 'quarter', tieToNext: true },
      { id: 'note-4', midi: 64, duration: 'quarter' },
      { id: 'note-5', midi: 65, duration: 'eighth' },
      { id: 'note-6', midi: 67, duration: 'eighth' },
      { id: 'note-7', midi: 69, duration: 'sixteenth' },
      { id: 'note-8', midi: 72, duration: 'quarter' }
    ],
    marks: [
      { id: 'mark-1', type: 'repeatStart', index: 0 },
      { id: 'mark-2', type: 'volta', index: 4, value: 1 },
      { id: 'mark-3', type: 'repeatEnd', index: 8, times: 3 },
      { id: 'mark-4', type: 'dc', index: 8, ending: 'fine' }
    ],
    bpm: 132
  };
}

describe('编辑器谱文件：往返', () => {
  it('序列化 -> 解析 -> 序列化 得到同一串字节（稳定输出）', () => {
    const content = sampleEditorContent();
    const file = createEditorScoreFile(content, { title: '示例 谱', savedAt: '2026-11-30T00:00:00.000Z' });
    const text = serializeScoreFile(file);
    const parsed = parseScoreFile(text);
    assert.equal(parsed.ok, true, '示例谱文件必须能解析回来');
    assert.equal(serializeScoreFile(parsed.file), text, '同一份内容必须序列化成同一串字节');
  });

  it('notes / marks / bpm 完全一致（含可选字段）', () => {
    const content = sampleEditorContent();
    const parsed = parseScoreFile(
      serializeScoreFile(createEditorScoreFile(content, { title: '示例 谱', savedAt: '2026-11-30T00:00:00.000Z' }))
    );
    assert.equal(parsed.ok, true);
    assert.equal(parsed.file.kind, 'editor');
    assert.deepEqual(parsed.file.editor.notes, content.notes);
    assert.deepEqual(parsed.file.editor.marks, content.marks);
    assert.equal(parsed.file.editor.bpm, content.bpm);
    assert.equal(parsed.file.title, '示例 谱');
    assert.equal(parsed.file.format, SCORE_FILE_FORMAT);
    assert.equal(parsed.file.version, SCORE_FILE_VERSION);
  });

  it('parse 的结果是深拷贝，改结果不会影响输入内容', () => {
    const content = sampleEditorContent();
    const parsed = parseScoreFile(
      serializeScoreFile(createEditorScoreFile(content, { title: 't', savedAt: '2026-11-30T00:00:00.000Z' }))
    );
    assert.equal(parsed.ok, true);
    parsed.file.editor.notes[0].midi = 1;
    assert.equal(content.notes[0].midi, 60);
  });

  it('记谱文档随文件往返：和弦 / 休止 / 附点 / 三连音 / slur / 演奏法都不丢', () => {
    let doc = createEditorDocument({ bpm: 96 });
    const chord = createNoteEvent({ midis: [60], duration: { base: 'quarter', dots: 1 } });
    doc = insertEvent(doc, chord);
    doc = addChordTone(doc, chord.id, 67);
    const rest = createRestEvent({ duration: { base: 'eighth' } });
    doc = insertEvent(doc, rest);
    const third = createNoteEvent({ midis: [72], duration: { base: 'eighth', tuplet: TRIPLET } });
    doc = insertEvent(doc, third);
    doc = setSlur(doc, chord.id, third.id);
    doc = toggleArticulation(doc, chord.id, 'staccato');
    doc = setEventDuration(doc, third.id, { base: 'eighth', tuplet: TRIPLET });

    const content = { notes: [], marks: [], bpm: 96, notation: doc };
    const text = serializeScoreFile(
      createEditorScoreFile(content, { title: 'notation', savedAt: '2026-11-30T00:00:00.000Z' })
    );
    const parsed = parseScoreFile(text);
    assert.equal(parsed.ok, true);
    const restored = parsed.file.editor.notation;
    assert.ok(restored, '文件里的记谱文档必须解析回来');
    assert.deepEqual(
      restored.events.map(event => event.kind),
      ['note', 'rest', 'note']
    );
    assert.deepEqual(
      restored.events[0].pitches.map(pitch => pitch.midi),
      [60, 67]
    );
    assert.deepEqual(restored.events[0].duration, { num: 3, den: 2 });
    assert.deepEqual(restored.events[0].articulations, ['staccato']);
    assert.equal(restored.events[0].slurStart, true);
    assert.equal(restored.events[2].slurEnd, true);
    assert.deepEqual(restored.events[2].tuplet, { num: 2, den: 3 });
    assert.equal(serializeScoreFile(parsed.file), text, '带记谱文档的文件也必须稳定往返');
  });

  it('旧 editor 文件（没有 notation）仍然解析成 notes / marks / bpm', () => {
    const content = sampleEditorContent();
    const parsed = parseScoreFile(
      serializeScoreFile(createEditorScoreFile(content, { title: 'legacy', savedAt: '2026-11-30T00:00:00.000Z' }))
    );
    assert.equal(parsed.ok, true);
    assert.equal(parsed.file.editor.notation, undefined);
    assert.equal(parsed.file.editor.notes.length, content.notes.length);
  });
});

describe('真实钢琴谱文件：往返（前 8 小节 fixture）', () => {
  const score = fixtureScore();

  it('小节数 / 音数 / 分辨率 / tempo 都不变', () => {
    const file = createConcertScoreFile(
      { score, stats: deriveScoreStats(score) },
      { title: 'Pathétique 前 8 小节', savedAt: '2026-11-30T00:00:00.000Z' }
    );
    const text = serializeScoreFile(file);
    const parsed = parseScoreFile(text);
    assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
    assert.equal(parsed.file.kind, 'concert');

    const back = parsed.file.concert.score;
    const before = deriveScoreStats(score);
    const after = deriveScoreStats(back);
    assert.equal(measureCount(back), 8);
    assert.equal(measureCount(back), measureCount(score));
    assert.equal(back.ticksPerQuarter, 384);
    assert.equal(after.pitchCount, before.pitchCount);
    assert.equal(after.noteCount, before.noteCount);
    assert.equal(after.maxChord, before.maxChord);
    assert.deepEqual(back.tempoMap, score.tempoMap);
    // 每个音都带着力度（fixture 来自 MIDI，velocity = 127）
    assert.equal(back.parts[0].measures[0].events[0][0].velocity, 127);
  });

  it('带 dynamics 的文件能用 createDynamicShape() 恢复力度曲线与记号文本', () => {
    const dynamics = {
      source: 'tests/fixture',
      count: 2,
      counts: { mf: 1, 'cresc.': 1 },
      marks: [
        { part: 'up', measure: 1, offset: 0, text: 'mf', kind: 'level' },
        { part: 'up', measure: 3, offset: 0, text: 'cresc.', kind: 'ramp' }
      ]
    };
    const file = createConcertScoreFile(
      { score, stats: deriveScoreStats(score), dynamics },
      { title: 'dynamics 往返', savedAt: '2026-11-30T00:00:00.000Z' }
    );
    const parsed = parseScoreFile(serializeScoreFile(file));
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.file.concert.dynamics.marks, dynamics.marks);
    assert.equal(parsed.file.concert.dynamics.count, 2);

    const starts = measureStartTicks(score);
    const shape = createDynamicShape(parsed.file.concert.dynamics.marks, {
      ticksPerQuarter: score.ticksPerQuarter,
      measureStartTicks: starts
    });
    assert.equal(shape.placements.length, 2);
    assert.equal(shape.placements[0].text, 'mf');
    const mf = shape.velocityFor(0);
    assert.ok(mf > 0 && mf < 128, `mf velocity = ${mf}`);
    // cresc. 之后力度必须更高（曲线真的恢复出来了）
    assert.ok(shape.velocityFor(starts[3]) > mf, 'cresc. 之后力度应当上升');
  });

  it('没有 stats 的 concert 文件也能加载（stats 是可选的自描述块）', () => {
    const file = createConcertScoreFile({ score }, { title: '无 stats', savedAt: '2026-11-30T00:00:00.000Z' });
    const parsed = parseScoreFile(serializeScoreFile(file));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.file.concert.stats, undefined);
  });
});

describe('坏文件：一律拒绝且不抛异常', () => {
  const good = createEditorScoreFile(sampleEditorContent(), {
    title: 'good',
    savedAt: '2026-11-30T00:00:00.000Z'
  });

  /** 用 patch 改一份合法文件，返回解析结果。 */
  function parsePatched(patch) {
    return parseScoreFile(JSON.stringify(patch(good)));
  }

  it('不是 JSON', () => {
    const result = parseScoreFile('{ this is not json');
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.invalidJson);
  });

  it('format 不是 anon-score', () => {
    const result = parsePatched(file => ({ ...file, format: 'other-format' }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.formatMismatch);
  });

  it('version 不受支持', () => {
    const result = parsePatched(file => ({ ...file, version: 2 }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.versionUnsupported);
  });

  it('kind 非法', () => {
    const result = parsePatched(file => ({ ...file, kind: 'mystery' }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.kindInvalid);
  });

  it('notes 的 midi 越界（200）', () => {
    const result = parsePatched(file => ({
      ...file,
      editor: { ...file.editor, notes: [{ id: 'x', midi: 200, duration: 'quarter' }] }
    }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.notesInvalid);
  });

  it('notes 的时值非法', () => {
    const result = parsePatched(file => ({
      ...file,
      editor: { ...file.editor, notes: [{ id: 'x', midi: 60, duration: 'triple-whole' }] }
    }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.notesInvalid);
  });

  it('marks 的 type 非法', () => {
    const result = parsePatched(file => ({
      ...file,
      editor: { ...file.editor, marks: [{ id: 'm', type: 'jump', index: 0 }] }
    }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.marksInvalid);
  });

  it('marks 的 index 越过音符数', () => {
    const result = parsePatched(file => ({
      ...file,
      editor: { ...file.editor, marks: [{ id: 'm', type: 'fine', index: 99 }] }
    }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.marksInvalid);
  });

  it('bpm 超出 40..300', () => {
    const result = parsePatched(file => ({ ...file, editor: { ...file.editor, bpm: 9999 } }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.bpmInvalid);
  });

  it('kind=concert 却没有 concert 内容', () => {
    const result = parseScoreFile(JSON.stringify({ ...good, kind: 'concert', concert: null }));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.concertMissing);
  });

  it('concert 的 tempoMap 为空', () => {
    const file = createConcertScoreFile(
      { score: { ...fixtureScore(), tempoMap: [] } },
      { title: 'bad tempo', savedAt: '2026-11-30T00:00:00.000Z' }
    );
    const result = parseScoreFile(JSON.stringify(file));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.scoreInvalid);
  });

  it('concert 的音符 midi 越界', () => {
    const score = structuredClone(fixtureScore());
    score.parts[0].measures[0].events[0][0].pitches[0].midi = 999;
    const file = createConcertScoreFile({ score }, { title: 'bad pitch', savedAt: '2026-11-30T00:00:00.000Z' });
    // serializeScoreFile 自己也会校验，所以这里直接喂 JSON
    const result = parseScoreFile(JSON.stringify(file));
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.scoreInvalid);
  });
});

describe('内置谱文件（真实落盘）', () => {
  it('清单可解析，至少两条，字段完整', () => {
    const parsed = parseScoreIndex(readJson('./public/scores/index.json'));
    assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
    assert.ok(parsed.files.length >= 2);
    for (const entry of parsed.files) {
      assert.ok(entry.id.length > 0);
      assert.ok(entry.title.length > 0);
      assert.ok(['editor', 'concert', 'tab', 'drum', 'band'].includes(entry.kind));
      assert.ok(isScoreFilePath(entry.path), `路径必须落在 /scores/ 下：${entry.path}`);
      assert.ok(entry.summary.length > 0);
    }
    const ids = parsed.files.map(entry => entry.id);
    assert.ok(ids.includes('pathetique-op13-m3'));
    assert.ok(ids.includes('sample-melody'));
    assert.ok(ids.includes('hope-flower-guitar'), '《命运之花》应作为库条目登记');
    assert.equal(
      parsed.files.find(entry => entry.id === 'hope-flower-guitar').kind,
      'tab',
      '《命运之花》应是吉他谱（kind: tab）'
    );
    assert.equal(parsed.files.find(entry => entry.id === 'demo-bass')?.instrument, 'bass');
    assert.equal(parsed.files.find(entry => entry.id === 'demo-drum')?.kind, 'drum');
    // 《命运之花》整队谱 + 三份分谱都应作为库条目登记。
    assert.equal(parsed.files.find(entry => entry.id === 'fate-flower-band')?.kind, 'band');
    assert.equal(parsed.files.find(entry => entry.id === 'fate-flower-bass')?.instrument, 'bass');
    assert.equal(parsed.files.find(entry => entry.id === 'fate-flower-keyboard')?.instrument, 'keyboard');
    assert.equal(parsed.files.find(entry => entry.id === 'fate-flower-drum')?.kind, 'drum');
    const melodyEntry = parsed.files.find(entry => entry.id === 'fate-flower-melody');
    assert.equal(melodyEntry?.kind, 'concert');
    assert.equal(melodyEntry?.instrument, 'vocal', 'AI 扒人声旋律应归到「人声」档');
    assert.match(melodyEntry?.title ?? '', /人声谱/);
  });

  it('《命运之花》整队谱：band kind 可解析 / 四声部齐全 / 电子琴声部合法', () => {
    const parsed = parseScoreFile(readText('./public/scores/fate-flower-band.anon.json'));
    assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
    assert.equal(parsed.file.kind, 'band');
    const band = parsed.file.band;
    assert.deepEqual(
      band.parts.map(part => part.id),
      ['keyboard', 'guitar', 'bass', 'drum']
    );
    assert.equal(band.ticksPerQuarter, 384);
    assert.equal(Math.round(60_000_000 / band.tempoMap[0].usPerQuarter), 190, '速度应为 ♩=190');
    assert.equal(band.totalTicks, 64 * 4 * 384, '整队谱应与吉他源谱同为 64 小节');
    for (const part of band.parts) assert.equal(part.measures.length, 64, `${part.id} 应对齐到 64 小节`);
    const keyboard = band.parts.find(part => part.id === 'keyboard');
    assert.equal(keyboard.instrument.staves, 2);
    assert.deepEqual(keyboard.instrument.clef, ['treble', 'bass']);
    const drum = band.parts.find(part => part.id === 'drum');
    assert.equal(drum.instrument.notation, 'percussion');
    // 每份分谱也必须能单独解析（它们同时是库里的独立条目）。
    for (const path of [
      './public/scores/fate-flower-bass.anon.json',
      './public/scores/fate-flower-keyboard.anon.json',
      './public/scores/fate-flower-drum.anon.json'
    ]) {
      const part = parseScoreFile(readText(path));
      assert.equal(part.ok, true, `${path}: ${part.ok ? '' : part.error}`);
    }
  });

  it('《命运之花》参考旋律谱：AI 扒的人声单轨（94 小节 / 520 音 / ♩=120），不是乐队分谱', () => {
    const parsed = parseScoreFile(readText('./public/scores/fate-flower-melody.anon.json'));
    assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
    assert.equal(parsed.file.kind, 'concert');
    assert.match(parsed.file.title, /人声谱/);
    const { score, stats } = parsed.file.concert;
    assert.equal(score.parts.length, 1, '人声旋律只有一个声部');
    // 这份谱由「演奏型」AI 扒谱 MIDI 量化而来（1/16 网格 + 单声部清理 + 调号 -4），
    // 量化后小节数从 95 收到 94、重复音被合并，见 scripts/build-fate-melody.mjs。
    assert.equal(stats.measureCount, 94);
    assert.equal(stats.noteCount, 520);
    assert.equal(stats.bpm, 120, 'AI 扒谱是 120 BPM，与 ♩=190 的整队谱不同');
    assert.ok(score.source.includes('MidiShow'), '须标注 AI 扒谱来源，避免误认为官方谱');
    assert.match(score.composer, /旋律参考/);
  });

  it('《悲怆》Op.13 III：211 小节 / 2403 音 / ♩=216', () => {
    // 从 `.ly` 现建（临时目录）再解析，不读已提交的 public/scores/*.anon.json
    const parsed = parseScoreFile(loadPathetiqueScoreFile().text);
    assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
    assert.equal(parsed.file.kind, 'concert');
    const { score, stats, dynamics } = parsed.file.concert;

    assert.equal(measureCount(score), 211);
    assert.equal(score.parts.length, 2);
    assert.equal(score.ticksPerQuarter, 384);
    assert.equal(stats.measureCount, 211);
    assert.equal(stats.noteCount, 2403);
    assert.equal(stats.bpm, 216);

    // 文件自述的统计必须与「真的数一遍谱」一致（改为 .ly 重建后两边完全对齐：
    // 不再有 MIDI note-on 与模型重建之间的 +4 差值）
    const derived = deriveScoreStats(score);
    assert.equal(derived.measureCount, stats.measureCount);
    assert.equal(derived.pitchCount, stats.pitchCount);
    assert.equal(derived.maxChord, stats.maxChord);
    assert.equal(derived.tiedCount, stats.tiedCount);
    assert.equal(derived.ticksPerQuarter, stats.ticksPerQuarter);
    assert.equal(derived.noteCount, stats.noteCount);

    // 力度：70 个力度记号随文件一起存下来（22 处换谱号已经落进小节）
    assert.ok(dynamics, 'concert 文件必须带 dynamics');
    assert.equal(dynamics.marks.length, 70);
    assert.equal(stats.pitchCount, 2414);
  });

  it('示例旋律：kind=editor / 8 个音 / BPM 120 / 无反复记号', () => {
    const parsed = parseScoreFile(readText('./public/scores/sample-melody.anon.json'));
    assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
    assert.equal(parsed.file.kind, 'editor');
    assert.equal(parsed.file.editor.notes.length, 8);
    assert.equal(parsed.file.editor.bpm, 120);
    assert.deepEqual(parsed.file.editor.marks, []);
    // 这份内容能直接喂给 useScore.restore()（它内部就是 canonEditorContent）
    const content = canonEditorContent(parsed.file.editor);
    assert.deepEqual(content.notes, parsed.file.editor.notes);
    assert.equal(content.bpm, 120);
  });

  it('《悲怆》文件自带力度：不传 velocityAt 也能得到真实力度分布', () => {
    // 从 `.ly` 现建（临时目录）再解析，不读已提交的 public/scores/*.anon.json
    const parsed = parseScoreFile(loadPathetiqueScoreFile().text);
    assert.equal(parsed.ok, true);
    // 完全不给力度提供器：播放计划只能读 event.velocity
    const plan = buildPlaybackPlan(parsed.file.concert.score);
    assert.ok(plan.noteCount > 2000, `播放表只有 ${plan.noteCount} 个音`);
    const velocities = [...new Set(plan.notes.map(note => note.velocity))];
    assert.ok(velocities.length > 10, `力度档位只有 ${velocities.length} 种，疑似没读到 event.velocity`);
    assert.ok(Math.min(...velocities) >= 26);
    assert.ok(Math.max(...velocities) <= 118);
  });

  it('清单里每条都能真的打开（路径存在、parse 成功、kind 一致）', () => {
    const index = parseScoreIndex(readJson('./public/scores/index.json'));
    assert.equal(index.ok, true);
    for (const entry of index.files) {
      const parsed = parseScoreFile(readText(`./public${entry.path}`));
      assert.equal(parsed.ok, true, `${entry.id}: ${parsed.ok ? '' : parsed.error}`);
      assert.equal(parsed.file.kind, entry.kind, `${entry.id} 的 kind 与清单不一致`);
    }
  });
});

describe('页面接线（防止功能被悄悄摘掉）', () => {
  /** 读一个 SFC 的源码（只做字符串级接线断言，渲染行为不在这里验证）。 */
  const sfc = relative => readText(relative);

  it('编辑器页挂了谱文件面板', () => {
    const source = sfc('./app/pages/index.vue');
    // 面板现在要接视图模式与吉他谱（`:view-mode` / `:tab-score`），所以不能再要求自闭合写法；
    // 断言的是「面板被挂上去了」，不是「它没有属性」。
    assert.match(source, /<DomScoreFileBar\b/);
    assert.match(source, /DomScoreFileBar/);
  });

  it('顶部导航有谱文件库第三项', () => {
    assert.match(sfc('./app/layouts/default.vue'), /to="\/scores"/);
    assert.match(sfc('./app/layouts/default.vue'), /scorePage\.navLibrary/);
  });

  it('乐谱页支持 ?file= 且只接受 concert', () => {
    const source = sfc('./app/pages/score.vue');
    assert.match(source, /route\.query\.file/);
    assert.match(source, /isScoreFilePath/);
    assert.match(source, /parseScoreFile/);
    assert.match(source, /parsed\.file\.kind !== 'concert'/);
    assert.match(source, /scorePage\.saveCurrentFile/);
  });

  it('谱文件面板：文件选择器 + 无障碍状态行', () => {
    const source = sfc('./app/components/dom/ScoreFileBar.vue');
    assert.match(source, /accept="\.json,application\/json"/);
    assert.match(source, /role="status"/);
    assert.match(source, /aria-live="polite"/);
    assert.match(source, /restore\(parsed\.file\.editor\)/);
    // concert 文件不能装作在编辑器里打开
    assert.match(source, /scorePage\.concertNeedsScorePage/);
  });

  it('文件库页面：清单 fetch + 两种打开方式', () => {
    const source = sfc('./app/pages/scores.vue');
    assert.match(source, /fetch\('\/scores\/index\.json'\)/);
    assert.match(source, /parseScoreIndex/);
    assert.match(source, /navigateTo\('\/'\)/);
    assert.match(source, /query: \{ file: entry\.path \}/);
    assert.match(source, /role="status"/);
  });
});

describe('文件命名与路径白名单', () => {
  it('文件名 = 谱名 + 日期 + .anon.json', () => {
    const name = buildScoreFileName('Pathétique Op.13 / III', new Date(2026, 10, 30));
    assert.equal(name, `Pathétique-Op-13-III-20261130${SCORE_FILE_EXTENSION}`);
  });

  it('空谱名回退成 anon-score', () => {
    assert.equal(buildScoreFileName('   ', new Date(2026, 0, 5)), `anon-score-20260105${SCORE_FILE_EXTENSION}`);
  });

  it('只放行 /scores/*.json', () => {
    assert.equal(isScoreFilePath('/scores/sample-melody.anon.json'), true);
    assert.equal(isScoreFilePath('/etc/passwd'), false);
    assert.equal(isScoreFilePath('https://example.com/x.json'), false);
    assert.equal(isScoreFilePath('/scores/../../secret.json'), false);
    assert.equal(isScoreFilePath(undefined), false);
  });
});
