/**
 * 版本化谱文件格式（`.anon.json`）：把「一份谱」变成一个**可保存、可点击恢复**的文件。
 *
 * 两种文件共用同一个信封（format / version / kind / title / savedAt）：
 *  - `kind: 'editor'`  —— 编辑器谱（扁平 ScoreNote[] + 反复记号 + BPM）；
 *  - `kind: 'concert'` —— 真实钢琴谱（结构化 Score + 可选力度记号文件）。
 *
 * 三条工程约束：
 *  1) **纯 TS**：不 import Vue / Nuxt，可以被 Node（type stripping）直接 import 做测试；
 *  2) **校验在入口**：`parseScoreFile()` 只返回结果对象，绝不抛未捕获异常——
 *     用户拖进来的可能是任何 JSON，脏数据必须变成一条可见错误而不是白屏；
 *  3) **规范化输出**：解析与序列化共用同一套 canonical 构造器，所以
 *     `serialize(parse(serialize(x))) === serialize(x)`（字段顺序、可选字段省略规则都固定）。
 */

import {
  DURATION_BEATS,
  REPEAT_MARK_META,
  type NoteDuration,
  type RepeatMark,
  type RepeatMarkType,
  type ScoreNote
} from './score.ts';
import type {
  Articulation,
  BandScore,
  Clef,
  ClefChangeMark,
  ClefLike,
  ClefSpec,
  DynamicMark,
  Fraction,
  Measure,
  NoteEvent,
  Part,
  Pitch,
  Score,
  TimeSignature
} from './scoreModel.ts';
import { initialBpm, measureCount } from './scoreModel.ts';
import { BAND_INSTRUMENTS, type BandInstrumentId } from './band/bandScore.ts';
import { normalizeOctaveShift } from './render/clefMapping.ts';
import type { DynamicMarkFile, DynamicMarkInput } from './dynamics.ts';
import { parseEditorDocument, type EditorDocument } from './editor/editorDocument.ts';
import {
  MAX_FRET,
  TAB_STRING_COUNT,
  validateTabScore,
  type TabFret,
  type TabMeasure,
  type TabNote,
  type TabScore,
  type TabStaff,
  type TabString
} from './tab/tabModel.ts';
import { DRUM_KINDS, validateDrumScore, type DrumMeasure, type DrumNote, type DrumScore } from './drum/drumModel.ts';

/** 文件信封标识（写进 `format`，用来区分「别的 JSON」）。 */
export const SCORE_FILE_FORMAT = 'anon-score';
/** 当前文件格式版本。读到别的版本一律拒绝，不猜。 */
export const SCORE_FILE_VERSION = 1;
/** 谱文件扩展名（浏览器下载 / `<input accept>` 共用）。 */
export const SCORE_FILE_EXTENSION = '.anon.json';
/** 下载时使用的 MIME。 */
export const SCORE_FILE_MIME = 'application/json';
/** 内置谱文件清单的标识。 */
export const SCORE_INDEX_FORMAT = 'anon-score-index';
/** 内置谱文件清单的版本。 */
export const SCORE_INDEX_VERSION = 1;

/** BPM 合法区间（与 useScore.setBpm 的夹取范围一致）。 */
export const SCORE_FILE_BPM_MIN = 40;
export const SCORE_FILE_BPM_MAX = 300;

/** 文件种类（`tab` / `drum` 是 v1 内新增的种类，旧文件只有前两种）。 */
export type ScoreFileKind = 'editor' | 'concert' | 'tab' | 'drum' | 'band';

/** 谱文件可标注的乐器档位（贝斯复用 `editor`，人声复用 `concert`，只换展示与音色）。 */
export type ScoreFileInstrument = 'vocal' | 'piano' | 'guitar' | 'bass' | 'keyboard' | 'drum';

/** 编辑器谱的内容。 */
export interface EditorScoreContent {
  notes: ScoreNote[];
  marks: RepeatMark[];
  bpm: number;
  /**
   * 乐器档位（可选，缺省 = 钢琴）。
   *
   * 贝斯不另建模型：同一份 `ScoreNote[]` + `instrument: 'bass'` 就够（谱号 / 音色由视图决定）。
   * 旧文件没有这个字段，解析后也不补默认值，保证 `serialize(parse(x)) === x`。
   */
  instrument?: 'piano' | 'bass';
  /**
   * 记谱文档（和弦 / 休止 / 附点 / 连音 / 倚音 / slur / 演奏法 / 力度 / 谱号变更 /
   * 多声部）。缺省 = 旧文件，按 `notes` 读时转换成文档。
   *
   * `notes` / `marks` / `bpm` 仍然写，且与文档保持一致：旧版本 / 第三方工具只看这三个
   * 字段也能打开一份可用的简化谱，新版本用 `notation` 无损恢复全部记号。
   */
  notation?: EditorDocument;
}

/** 真实钢琴谱的内容（`dynamics` 有值时用它恢复力度曲线与谱面记号文本）。 */
export interface ConcertScoreContent {
  score: Score;
  /**
   * 生成时记录下来的统计（自描述，供文件库页面 / 测试直接读，不必重新数一遍谱）。
   * 纯可选：手写或第三方产出的文件没有它也能正常加载。
   */
  stats?: ScoreFileStats;
  dynamics?: DynamicMarkFile;
}

/**
 * 一份谱的规模统计。
 *
 * 口径（全项目统一，见 `scores/pathetique-op13-m3/IMPLEMENTATION_REPORT.md`）：
 *  - `noteCount` = **发声次数**（= MIDI note-on 数）：含装饰音，含和弦里的每个音，
 *    不含延音线延续出来的那一段；
 *  - `pitchCount` = 记谱音高总数：含延音线延续段，不含装饰音（装饰音在 `event.grace` 里）；
 *  - `graceCount` = 装饰音个数；`tiedCount` = 延音线延续段个数。
 */
export interface ScoreFileStats {
  measureCount: number;
  noteCount: number;
  pitchCount: number;
  graceCount: number;
  tiedCount: number;
  maxChord: number;
  bpm: number;
  ticksPerQuarter: number;
}

/** 两种文件共有的信封字段。 */
export interface ScoreFileHeader {
  /** 固定为 `anon-score`。 */
  format: string;
  /** 格式版本，当前只支持 1。 */
  version: number;
  /** 谱名（下载文件名也用它生成）。 */
  title: string;
  /** ISO 时间戳。 */
  savedAt: string;
  /** 数据来源说明（可追溯）。 */
  source?: string;
  /** 一句话说明（库页面展示）。 */
  summary?: string;
}

/** 编辑器谱文件（v1）。 */
export interface AnonEditorScoreFile extends ScoreFileHeader {
  format: typeof SCORE_FILE_FORMAT;
  version: typeof SCORE_FILE_VERSION;
  kind: 'editor';
  editor: EditorScoreContent;
}

/** 真实钢琴谱文件（v1）。 */
export interface AnonConcertScoreFile extends ScoreFileHeader {
  format: typeof SCORE_FILE_FORMAT;
  version: typeof SCORE_FILE_VERSION;
  kind: 'concert';
  concert: ConcertScoreContent;
}

/**
 * 六线谱文件（v1）。
 *
 * `tab` 直接放 `tabModel.ts` 的 `TabScore`，而不是像 editor 那样再扁平化一次：
 * TAB 的音高本来由 `tuning + fret + capo` 派生，压成 midi 流会丢掉「哪根弦第几品」
 * 这个唯一可编辑的源信息。渲染 / 编辑 / 播放都消费同一个对象，不做二次映射。
 *
 * 兼容性：这是**新增** kind，`kind: 'editor'` / `'concert'` 的文件结构一个字段都没动，
 * 旧文件照旧能解析（见 tests/tabScoreFile.test.mjs 的向后兼容断言）。
 */
export interface AnonTabScoreFile extends ScoreFileHeader {
  format: typeof SCORE_FILE_FORMAT;
  version: typeof SCORE_FILE_VERSION;
  kind: 'tab';
  tab: TabScore;
}

/**
 * 鼓谱文件（v1）。
 *
 * 与 `tab` 同样直接把模型对象放进信封：鼓件 / 位置 / 力度就是可编辑的源信息，
 * 压平成「鼓 key 流」会丢掉网格位置，渲染与编辑都得再猜一次。
 * 兼容性：这是**新增** kind，旧文件的 `kind` 一个字段都没动。
 */
export interface AnonDrumScoreFile extends ScoreFileHeader {
  format: typeof SCORE_FILE_FORMAT;
  version: typeof SCORE_FILE_VERSION;
  kind: 'drum';
  drum: DrumScore;
}

/**
 * 乐队总谱文件（v1）：直接保存 `BandScore` 的多乐器 parts。
 *
 * 各分谱仍然是可单独编辑 / 单独入库的文件；band 文件只是把同一时间轴上的
 * 乐器声部合并成一份可打开、可播放的 conductor score。
 */
export interface AnonBandScoreFile extends ScoreFileHeader {
  format: typeof SCORE_FILE_FORMAT;
  version: typeof SCORE_FILE_VERSION;
  kind: 'band';
  band: BandScore;
}

/** 当前唯一支持的谱文件联合类型。 */
export type AnonScoreFileV1 =
  AnonEditorScoreFile | AnonConcertScoreFile | AnonTabScoreFile | AnonDrumScoreFile | AnonBandScoreFile;

/** 解析失败时的机器可读错误码（UI 用它决定提示文案，不直接显示）。 */
export const SCORE_FILE_ERROR = {
  invalidJson: 'invalid-json',
  notObject: 'not-object',
  formatMismatch: 'format-mismatch',
  versionUnsupported: 'version-unsupported',
  kindInvalid: 'kind-invalid',
  titleInvalid: 'title-invalid',
  savedAtInvalid: 'saved-at-invalid',
  editorMissing: 'editor-missing',
  notesInvalid: 'notes-invalid',
  marksInvalid: 'marks-invalid',
  bpmInvalid: 'bpm-invalid',
  concertMissing: 'concert-missing',
  scoreInvalid: 'score-invalid',
  tabInvalid: 'tab-invalid',
  drumInvalid: 'drum-invalid',
  bandInvalid: 'band-invalid',
  dynamicsInvalid: 'dynamics-invalid',
  indexInvalid: 'index-invalid',
  internalError: 'internal-error'
} as const;

/** 解析结果（成功带规范化后的文件，失败带错误码 + 细节路径）。 */
export type ScoreFileParseResult = { ok: true; file: AnonScoreFileV1 } | { ok: false; error: string; detail?: string };

/** 清单里的一条谱文件。 */
export interface ScoreIndexEntry {
  id: string;
  title: string;
  kind: ScoreFileKind;
  path: string;
  summary: string;
  composer?: string;
  /**
   * 乐器档位（可选）。
   *
   * `kind` 是**打开方式**，`instrument` 是**乐器**：库页按乐器分 Tab。贝斯复用
   * `editor` 文件只加 `instrument: 'bass'`，鼓用新增的 `drum` kind（打开方式确实
   * 不同）；缺省时按 kind 推断：tab -> guitar，其余 -> piano。
   */
  instrument?: ScoreFileInstrument;
}

/** 清单解析结果。 */
export type ScoreIndexParseResult =
  { ok: true; files: ScoreIndexEntry[] } | { ok: false; error: string; detail?: string };

/** 合法枚举值（校验用；穷举写成常量便于报错时列出来）。 */
const CLEFS: Clef[] = ['treble', 'bass', 'alto', 'tenor', 'percussion'];
const ACCIDENTALS: Array<NonNullable<Pitch['accidental']>> = [
  'sharp',
  'flat',
  'natural',
  'double-sharp',
  'double-flat'
];
const ARTICULATIONS: Articulation[] = ['staccato', 'accent', 'tenuto', 'fermata', 'trill'];
const BARLINES: Array<NonNullable<Measure['barlineRight']>> = ['single', 'double', 'final'];
const DYNAMIC_LEVELS: Array<NonNullable<DynamicMark['level']>> = ['pp', 'p', 'mp', 'mf', 'f', 'ff'];
const DYNAMIC_ACCENTS: Array<NonNullable<DynamicMark['accent']>> = ['sf', 'fp'];
const DYNAMIC_RAMPS: Array<NonNullable<DynamicMark['ramp']>> = ['cresc', 'decresc', 'calando'];
const DYNAMIC_KINDS: Array<DynamicMarkInput['kind']> = ['level', 'accent', 'ramp', 'text'];
const MARK_TYPES = Object.keys(REPEAT_MARK_META) as RepeatMarkType[];
const ENDINGS: Array<NonNullable<RepeatMark['ending']>> = ['fine', 'coda'];
/**
 * 钢琴谱文件里合法的声部 id。
 *
 * 注意：类型写成字面量联合而不是 `Array<Part['id']>` —— `Part.id` 已放宽为 `string`
 * （乐队总谱用乐器 id 当声部 id），但**文件格式**里的钢琴声部仍然只允许 up / down；
 * 用 `Part['id']` 会把校验放松成「任意字符串」，同时让力度记号的 part 字段失去类型。
 */
const PART_IDS: Array<'up' | 'down'> = ['up', 'down'];
/** 乐队总谱文件里合法的乐器声部 id（与 BAND_INSTRUMENTS 同源）。 */
const BAND_PART_IDS = Object.keys(BAND_INSTRUMENTS) as BandInstrumentId[];
const DURATIONS = Object.keys(DURATION_BEATS) as NoteDuration[];

/**
 * 校验失败：真正的 Error 子类，运行时对象自带 `code` / `detail`。
 *
 * 为什么不用 `new Error(...) as ValidationError`：那样只是骗过类型检查，运行时对象上
 * 根本没有 `code` / `detail` 两个字段，`isValidationError` 会把它当成内部错误。
 * 这里显式赋值，`instanceof Error` 与 `instanceof ValidationError` 同时成立。
 */
class ValidationError extends Error {
  readonly code: string;
  readonly detail: string;

  constructor(code: string, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'ValidationError';
    this.code = code;
    this.detail = detail;
  }
}

/** 抛出带错误码的校验失败。 */
function invalid(code: string, detail: string): never {
  throw new ValidationError(code, detail);
}

/** 判断一个异常是不是本模块抛出的校验失败。 */
function isValidationError(error: unknown): error is ValidationError {
  return (
    error instanceof Error &&
    typeof (error as Partial<ValidationError>).code === 'string' &&
    typeof (error as Partial<ValidationError>).detail === 'string'
  );
}

/** 是不是普通对象（数组 / null 都不算）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 有限数字（排除 NaN / Infinity）。 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 整数。 */
function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/** 校验成对象。 */
function asRecord(value: unknown, code: string, path: string): Record<string, unknown> {
  if (!isRecord(value)) invalid(code, `${path} must be an object`);
  return value;
}

/** 校验成数组。 */
function asArray(value: unknown, code: string, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(code, `${path} must be an array`);
  return value;
}

/** 校验成非空字符串。 */
function asString(value: unknown, code: string, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) invalid(code, `${path} must be a non-empty string`);
  return value;
}

/** 校验成整数（可带上下界）。 */
function asInt(
  value: unknown,
  code: string,
  path: string,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY
): number {
  if (!isInteger(value)) invalid(code, `${path} must be an integer`);
  if (value < min || value > max) invalid(code, `${path} out of range (${min}..${max}): ${value}`);
  return value;
}

/** 校验成有限数字（可带上下界）。 */
function asFinite(
  value: unknown,
  code: string,
  path: string,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY
): number {
  if (!isFiniteNumber(value)) invalid(code, `${path} must be a finite number`);
  if (value < min || value > max) invalid(code, `${path} out of range (${min}..${max}): ${value}`);
  return value;
}

/** 校验成布尔值。 */
function asBoolean(value: unknown, code: string, path: string): boolean {
  if (typeof value !== 'boolean') invalid(code, `${path} must be a boolean`);
  return value;
}

/** 可选字段：`undefined` 直接跳过，有值就必须通过校验。 */
function optional<T>(value: unknown, read: (input: unknown) => T): T | undefined {
  return value === undefined ? undefined : read(value);
}

/** 可选字符串字段。 */
function optionalString(value: unknown, code: string, path: string): string | undefined {
  return optional(value, input => asString(input, code, path));
}

/** 校验成枚举值。 */
function asEnum<T extends string>(value: unknown, allowed: readonly T[], code: string, path: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    invalid(code, `${path} must be one of ${allowed.join(' / ')}`);
  }
  return value as T;
}

/** 校验可选枚举值。 */
function optionalEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  code: string,
  path: string
): T | undefined {
  return optional(value, input => asEnum(input, allowed, code, path));
}

// ---------------------------------------------------------------------------
// 编辑器谱的规范化
// ---------------------------------------------------------------------------

/** 规范化一个编辑器音符。 */
function canonNote(raw: unknown, path: string): ScoreNote {
  const node = asRecord(raw, SCORE_FILE_ERROR.notesInvalid, path);
  const note: ScoreNote = {
    id: asString(node.id, SCORE_FILE_ERROR.notesInvalid, `${path}.id`),
    midi: asInt(node.midi, SCORE_FILE_ERROR.notesInvalid, `${path}.midi`, 0, 127),
    duration: asEnum(node.duration, DURATIONS, SCORE_FILE_ERROR.notesInvalid, `${path}.duration`)
  };
  const tie = optional(node.tieToNext, input => asBoolean(input, SCORE_FILE_ERROR.notesInvalid, `${path}.tieToNext`));
  if (tie !== undefined) note.tieToNext = tie;
  return note;
}

/** 规范化一个反复记号。 */
function canonMark(raw: unknown, path: string, noteCount: number): RepeatMark {
  const node = asRecord(raw, SCORE_FILE_ERROR.marksInvalid, path);
  const mark: RepeatMark = {
    id: asString(node.id, SCORE_FILE_ERROR.marksInvalid, `${path}.id`),
    type: asEnum(node.type, MARK_TYPES, SCORE_FILE_ERROR.marksInvalid, `${path}.type`),
    index: asInt(node.index, SCORE_FILE_ERROR.marksInvalid, `${path}.index`, 0, noteCount)
  };
  if (node.value !== undefined) {
    mark.value = asInt(node.value, SCORE_FILE_ERROR.marksInvalid, `${path}.value`, 1, 99);
  }
  const ending = optionalEnum(node.ending, ENDINGS, SCORE_FILE_ERROR.marksInvalid, `${path}.ending`);
  if (ending !== undefined) mark.ending = ending;
  if (node.times !== undefined) {
    mark.times = asInt(node.times, SCORE_FILE_ERROR.marksInvalid, `${path}.times`, 2, 99);
  }
  return mark;
}

/** 规范化编辑器谱内容（也供 useScore.restore 复用同一套校验）。 */
export function canonEditorContent(raw: unknown): EditorScoreContent {
  const node = asRecord(raw, SCORE_FILE_ERROR.editorMissing, 'editor');
  const noteNodes = asArray(node.notes, SCORE_FILE_ERROR.notesInvalid, 'editor.notes');
  const notes = noteNodes.map((item, index) => canonNote(item, `editor.notes[${index}]`));
  const markNodes = asArray(node.marks, SCORE_FILE_ERROR.marksInvalid, 'editor.marks');
  const marks = markNodes.map((item, index) => canonMark(item, `editor.marks[${index}]`, notes.length));
  const bpm = asFinite(node.bpm, SCORE_FILE_ERROR.bpmInvalid, 'editor.bpm', SCORE_FILE_BPM_MIN, SCORE_FILE_BPM_MAX);
  const content: EditorScoreContent = { notes, marks, bpm };
  const instrument = optionalEnum(
    node.instrument,
    ['piano', 'bass'] as const,
    SCORE_FILE_ERROR.editorMissing,
    'editor.instrument'
  );
  if (instrument !== undefined) content.instrument = instrument;
  // 新文档本体：形状合法才收；坏掉的 notation 不阻断旧字段（旧文件永远能打开）。
  if (node.notation !== undefined) {
    const notation = parseEditorDocument(node.notation);
    if (notation) content.notation = notation;
  }
  return content;
}

// ---------------------------------------------------------------------------
// 真实钢琴谱的规范化（Score 模型逐层走一遍）
// ---------------------------------------------------------------------------

/** 规范化分数（`{num, den}`，den 不能为 0）。 */
function canonFraction(raw: unknown, code: string, path: string): Fraction {
  const node = asRecord(raw, code, path);
  return {
    num: asInt(node.num, code, `${path}.num`, -100000, 100000),
    den: asInt(node.den, code, `${path}.den`, 1, 100000)
  };
}

/** 规范化一个音高。 */
function canonPitch(raw: unknown, path: string): Pitch {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, path);
  const pitch: Pitch = { midi: asInt(node.midi, code, `${path}.midi`, 0, 127) };
  const accidental = optionalEnum(node.accidental, ACCIDENTALS, code, `${path}.accidental`);
  if (accidental !== undefined) pitch.accidental = accidental;
  if (node.spelling !== undefined) {
    const spelling = asRecord(node.spelling, code, `${path}.spelling`);
    pitch.spelling = {
      letter: asInt(spelling.letter, code, `${path}.spelling.letter`, 0, 6),
      alter: asInt(spelling.alter, code, `${path}.spelling.alter`, -2, 2)
    };
    if (spelling.octave !== undefined) {
      pitch.spelling.octave = asInt(spelling.octave, code, `${path}.spelling.octave`, 0, 9);
    }
  }
  const tie = optional(node.tieToNext, input => asBoolean(input, code, `${path}.tieToNext`));
  if (tie !== undefined) pitch.tieToNext = tie;
  return pitch;
}

/** 规范化一个记谱事件（音符 / 休止）。 */
function canonEvent(raw: unknown, path: string): NoteEvent {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, path);
  const kind = asEnum(node.kind, ['note', 'rest'] as const, code, `${path}.kind`);
  const pitchNodes = asArray(node.pitches, code, `${path}.pitches`);
  const pitches = pitchNodes.map((item, index) => canonPitch(item, `${path}.pitches[${index}]`));
  if (kind === 'note' && pitches.length === 0) invalid(code, `${path} is a note without pitches`);
  if (kind === 'rest' && pitches.length > 0) invalid(code, `${path} is a rest with pitches`);

  const event: NoteEvent = {
    id: asString(node.id, code, `${path}.id`),
    kind,
    offset: asInt(node.offset, code, `${path}.offset`, 0),
    onset: asInt(node.onset, code, `${path}.onset`, 0),
    duration: canonFraction(node.duration, code, `${path}.duration`),
    pitches,
    voice: asInt(node.voice, code, `${path}.voice`, 0, 63),
    staff: asInt(node.staff, code, `${path}.staff`, 0, 15)
  };
  if (node.velocity !== undefined) {
    event.velocity = asInt(node.velocity, code, `${path}.velocity`, 0, 127);
  }
  if (node.articulations !== undefined) {
    const items = asArray(node.articulations, code, `${path}.articulations`);
    event.articulations = items.map((item, index) =>
      asEnum(item, ARTICULATIONS, code, `${path}.articulations[${index}]`)
    );
  }
  for (const key of ['slurStart', 'slurEnd'] as const) {
    const value = optional(node[key], input => asBoolean(input, code, `${path}.${key}`));
    if (value !== undefined) event[key] = value;
  }
  if (node.grace !== undefined) {
    const grace = asRecord(node.grace, code, `${path}.grace`);
    const gracePitches = asArray(grace.pitches, code, `${path}.grace.pitches`);
    event.grace = { pitches: gracePitches.map((item, index) => canonPitch(item, `${path}.grace.pitches[${index}]`)) };
  }
  if (node.tuplet !== undefined) {
    const tuplet = asRecord(node.tuplet, code, `${path}.tuplet`);
    event.tuplet = {
      num: asInt(tuplet.num, code, `${path}.tuplet.num`, 1, 64),
      den: asInt(tuplet.den, code, `${path}.tuplet.den`, 1, 64)
    };
  }
  return event;
}

/** 规范化一个小节内的力度记号（Score 模型里的 DynamicMark）。 */
function canonMeasureDynamic(raw: unknown, path: string): DynamicMark {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, path);
  const mark: DynamicMark = {
    id: asString(node.id, code, `${path}.id`),
    offset: asInt(node.offset, code, `${path}.offset`, 0),
    text: asString(node.text, code, `${path}.text`)
  };
  const level = optionalEnum(node.level, DYNAMIC_LEVELS, code, `${path}.level`);
  if (level !== undefined) mark.level = level;
  const accent = optionalEnum(node.accent, DYNAMIC_ACCENTS, code, `${path}.accent`);
  if (accent !== undefined) mark.accent = accent;
  const ramp = optionalEnum(node.ramp, DYNAMIC_RAMPS, code, `${path}.ramp`);
  if (ramp !== undefined) mark.ramp = ramp;
  return mark;
}

/** 规范化拍号。 */
function canonTimeSignature(raw: unknown, path: string): TimeSignature {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, path);
  return {
    num: asInt(node.num, code, `${path}.num`, 1, 64),
    den: asInt(node.den, code, `${path}.den`, 1, 64)
  };
}

/**
 * 规范化一个谱号（`ClefLike`：裸谱号名或 `{ kind, octaveShift }`）。
 *
 * 数据层允许两种写法（见 `scoreModel.ClefLike`）：常规谱号写裸字符串，八度谱号
 * （`\clef "treble^8"`）写对象。`lyNotation.applyClefMarks` 通过 `clefSpecValue`
 * 产出的正是这两种形态，所以这里必须同时接受，否则八度谱号在存盘/读回时会被拒。
 */
function canonClefLike(raw: unknown, path: string): ClefLike {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  if (typeof raw === 'string') return asEnum(raw, CLEFS, code, path);
  const node = asRecord(raw, code, path);
  const clef: ClefSpec = {
    kind: asEnum(node.kind, CLEFS, code, `${path}.kind`),
    octaveShift: normalizeOctaveShift(node.octaveShift)
  };
  return clef;
}

/**
 * 规范化一次换谱号（`{ offset, clef }`）。
 *
 * `clefChange`（单项）与 `clefChanges`（数组）共用这一份校验，避免两条入口
 * 各写一遍 offset / clef 的范围判断而漂移。
 */
function canonClefChange(raw: unknown, path: string): ClefChangeMark {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, path);
  return {
    offset: asInt(node.offset, code, `${path}.offset`, 0),
    clef: canonClefLike(node.clef, `${path}.clef`)
  };
}

/** 规范化一个小节。 */
function canonMeasure(raw: unknown, path: string): Measure {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, path);
  const voiceNodes = asArray(node.events, code, `${path}.events`);
  const events = voiceNodes.map((voice, voiceIndex) =>
    asArray(voice, code, `${path}.events[${voiceIndex}]`).map((item, eventIndex) =>
      canonEvent(item, `${path}.events[${voiceIndex}][${eventIndex}]`)
    )
  );
  const measure: Measure = {
    index: asInt(node.index, code, `${path}.index`, 0),
    events,
    keySignature: asInt(node.keySignature, code, `${path}.keySignature`, -7, 7),
    timeSignature: canonTimeSignature(node.timeSignature, `${path}.timeSignature`),
    clef: canonClefLike(node.clef, `${path}.clef`),
    lengthTicks: asInt(node.lengthTicks, code, `${path}.lengthTicks`, 1)
  };
  if (node.clefChange !== undefined) {
    measure.clefChange = canonClefChange(node.clefChange, `${path}.clefChange`);
  }
  // 一小节内换多次谱号：`clefChanges` 是 `clefChange` 的数组形态。
  // 少了这一段，`lyNotation.applyClefMarks` 写出的多换谱号小节在存盘/读回时会被静默丢掉。
  if (node.clefChanges !== undefined) {
    const items = asArray(node.clefChanges, code, `${path}.clefChanges`);
    measure.clefChanges = items.map((item, index) => canonClefChange(item, `${path}.clefChanges[${index}]`));
  }
  if (node.dynamics !== undefined) {
    const items = asArray(node.dynamics, code, `${path}.dynamics`);
    measure.dynamics = items.map((item, index) => canonMeasureDynamic(item, `${path}.dynamics[${index}]`));
  }
  const barline = optionalEnum(node.barlineRight, BARLINES, code, `${path}.barlineRight`);
  if (barline !== undefined) measure.barlineRight = barline;
  return measure;
}

/** 规范化一个声部。 */
function canonPart(raw: unknown, path: string): Part {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, path);
  const measureNodes = asArray(node.measures, code, `${path}.measures`);
  if (measureNodes.length === 0) invalid(code, `${path}.measures is empty`);
  return {
    id: asEnum(node.id, PART_IDS, code, `${path}.id`),
    clef: canonClefLike(node.clef, `${path}.clef`),
    measures: measureNodes.map((item, index) => canonMeasure(item, `${path}.measures[${index}]`))
  };
}

/** 规范化一个乐队声部：id 决定乐器元数据，文件不重复存 spec。 */
function canonBandPart(raw: unknown, path: string): Part {
  const code = SCORE_FILE_ERROR.bandInvalid;
  const node = asRecord(raw, code, path);
  const id = asEnum(node.id, BAND_PART_IDS, code, `${path}.id`);
  const measureNodes = asArray(node.measures, code, `${path}.measures`);
  if (measureNodes.length === 0) invalid(code, `${path}.measures is empty`);
  const part: Part = {
    id,
    clef: canonClefLike(node.clef, `${path}.clef`),
    measures: measureNodes.map((item, index) => canonMeasure(item, `${path}.measures[${index}]`)),
    instrument: BAND_INSTRUMENTS[id]
  };
  return part;
}

/** 规范化一份乐队总谱（多乐器、共享时间轴）。 */
export function canonBandScore(raw: unknown): BandScore {
  const code = SCORE_FILE_ERROR.bandInvalid;
  const node = asRecord(raw, code, 'band');
  const partNodes = asArray(node.parts, code, 'band.parts');
  if (partNodes.length === 0) invalid(code, 'band.parts is empty');
  const parts = partNodes.map((item, index) => canonBandPart(item, `band.parts[${index}]`));
  const ids = parts.map(part => part.id);
  if (new Set(ids).size !== ids.length) invalid(code, 'band.parts has duplicate instrument ids');

  const tempoNodes = asArray(node.tempoMap, code, 'band.tempoMap');
  if (tempoNodes.length === 0) invalid(code, 'band.tempoMap is empty');
  const tempoMap = tempoNodes.map((item, index) => {
    const entry = asRecord(item, code, `band.tempoMap[${index}]`);
    return {
      tick: asInt(entry.tick, code, `band.tempoMap[${index}].tick`, 0),
      usPerQuarter: asInt(entry.usPerQuarter, code, `band.tempoMap[${index}].usPerQuarter`, 1, 60_000_000)
    };
  });

  const score: BandScore = {
    title: asString(node.title, code, 'band.title'),
    parts,
    tempoMap,
    ticksPerQuarter: asInt(node.ticksPerQuarter, code, 'band.ticksPerQuarter', 1, 100_000),
    totalTicks: asInt(node.totalTicks, code, 'band.totalTicks', 0),
    pickupTicks: asInt(node.pickupTicks, code, 'band.pickupTicks', 0)
  };
  const subtitle = optionalString(node.subtitle, code, 'band.subtitle');
  if (subtitle !== undefined) score.subtitle = subtitle;
  const composer = optionalString(node.composer, code, 'band.composer');
  if (composer !== undefined) score.composer = composer;
  const source = optionalString(node.source, code, 'band.source');
  if (source !== undefined) score.source = source;
  return score;
}

/** 规范化一份完整乐谱。 */
export function canonScore(raw: unknown): Score {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, 'concert.score');
  const partNodes = asArray(node.parts, code, 'concert.score.parts');
  if (partNodes.length === 0) invalid(code, 'concert.score.parts is empty');
  const parts = partNodes.map((item, index) => canonPart(item, `concert.score.parts[${index}]`));

  const tempoNodes = asArray(node.tempoMap, code, 'concert.score.tempoMap');
  if (tempoNodes.length === 0) invalid(code, 'concert.score.tempoMap is empty');
  const tempoMap = tempoNodes.map((item, index) => {
    const entry = asRecord(item, code, `concert.score.tempoMap[${index}]`);
    return {
      tick: asInt(entry.tick, code, `concert.score.tempoMap[${index}].tick`, 0),
      usPerQuarter: asInt(entry.usPerQuarter, code, `concert.score.tempoMap[${index}].usPerQuarter`, 1, 60_000_000)
    };
  });

  const score: Score = {
    title: asString(node.title, code, 'concert.score.title'),
    parts,
    tempoMap,
    ticksPerQuarter: asInt(node.ticksPerQuarter, code, 'concert.score.ticksPerQuarter', 1, 100_000),
    totalTicks: asInt(node.totalTicks, code, 'concert.score.totalTicks', 0),
    pickupTicks: asInt(node.pickupTicks, code, 'concert.score.pickupTicks', 0)
  };
  const subtitle = optionalString(node.subtitle, code, 'concert.score.subtitle');
  if (subtitle !== undefined) score.subtitle = subtitle;
  const composer = optionalString(node.composer, code, 'concert.score.composer');
  if (composer !== undefined) score.composer = composer;
  const opus = optionalString(node.opus, code, 'concert.score.opus');
  if (opus !== undefined) score.opus = opus;
  const piece = optionalString(node.piece, code, 'concert.score.piece');
  if (piece !== undefined) score.piece = piece;
  const source = optionalString(node.source, code, 'concert.score.source');
  if (source !== undefined) score.source = source;
  return score;
}

/** 规范化一条力度记号输入。 */
function canonDynamicMarkInput(raw: unknown, path: string): DynamicMarkInput {
  const code = SCORE_FILE_ERROR.dynamicsInvalid;
  const node = asRecord(raw, code, path);
  return {
    part: asEnum(node.part, PART_IDS, code, `${path}.part`),
    measure: asInt(node.measure, code, `${path}.measure`, 1),
    offset: asFinite(node.offset, code, `${path}.offset`, 0, 4096),
    text: asString(node.text, code, `${path}.text`),
    kind: asEnum(node.kind, DYNAMIC_KINDS, code, `${path}.kind`)
  };
}

/** 规范化力度记号文件（`count` 以实际 marks 数为准，避免脏 count 影响显示）。 */
export function canonDynamicsFile(raw: unknown): DynamicMarkFile {
  const code = SCORE_FILE_ERROR.dynamicsInvalid;
  const node = asRecord(raw, code, 'concert.dynamics');
  const markNodes = asArray(node.marks, code, 'concert.dynamics.marks');
  const marks = markNodes.map((item, index) => canonDynamicMarkInput(item, `concert.dynamics.marks[${index}]`));
  const countsRaw = node.counts === undefined ? {} : asRecord(node.counts, code, 'concert.dynamics.counts');
  const counts: Record<string, number> = {};
  for (const [text, value] of Object.entries(countsRaw)) {
    counts[text] = asInt(value, code, `concert.dynamics.counts.${text}`, 0);
  }
  return {
    source: asString(node.source, code, 'concert.dynamics.source'),
    count: marks.length,
    counts,
    marks
  };
}

/** 规范化 concert 内容。 */
function canonConcertContent(raw: unknown): ConcertScoreContent {
  const node = asRecord(raw, SCORE_FILE_ERROR.concertMissing, 'concert');
  const content: ConcertScoreContent = { score: canonScore(node.score) };
  if (node.stats !== undefined) content.stats = canonStats(node.stats);
  if (node.dynamics !== undefined) content.dynamics = canonDynamicsFile(node.dynamics);
  return content;
}

/** 规范化统计块。 */
function canonStats(raw: unknown): ScoreFileStats {
  const code = SCORE_FILE_ERROR.scoreInvalid;
  const node = asRecord(raw, code, 'concert.stats');
  return {
    measureCount: asInt(node.measureCount, code, 'concert.stats.measureCount', 0),
    noteCount: asInt(node.noteCount, code, 'concert.stats.noteCount', 0),
    pitchCount: asInt(node.pitchCount, code, 'concert.stats.pitchCount', 0),
    graceCount: asInt(node.graceCount, code, 'concert.stats.graceCount', 0),
    tiedCount: asInt(node.tiedCount, code, 'concert.stats.tiedCount', 0),
    maxChord: asInt(node.maxChord, code, 'concert.stats.maxChord', 0, 127),
    bpm: asFinite(node.bpm, code, 'concert.stats.bpm', 1, 100_000),
    ticksPerQuarter: asInt(node.ticksPerQuarter, code, 'concert.stats.ticksPerQuarter', 1, 100_000)
  };
}

/**
 * 从一份 Score 反算规模统计（不依赖文件里有没有 `stats`）。
 *
 * 延音线在模型里是「同声部同音高、且后一段正好接在前一段末尾」的两个音，
 * 所以要按（声部, 音高）跟踪上一段的结束 tick —— 只比音高会把「同音高但不相邻」
 * 的两个音误判成同一条延音线（实测会多算 6~10 个）。
 */
export function deriveScoreStats(score: Score): ScoreFileStats {
  const tpq = score.ticksPerQuarter;
  let pitchCount = 0;
  let graceCount = 0;
  let attacks = 0;
  let tiedCount = 0;
  const byOnset = new Map<number, number>();

  for (const part of score.parts) {
    const last = new Map<string, { tie: boolean; end: number }>();
    for (const measure of part.measures) {
      for (const voice of measure.events) {
        for (const event of voice) {
          if (event.kind !== 'note') continue;
          const ticks = Math.round((event.duration.num * tpq) / event.duration.den);
          for (const pitch of event.pitches) {
            pitchCount += 1;
            const key = `${event.voice}:${pitch.midi}`;
            const previous = last.get(key);
            const isContinuation = previous !== undefined && previous.tie && Math.abs(previous.end - event.onset) < 1;
            last.set(key, { tie: pitch.tieToNext === true, end: event.onset + ticks });
            if (isContinuation) tiedCount += 1;
            else attacks += 1;
          }
          graceCount += event.grace?.pitches.length ?? 0;
          byOnset.set(event.onset, (byOnset.get(event.onset) ?? 0) + event.pitches.length);
        }
      }
    }
  }

  let maxChord = 0;
  for (const size of byOnset.values()) maxChord = Math.max(maxChord, size);

  return {
    measureCount: measureCount(score),
    noteCount: attacks + graceCount,
    pitchCount,
    graceCount,
    tiedCount,
    maxChord,
    bpm: Math.round(initialBpm(score)),
    ticksPerQuarter: tpq
  };
}

// ---------------------------------------------------------------------------
// 六线谱的规范化
// ---------------------------------------------------------------------------

/** 合法演奏法（与 `TabFret['technique']` 一致）。 */
const TAB_TECHNIQUES: Array<NonNullable<TabFret['technique']>> = [
  'hammer',
  'pull',
  'slide',
  'bend',
  'vibrato',
  'harmonic'
];

/** 规范化一个品位数字。 */
function canonTabFret(raw: unknown, path: string): TabFret {
  const code = SCORE_FILE_ERROR.tabInvalid;
  const node = asRecord(raw, code, path);
  const fret: TabFret = {
    string: asInt(node.string, code, `${path}.string`, 1, TAB_STRING_COUNT) as TabString,
    fret: asInt(node.fret, code, `${path}.fret`, 0, MAX_FRET)
  };
  const tie = optional(node.tieToNext, input => asBoolean(input, code, `${path}.tieToNext`));
  if (tie !== undefined) fret.tieToNext = tie;
  const technique = optionalEnum(node.technique, TAB_TECHNIQUES, code, `${path}.technique`);
  if (technique !== undefined) fret.technique = technique;
  return fret;
}

/** 规范化一个 TAB 事件（单音 / 和弦 / 休止）。 */
function canonTabNote(raw: unknown, path: string): TabNote {
  const code = SCORE_FILE_ERROR.tabInvalid;
  const node = asRecord(raw, code, path);
  const kind = asEnum(node.kind, ['note', 'rest'] as const, code, `${path}.kind`);
  const frets = asArray(node.frets, code, `${path}.frets`).map((item, index) =>
    canonTabFret(item, `${path}.frets[${index}]`)
  );
  if (kind === 'note' && frets.length === 0) invalid(code, `${path} is a note without frets`);
  if (kind === 'rest' && frets.length > 0) invalid(code, `${path} is a rest with frets`);
  const note: TabNote = {
    id: asString(node.id, code, `${path}.id`),
    kind,
    offset: asInt(node.offset, code, `${path}.offset`, 0, 1_000_000),
    onset: asInt(node.onset, code, `${path}.onset`, 0, 1_000_000_000),
    duration: canonFraction(node.duration, code, `${path}.duration`),
    frets,
    voice: asInt(node.voice, code, `${path}.voice`, 0, 15)
  };
  const velocity = optional(node.velocity, input => asInt(input, code, `${path}.velocity`, 0, 127));
  if (velocity !== undefined) note.velocity = velocity;
  return note;
}

/** 规范化一个 TAB 小节。 */
function canonTabMeasure(raw: unknown, path: string): TabMeasure {
  const code = SCORE_FILE_ERROR.tabInvalid;
  const node = asRecord(raw, code, path);
  const voices = asArray(node.events, code, `${path}.events`).map((voice, voiceIndex) =>
    asArray(voice, code, `${path}.events[${voiceIndex}]`).map((item, noteIndex) =>
      canonTabNote(item, `${path}.events[${voiceIndex}][${noteIndex}]`)
    )
  );
  const signature = asRecord(node.timeSignature, code, `${path}.timeSignature`);
  const measure: TabMeasure = {
    index: asInt(node.index, code, `${path}.index`, 0, 100_000),
    events: voices,
    timeSignature: {
      num: asInt(signature.num, code, `${path}.timeSignature.num`, 1, 64),
      den: asInt(signature.den, code, `${path}.timeSignature.den`, 1, 64)
    },
    lengthTicks: asInt(node.lengthTicks, code, `${path}.lengthTicks`, 1)
  };
  const barlineRight = optionalEnum(node.barlineRight, BARLINES, code, `${path}.barlineRight`);
  if (barlineRight !== undefined) measure.barlineRight = barlineRight;
  return measure;
}

/** 规范化一把吉他（= 一个六线谱表）。 */
function canonTabStaff(raw: unknown, path: string): TabStaff {
  const code = SCORE_FILE_ERROR.tabInvalid;
  const node = asRecord(raw, code, path);
  const tuningNodes = asArray(node.tuning, code, `${path}.tuning`);
  if (tuningNodes.length !== TAB_STRING_COUNT) {
    invalid(code, `${path}.tuning must have ${TAB_STRING_COUNT} strings`);
  }
  const tuning = tuningNodes.map((item, index) =>
    asInt(item, code, `${path}.tuning[${index}]`, 0, 127)
  ) as TabStaff['tuning'];
  const staff: TabStaff = {
    tuning,
    measures: asArray(node.measures, code, `${path}.measures`).map((item, index) =>
      canonTabMeasure(item, `${path}.measures[${index}]`)
    )
  };
  const capo = optional(node.capo, input => asInt(input, code, `${path}.capo`, 0, MAX_FRET));
  if (capo !== undefined) staff.capo = capo;
  return staff;
}

/**
 * 规范化一份六线谱。
 *
 * 两步：结构（字段类型 / 范围）在这里逐层校验，语义（offset 落在小节内、
 * 同一事件不重复按同一根弦……）交给 `validateTabScore`——它是渲染层的同一份守门逻辑，
 * 两边共用一套判断，不会出现「文件说合法、画出来越界」的分裂。
 */
export function canonTabScore(raw: unknown): TabScore {
  const code = SCORE_FILE_ERROR.tabInvalid;
  const node = asRecord(raw, code, 'tab');
  const staves = asArray(node.staves, code, 'tab.staves').map((item, index) =>
    canonTabStaff(item, `tab.staves[${index}]`)
  );
  if (staves.length === 0) invalid(code, 'tab.staves is empty');
  const tempoNodes = asArray(node.tempoMap, code, 'tab.tempoMap');
  if (tempoNodes.length === 0) invalid(code, 'tab.tempoMap is empty');
  const tempoMap = tempoNodes.map((item, index) => {
    const entry = asRecord(item, code, `tab.tempoMap[${index}]`);
    return {
      tick: asInt(entry.tick, code, `tab.tempoMap[${index}].tick`, 0),
      usPerQuarter: asInt(entry.usPerQuarter, code, `tab.tempoMap[${index}].usPerQuarter`, 1, 60_000_000)
    };
  });
  const score: TabScore = {
    title: asString(node.title, code, 'tab.title'),
    staves,
    tempoMap,
    ticksPerQuarter: asInt(node.ticksPerQuarter, code, 'tab.ticksPerQuarter', 1, 100_000),
    totalTicks: asInt(node.totalTicks, code, 'tab.totalTicks', 0),
    pickupTicks: asInt(node.pickupTicks, code, 'tab.pickupTicks', 0)
  };
  const subtitle = optionalString(node.subtitle, code, 'tab.subtitle');
  if (subtitle !== undefined) score.subtitle = subtitle;
  const composer = optionalString(node.composer, code, 'tab.composer');
  if (composer !== undefined) score.composer = composer;
  const source = optionalString(node.source, code, 'tab.source');
  if (source !== undefined) score.source = source;

  const validation = validateTabScore(score);
  if (!validation.ok) invalid(code, validation.errors[0] ?? 'tab score is invalid');
  return score;
}

// ---------------------------------------------------------------------------
// 鼓谱的规范化
// ---------------------------------------------------------------------------

/** 规范化一个鼓击。 */
function canonDrumNote(raw: unknown, path: string): DrumNote {
  const code = SCORE_FILE_ERROR.drumInvalid;
  const node = asRecord(raw, code, path);
  return {
    id: asString(node.id, code, `${path}.id`),
    drum: asEnum(node.drum, DRUM_KINDS, code, `${path}.drum`),
    onset: asInt(node.onset, code, `${path}.onset`, 0, 1_000_000_000),
    duration: asInt(node.duration, code, `${path}.duration`, 1),
    velocity: asInt(node.velocity, code, `${path}.velocity`, 0, 127)
  };
}

/** 规范化一个小节。 */
function canonDrumMeasure(raw: unknown, path: string): DrumMeasure {
  const code = SCORE_FILE_ERROR.drumInvalid;
  const node = asRecord(raw, code, path);
  const signature = asRecord(node.timeSignature, code, `${path}.timeSignature`);
  return {
    index: asInt(node.index, code, `${path}.index`, 0, 100_000),
    timeSignature: {
      num: asInt(signature.num, code, `${path}.timeSignature.num`, 1, 64),
      den: asInt(signature.den, code, `${path}.timeSignature.den`, 1, 64)
    },
    lengthTicks: asInt(node.lengthTicks, code, `${path}.lengthTicks`, 1),
    notes: asArray(node.notes, code, `${path}.notes`).map((item, index) =>
      canonDrumNote(item, `${path}.notes[${index}]`)
    )
  };
}

/**
 * 规范化一份鼓谱。
 *
 * 与 `canonTabScore` 同规格：结构（字段类型 / 范围）逐层校验，语义（onset 落在小节内、
 * 同小节不重复击同一位置……）交给 `validateDrumScore`——渲染 / 编辑层用的是同一份守门逻辑。
 */
export function canonDrumScore(raw: unknown): DrumScore {
  const code = SCORE_FILE_ERROR.drumInvalid;
  const node = asRecord(raw, code, 'drum');
  const score: DrumScore = {
    title: asString(node.title, code, 'drum.title'),
    bpm: asFinite(node.bpm, code, 'drum.bpm', SCORE_FILE_BPM_MIN, SCORE_FILE_BPM_MAX),
    ticksPerQuarter: asInt(node.ticksPerQuarter, code, 'drum.ticksPerQuarter', 1, 100_000),
    totalTicks: asInt(node.totalTicks, code, 'drum.totalTicks', 0),
    measures: asArray(node.measures, code, 'drum.measures').map((item, index) =>
      canonDrumMeasure(item, `drum.measures[${index}]`)
    )
  };
  const subtitle = optionalString(node.subtitle, code, 'drum.subtitle');
  if (subtitle !== undefined) score.subtitle = subtitle;
  const composer = optionalString(node.composer, code, 'drum.composer');
  if (composer !== undefined) score.composer = composer;
  const source = optionalString(node.source, code, 'drum.source');
  if (source !== undefined) score.source = source;

  const validation = validateDrumScore(score);
  if (!validation.ok) invalid(code, validation.errors[0] ?? 'drum score is invalid');
  return score;
}

// ---------------------------------------------------------------------------
// 文件级 API
// ---------------------------------------------------------------------------

/**
 * 校验并规范化一份谱文件。
 *
 * 抛出的异常一定是带 `code` / `detail` 的校验失败（`parseScoreFile` 负责捕获）。
 */
function canonScoreFile(raw: unknown): AnonScoreFileV1 {
  const root = asRecord(raw, SCORE_FILE_ERROR.notObject, '$');
  const format = asString(root.format, SCORE_FILE_ERROR.formatMismatch, 'format');
  if (format !== SCORE_FILE_FORMAT) {
    invalid(SCORE_FILE_ERROR.formatMismatch, `format must be "${SCORE_FILE_FORMAT}"`);
  }
  const version = asInt(root.version, SCORE_FILE_ERROR.versionUnsupported, 'version', 1, 1_000_000);
  if (version !== SCORE_FILE_VERSION) {
    invalid(SCORE_FILE_ERROR.versionUnsupported, `unsupported version ${version}`);
  }
  const kind = asEnum(
    root.kind,
    ['editor', 'concert', 'tab', 'drum', 'band'] as const,
    SCORE_FILE_ERROR.kindInvalid,
    'kind'
  );
  const title = asString(root.title, SCORE_FILE_ERROR.titleInvalid, 'title');
  const savedAt = asString(root.savedAt, SCORE_FILE_ERROR.savedAtInvalid, 'savedAt');
  const source = optionalString(root.source, SCORE_FILE_ERROR.titleInvalid, 'source');
  const summary = optionalString(root.summary, SCORE_FILE_ERROR.titleInvalid, 'summary');

  const header: ScoreFileHeader & {
    format: typeof SCORE_FILE_FORMAT;
    version: typeof SCORE_FILE_VERSION;
  } = {
    format: SCORE_FILE_FORMAT,
    version: SCORE_FILE_VERSION,
    title,
    savedAt,
    ...(source !== undefined ? { source } : {}),
    ...(summary !== undefined ? { summary } : {})
  };

  if (kind === 'editor') {
    const file: AnonEditorScoreFile = {
      ...header,
      kind: 'editor',
      editor: canonEditorContent(root.editor)
    };
    return file;
  }
  if (kind === 'tab') {
    const file: AnonTabScoreFile = {
      ...header,
      kind: 'tab',
      tab: canonTabScore(root.tab)
    };
    return file;
  }
  if (kind === 'drum') {
    const file: AnonDrumScoreFile = {
      ...header,
      kind: 'drum',
      drum: canonDrumScore(root.drum)
    };
    return file;
  }
  if (kind === 'band') {
    const file: AnonBandScoreFile = {
      ...header,
      kind: 'band',
      band: canonBandScore(root.band)
    };
    return file;
  }
  const file: AnonConcertScoreFile = {
    ...header,
    kind: 'concert',
    concert: canonConcertContent(root.concert)
  };
  return file;
}

/**
 * 序列化成稳定、缩进的 JSON 文本。
 *
 * 「稳定」= 同一份内容永远得到同一串字节：字段顺序固定、可选字段为空时整键省略、
 * 末尾补一个换行（便于 git diff / `tail`）。
 */
export function serializeScoreFile(file: AnonScoreFileV1, options: { indent?: number } = {}): string {
  return `${JSON.stringify(canonScoreFile(file), null, options.indent ?? 2)}\n`;
}

/**
 * 解析谱文件文本。永不抛异常：坏文件返回 `{ ok: false, error, detail }`。
 */
export function parseScoreFile(text: string): ScoreFileParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      error: SCORE_FILE_ERROR.invalidJson,
      detail: error instanceof Error ? error.message : String(error)
    };
  }
  try {
    return { ok: true, file: canonScoreFile(raw) };
  } catch (error) {
    if (isValidationError(error)) return { ok: false, error: error.code, detail: error.detail };
    return {
      ok: false,
      error: SCORE_FILE_ERROR.internalError,
      detail: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * 解析内置谱文件清单（`public/scores/index.json`）。
 *
 * 同时接受 `{ files: [...] }` 与裸数组两种形态：手写清单时少一层嵌套更省事，
 * 但生成脚本写出的是带 format / version 的对象。
 */
export function parseScoreIndex(raw: unknown): ScoreIndexParseResult {
  const code = SCORE_FILE_ERROR.indexInvalid;
  try {
    const list = Array.isArray(raw) ? raw : asRecord(raw, code, '$').files;
    const nodes = asArray(list, code, 'files');
    const files = nodes.map((item, index) => {
      const node = asRecord(item, code, `files[${index}]`);
      const entry: ScoreIndexEntry = {
        id: asString(node.id, code, `files[${index}].id`),
        title: asString(node.title, code, `files[${index}].title`),
        kind: asEnum(node.kind, ['editor', 'concert', 'tab', 'drum', 'band'] as const, code, `files[${index}].kind`),
        path: asString(node.path, code, `files[${index}].path`),
        summary: asString(node.summary, code, `files[${index}].summary`)
      };
      if (!entry.path.startsWith('/')) invalid(code, `files[${index}].path must be absolute`);
      const composer = optionalString(node.composer, code, `files[${index}].composer`);
      if (composer !== undefined) entry.composer = composer;
      const instrument = optionalEnum(
        node.instrument,
        ['vocal', 'piano', 'guitar', 'bass', 'keyboard', 'drum'] as const,
        code,
        `files[${index}].instrument`
      );
      if (instrument !== undefined) entry.instrument = instrument;
      return entry;
    });
    return { ok: true, files };
  } catch (error) {
    if (isValidationError(error)) return { ok: false, error: error.code, detail: error.detail };
    return {
      ok: false,
      error: SCORE_FILE_ERROR.internalError,
      detail: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * 谱文件路径白名单：`/scores/<name>.json`。
 *
 * `?file=` 来自 URL，直接拿去 fetch 等于把「任意路径请求」交给外部输入。
 * 这里只放行内置谱目录下的 JSON，别的路径一律当坏参数处理。
 */
export function isScoreFilePath(value: unknown): value is string {
  return typeof value === 'string' && /^\/scores\/[A-Za-z0-9._-]+\.json$/.test(value);
}

/** 两位补零。 */
function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 由谱名 + 日期生成下载文件名（例如 `悲怆-第三乐章-20261130.anon.json`）。
 *
 * 保留各语言的字母（中文谱名不该变成 `untitled`），只把文件系统不友好的字符
 * 折成 `-`；空谱名退回 `anon-score`。
 */
export function buildScoreFileName(title: string, date: Date = new Date()): string {
  const slug = title
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const stamp = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`;
  return `${slug || 'anon-score'}-${stamp}${SCORE_FILE_EXTENSION}`;
}

/** 由标题 + 内容构造一份 editor 谱文件的完整信封（保存按钮与测试共用）。 */
export function createEditorScoreFile(
  editor: EditorScoreContent,
  options: {
    title: string;
    savedAt?: string;
    source?: string;
    summary?: string;
    instrument?: 'piano' | 'bass';
  } = { title: '' }
): AnonEditorScoreFile {
  return {
    format: SCORE_FILE_FORMAT,
    version: SCORE_FILE_VERSION,
    title: options.title.trim() || 'anon-score',
    savedAt: options.savedAt ?? new Date().toISOString(),
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.summary !== undefined ? { summary: options.summary } : {}),
    kind: 'editor',
    // 显式传了 instrument 才写：不传时与旧文件逐字节一致（钢琴 = 缺省）
    editor: options.instrument !== undefined ? { ...editor, instrument: options.instrument } : editor
  };
}

/** 由 Score + 力度文件构造一份 concert 谱文件的完整信封。 */
export function createConcertScoreFile(
  concert: ConcertScoreContent,
  options: { title: string; savedAt?: string; source?: string; summary?: string }
): AnonConcertScoreFile {
  return {
    format: SCORE_FILE_FORMAT,
    version: SCORE_FILE_VERSION,
    title: options.title.trim() || concert.score.title || 'anon-score',
    savedAt: options.savedAt ?? new Date().toISOString(),
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.summary !== undefined ? { summary: options.summary } : {}),
    kind: 'concert',
    concert
  };
}

/**
 * 由一份六线谱构造 `kind: 'tab'` 谱文件的完整信封（编辑器吉他视图的保存按钮与测试共用）。
 *
 * 标题优先级：显式 `options.title` > 谱内 `tab.title` > `anon-score`。
 */
export function createTabScoreFile(
  tab: TabScore,
  options: { title: string; savedAt?: string; source?: string; summary?: string } = { title: '' }
): AnonTabScoreFile {
  return {
    format: SCORE_FILE_FORMAT,
    version: SCORE_FILE_VERSION,
    title: options.title.trim() || tab.title || 'anon-score',
    savedAt: options.savedAt ?? new Date().toISOString(),
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.summary !== undefined ? { summary: options.summary } : {}),
    kind: 'tab',
    tab
  };
}

/**
 * 由一份鼓谱构造 `kind: 'drum'` 谱文件的完整信封。
 *
 * 标题优先级与 tab 相同：显式 `options.title` > 谱内 `drum.title` > `anon-score`。
 */
export function createDrumScoreFile(
  drum: DrumScore,
  options: { title: string; savedAt?: string; source?: string; summary?: string } = { title: '' }
): AnonDrumScoreFile {
  return {
    format: SCORE_FILE_FORMAT,
    version: SCORE_FILE_VERSION,
    title: options.title.trim() || drum.title || 'anon-score',
    savedAt: options.savedAt ?? new Date().toISOString(),
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.summary !== undefined ? { summary: options.summary } : {}),
    kind: 'drum',
    drum
  };
}
