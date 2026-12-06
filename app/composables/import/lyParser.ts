/**
 * LilyPond 源文件（Mutopia 1.6 风格）解析器 —— 把 `.ly` 变成 Score 模型。
 *
 * 为什么需要它：MIDI 只表达「什么音在什么时候响」，不表达三连音编号、连音线、
 * 装饰音、断奏点这些**记谱**信息。此前的做法是用 MIDI 时值反推三连音
 * （`inferTuplet`），结果把普通八分音符判成三连音，2503 个事件里 1872 个挂着
 * 「3」。`.ly` 才是记谱的权威源。
 *
 * 支持本曲用到的子集：\relative、\key/\time/\clef/\partial、\times n/d、
 * \grace、和弦 `<...>`、同时声部 `<{...} \\ {...}>`、休止 r/R/s、连音线 `()`、
 * 延音线 `~`、断奏 `-.` / `^.`、\trill / \fermata、力度 \p \f \sf \fp 与
 * Scheme 文字记号 `#'(italic "cresc.")`。
 *
 * 纯函数、无 Vue 依赖（可被 Node 直接 import），供构建脚本与测试使用。
 */
import type {
  ClefLike,
  DynamicMarkInput,
  Measure,
  NoteEvent,
  Part,
  Pitch,
  Score,
  TimeSignature,
  TupletMark
} from '../scoreModel.ts';
import { frac } from '../scoreModel.ts';
import { clefSpecValue, parseClefName } from '../render/clefMapping.ts';

/** 解析结果里附带的自检统计（构建脚本会打印，测试直接断言）。 */
export interface LyParseStats {
  measureCounts: Record<string, number>;
  noteEvents: number;
  pitchCount: number;
  tupletGroups: number;
  tupletEvents: number;
  slurPairs: number;
  slurStarts: number;
  slurEnds: number;
  ties: number;
  graceGroups: number;
  graceNotes: number;
  articulations: Record<string, number>;
  dynamics: number;
  accidentals: number;
  clefMarks: number;
  measureIssues: string[];
  warnings: string[];
  /** 每个声部每个小节的时值总和（拍），用于测试核对。 */
  measureSums: Record<string, number[]>;
}

/** 解析结果。 */
export interface LyParseResult {
  score: Score;
  dynamics: { source: string; count: number; counts: Record<string, number>; marks: DynamicMarkInput[] };
  clefs: Array<{ part: 'up' | 'down'; measure: number; offset: number; clef: ClefLike }>;
  stats: LyParseStats;
}

interface PitchSpec {
  letter: number;
  alter: number;
  octaves: number;
  value?: number;
  dots: number;
  /** `!`：强制画出临时记号（不改变音名本身的升降，`bes!` 仍是降 B）。 */
  forced?: boolean;
}

interface ParseContext {
  text: string;
  pos: number;
  partId: 'up' | 'down';
  staff: number;
  keySignature: number;
  timeSignature: TimeSignature;
  pickupQuarters: number;
  referenceOctave: number;
  measures: Map<number, NoteEvent[]>;
  dynamics: DynamicMarkInput[];
  clefs: Array<{ part: 'up' | 'down'; measure: number; offset: number; clef: ClefLike }>;
  stats: LyParseStats;
  /** 小节内被「走到」的最远位置（四分音符数）：休止/跳过也算，用来核对小节是否合拍。 */
  coverage: Map<number, number>;
  /** 小节内临时记号状态：`measure:letter:octave` -> alter。 */
  accidentalState: Map<string, number>;
}

/** 一个「时间流」：一个声部正在写的那条线。 */
interface Stream {
  measureIndex: number;
  cursor: number;
  voice: number;
  lastStep: number;
  lastWritten: { value: number; dots: number };
  tuplet?: { num: number; den: number; factor: number; mark: TupletMark };
  pendingSlurEnd: boolean;
  graceMode: boolean;
  gracePitches: Pitch[];
  graceSlur: boolean;
  lastEvent?: NoteEvent;
  /** `s1*2` 这类跳过整小节的写法已经把时间推到小节线上，紧随的 `|` 不能再算一小节。 */
  skipLandedOnBarline?: boolean;
  ctx: ParseContext;
}

const LETTERS: Record<string, number> = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };
const LETTER_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const TICKS_PER_QUARTER = 384;
const EPS = 1e-9;

/** 小节长度（四分音符数）：弱起小节短，其余 2/2 = 4 拍。 */
function measureLength(index: number, pickupQuarters: number): number {
  return index === 0 && pickupQuarters > 0 ? pickupQuarters : 4;
}

/** 写成时值 -> 四分音符数（1 = 全音符 = 4 拍，附点按 1.5、1.75 …）。 */
function writtenQuarters(value: number, dots: number): number {
  let base = 4 / value;
  let add = base / 2;
  for (let i = 0; i < dots; i += 1) {
    base += add;
    add /= 2;
  }
  return base;
}

/** 全音阶步进 + 变化音 -> MIDI。 */
function diatonicMidi(step: number, alter: number): number {
  const letter = ((step % 7) + 7) % 7;
  const octave = Math.round((step - letter) / 7);
  return 12 * (octave + 1) + LETTER_SEMITONES[letter]! + alter;
}

/** 调号（五度圈）下某个字母的默认升降。 */
function keySignatureAlter(fifths: number, letter: number): number {
  const flats = [6, 2, 5, 1, 4, 0, 3];
  const sharps = [3, 0, 4, 1, 5, 2, 6];
  if (fifths < 0) return flats.slice(0, -fifths).includes(letter) ? -1 : 0;
  if (fifths > 0) return sharps.slice(0, fifths).includes(letter) ? 1 : 0;
  return 0;
}

class Scanner {
  private readonly ctx: ParseContext;

  constructor(ctx: ParseContext) {
    this.ctx = ctx;
  }

  skip(): void {
    const text = this.ctx.text;
    while (this.ctx.pos < text.length) {
      const char = text[this.ctx.pos]!;
      if (char === '%') {
        while (this.ctx.pos < text.length && text[this.ctx.pos] !== '\n') this.ctx.pos += 1;
        continue;
      }
      if (/\s/.test(char)) {
        this.ctx.pos += 1;
        continue;
      }
      break;
    }
  }

  peek(): string {
    this.skip();
    return this.ctx.text[this.ctx.pos] ?? '';
  }

  /** 从当前位置往后第 count 个非空白字符。 */
  peekAfter(count: number): string {
    let pos = this.ctx.pos;
    let seen = 0;
    const text = this.ctx.text;
    while (pos < text.length) {
      const char = text[pos]!;
      if (/\s/.test(char)) {
        pos += 1;
        continue;
      }
      if (seen === count) return char;
      seen += 1;
      pos += 1;
    }
    return '';
  }

  next(): string {
    this.skip();
    const char = this.ctx.text[this.ctx.pos] ?? '';
    if (char) this.ctx.pos += 1;
    return char;
  }

  match(text: string): boolean {
    this.skip();
    if (this.ctx.text.startsWith(text, this.ctx.pos)) {
      this.ctx.pos += text.length;
      return true;
    }
    return false;
  }

  command(): string {
    if (this.ctx.text[this.ctx.pos] === '\\') this.ctx.pos += 1;
    let name = '';
    while (/[a-zA-Z]/.test(this.ctx.text[this.ctx.pos] ?? '')) {
      name += this.ctx.text[this.ctx.pos];
      this.ctx.pos += 1;
    }
    return name;
  }

  /** 当前扫描位置（供调用方回看刚过去的字符）。 */
  get position(): number {
    return this.ctx.pos;
  }

  /** 不跳空白的字符查看（音名后缀必须紧贴音名，跨空白会把下一个音吃掉）。 */
  rawPeek(offset = 0): string {
    return this.ctx.text[this.ctx.pos + offset] ?? '';
  }

  /** 不跳空白的匹配。 */
  matchRaw(text: string): boolean {
    if (this.ctx.text.startsWith(text, this.ctx.pos)) {
      this.ctx.pos += text.length;
      return true;
    }
    return false;
  }

  /** 读 `#'(...)` / `#'word` 的原文。 */
  scheme(): string {
    if (this.ctx.text[this.ctx.pos] === '#') this.ctx.pos += 1;
    if (this.ctx.text[this.ctx.pos] === "'") this.ctx.pos += 1;
    if (this.ctx.text[this.ctx.pos] !== '(') return this.word();
    let depth = 0;
    let out = '';
    while (this.ctx.pos < this.ctx.text.length) {
      const char = this.ctx.text[this.ctx.pos]!;
      out += char;
      this.ctx.pos += 1;
      if (char === '(') depth += 1;
      if (char === ')') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    return out;
  }

  /**
   * 读谱号名：可以是不带引号的裸词（`\clef treble`），也可以是 LilyPond 的
   * 带引号写法（`\clef "treble^8"` / `\clef "bass_8"`）。
   *
   * 为什么不能直接用 `word()`：它在 `"` 处停下，八度后缀 `^8` / `_8` 会被丢掉，
   * 于是 8va/8vb 会被当成普通谱号（音域整体错八度）。这里的字符集只覆盖谱号名
   * 可能出现的字符，不会把后面的音名/命令吃进来。
   */
  clefName(): string {
    this.skip();
    const text = this.ctx.text;
    if (text[this.ctx.pos] === '"') {
      this.ctx.pos += 1;
      let out = '';
      while (this.ctx.pos < text.length && text[this.ctx.pos] !== '"') {
        out += text[this.ctx.pos];
        this.ctx.pos += 1;
      }
      if (text[this.ctx.pos] === '"') this.ctx.pos += 1;
      return out;
    }
    let out = '';
    while (/[A-Za-z0-9_^+]/.test(text[this.ctx.pos] ?? '')) {
      out += text[this.ctx.pos];
      this.ctx.pos += 1;
    }
    return out;
  }

  digits(): string {
    let out = '';
    while (/[0-9]/.test(this.ctx.text[this.ctx.pos] ?? '')) {
      out += this.ctx.text[this.ctx.pos];
      this.ctx.pos += 1;
    }
    return out;
  }

  word(): string {
    let out = '';
    while (/[a-zA-Z-]/.test(this.ctx.text[this.ctx.pos] ?? '')) {
      out += this.ctx.text[this.ctx.pos];
      this.ctx.pos += 1;
    }
    return out;
  }

  toLineEnd(): void {
    while (this.ctx.pos < this.ctx.text.length && this.ctx.text[this.ctx.pos] !== '\n') this.ctx.pos += 1;
  }
}

/** 解析一个音名（含 `is` / `es` / `!`、八度记号、时值、附点）。 */
function readPitch(scanner: Scanner): PitchSpec | null {
  const char = scanner.peek();
  if (!(char in LETTERS)) return null;
  scanner.next();
  const letter = LETTERS[char]!;
  let alter = 0;
  let forced = false;
  // 后缀必须紧贴音名：`d es` 里 `d` 不能把后面的 `es` 当成降号吃掉
  if (scanner.matchRaw('isis')) alter = 2;
  else if (scanner.matchRaw('is')) alter = 1;
  else if (scanner.matchRaw('es')) alter = -1;
  else if (scanner.matchRaw('s')) alter = -1;
  // `!` 只表示「强制画出临时记号」，不改变音名本身（`bes!` 仍是降 B）
  if (scanner.matchRaw('!')) forced = true;

  let octaves = 0;
  for (;;) {
    const mark = scanner.rawPeek();
    if (mark === "'") {
      octaves += 1;
      scanner.next();
    } else if (mark === ',') {
      octaves -= 1;
      scanner.next();
    } else break;
  }

  let digits = scanner.digits();
  // `bes'!2`：`!` 是「强制画记号」，不改音名；时值可能跟在记号后面
  if (scanner.matchRaw('!')) {
    forced = true;
    if (!digits) digits = scanner.digits();
  }
  let dots = 0;
  while (scanner.rawPeek() === '.') {
    dots += 1;
    scanner.next();
  }
  return { letter, alter, octaves, value: digits ? Number(digits) : undefined, dots, forced };
}

/**
 * 按 \relative 规则把音名落到绝对八度。
 * 有八度记号：相对 `\relative` 的基准音；没有：取离上一个音最近的八度（[-3,3]）。
 */
function resolveStep(stream: Stream, spec: PitchSpec): number {
  const natural = spec.letter;
  // 先按「离上一个音最近」定八度（LilyPond 的 [-3,3] 规则），再叠加八度记号
  let octave = Math.round((stream.lastStep - natural) / 7);
  while (octave * 7 + natural - stream.lastStep > 3) octave -= 1;
  while (octave * 7 + natural - stream.lastStep < -3) octave += 1;
  const nearest = octave;
  const marked = nearest + spec.octaves;
  return marked * 7 + natural;
}

function newStream(ctx: ParseContext, voice: number, lastStep: number): Stream {
  return {
    measureIndex: 0,
    cursor: 0,
    voice,
    lastStep,
    lastWritten: { value: 4, dots: 0 },
    pendingSlurEnd: false,
    graceMode: false,
    gracePitches: [],
    graceSlur: false,
    ctx
  };
}

function cloneStream(stream: Stream, voice: number): Stream {
  return {
    ...stream,
    voice,
    gracePitches: [],
    graceSlur: false,
    lastEvent: undefined
  };
}

/** 事件按 (voice, offset) 顺序插入小节。 */
function pushEvent(stream: Stream, event: NoteEvent): void {
  const list = stream.ctx.measures.get(stream.measureIndex) ?? [];
  let insertAt = list.length;
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index]!;
    if (item.voice === event.voice && item.offset > event.offset) {
      insertAt = index;
      break;
    }
  }
  list.splice(insertAt, 0, event);
  stream.ctx.measures.set(stream.measureIndex, list);
  stream.lastEvent = event;
}

/** 当前写成时值（没写就用上一个）。 */
function currentWritten(stream: Stream, spec?: PitchSpec): { value: number; dots: number } {
  if (spec?.value) {
    stream.lastWritten = { value: spec.value, dots: spec.dots };
    return stream.lastWritten;
  }
  return stream.lastWritten;
}

/** 计算临时记号（按小节内累计状态），返回需要画的记号。 */
function accidentalFor(ctx: ParseContext, measure: number, spec: PitchSpec, step: number): Pitch['accidental'] {
  const octave = Math.floor(step / 7);
  const key = `${measure}:${spec.letter}:${octave}`;
  const keyAlter = keySignatureAlter(ctx.keySignature, spec.letter);
  const expected = ctx.accidentalState.get(key) ?? keyAlter;
  if (spec.alter === expected) {
    if (!spec.forced) return undefined;
    // `bes!` 这类强制记号：即使与调号一致也要画出来
    ctx.stats.accidentals += 1;
    return spec.alter > 0 ? 'sharp' : spec.alter < 0 ? 'flat' : 'natural';
  }
  ctx.accidentalState.set(key, spec.alter);
  ctx.stats.accidentals += 1;
  switch (spec.alter - keyAlter) {
    case 1:
      return 'sharp';
    case 2:
      return 'double-sharp';
    case -1:
      return 'flat';
    case -2:
      return 'double-flat';
    default:
      return 'natural';
  }
}

/** 发一个事件（音符或休止），必要时跨小节拆分。 */
function emit(stream: Stream, pitches: Pitch[], quarters: number, isRest: boolean): void {
  let remaining = quarters;
  let segment = 0;
  while (remaining > EPS) {
    const length = measureLength(stream.measureIndex, stream.ctx.pickupQuarters);
    const space = Math.max(0, length - stream.cursor);
    const chunk = Math.min(remaining, space > EPS ? space : remaining);
    const event: NoteEvent = {
      id: `n-${stream.ctx.partId}-${stream.measureIndex}-${Math.round(stream.cursor * TICKS_PER_QUARTER)}-${stream.voice}`,
      kind: isRest ? 'rest' : 'note',
      offset: Math.round(stream.cursor * TICKS_PER_QUARTER),
      onset: 0,
      duration: frac(Math.max(1, Math.round(chunk * TICKS_PER_QUARTER)), TICKS_PER_QUARTER),
      pitches: isRest ? [] : pitches.map(pitch => ({ ...pitch })),
      voice: stream.voice,
      staff: stream.ctx.staff
    };
    if (stream.tuplet) event.tuplet = { num: stream.tuplet.mark.num, den: stream.tuplet.mark.den };
    if (stream.pendingSlurEnd) {
      event.slurEnd = true;
      stream.pendingSlurEnd = false;
    }
    if (stream.gracePitches.length > 0) {
      event.grace = { pitches: stream.gracePitches.map(pitch => ({ ...pitch })) };
      stream.ctx.stats.graceGroups += 1;
      stream.ctx.stats.graceNotes += stream.gracePitches.length;
      stream.gracePitches = [];
      if (stream.graceSlur) {
        event.slurStart = true;
        stream.graceSlur = false;
      }
    }
    if (segment > 0 && !isRest) {
      const list = stream.ctx.measures.get(stream.measureIndex) ?? [];
      const previous = [...list].reverse().find(item => item.voice === stream.voice && item.kind === 'note');
      if (previous) for (const pitch of previous.pitches) pitch.tieToNext = true;
    }
    pushEvent(stream, event);
    stream.cursor += chunk;
    remaining -= chunk;
    segment += 1;
    if (stream.cursor >= length - EPS && remaining > EPS) {
      stream.measureIndex += 1;
      stream.cursor = 0;
    }
  }
}

/** 只推进时间（`s` 跳过、跨小节）。 */
function advanceTime(stream: Stream, quarters: number): void {
  let remaining = quarters;
  while (remaining > EPS) {
    const length = measureLength(stream.measureIndex, stream.ctx.pickupQuarters);
    const space = length - stream.cursor;
    if (remaining < space - EPS) {
      stream.cursor += remaining;
      break;
    }
    if (Math.abs(remaining - space) <= EPS) {
      // 恰好填满小节：停在小节线上，随后的 `|` 负责推进小节号
      stream.cursor = length;
      break;
    }
    remaining -= space;
    stream.measureIndex += 1;
    stream.cursor = 0;
  }
}

/** 把一个音名变成 Pitch。 */
function makePitch(stream: Stream, spec: PitchSpec): Pitch {
  const step = resolveStep(stream, spec);
  stream.lastStep = step;
  const pitch: Pitch = {
    midi: diatonicMidi(step, spec.alter),
    spelling: { letter: spec.letter, alter: spec.alter }
  };
  const accidental = accidentalFor(stream.ctx, stream.measureIndex, spec, step);
  if (accidental) pitch.accidental = accidental;
  return pitch;
}

/** 加一个音（或和弦）到流里。 */
function addNote(stream: Stream, specs: PitchSpec[]): void {
  const written = currentWritten(
    stream,
    specs.find(spec => spec.value)
  );
  const factor = stream.tuplet?.factor ?? 1;
  const quarters = writtenQuarters(written.value, written.dots) * factor;
  const pitches = specs.map(spec => makePitch(stream, spec));

  if (stream.graceMode) {
    stream.gracePitches.push(...pitches);
    return;
  }
  stream.ctx.stats.noteEvents += 1;
  stream.ctx.stats.pitchCount += pitches.length;
  emit(stream, pitches, quarters, false);
}

/** 加一个休止（`r` / `R` 可见，`s` 不可见）。 */
function addRest(stream: Stream, visible: boolean, written?: { value: number; dots: number }): void {
  const value = written ?? currentWritten(stream);
  const factor = stream.tuplet?.factor ?? 1;
  const quarters = writtenQuarters(value.value, value.dots) * factor;
  if (!visible) {
    stream.pendingSlurEnd = false;
    advanceTime(stream, quarters);
    return;
  }
  emit(stream, [], quarters, true);
}

/** 记录一个力度 / 文字记号。 */
function addDynamic(stream: Stream, text: string, kindHint?: DynamicMarkInput['kind']): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  let kind: DynamicMarkInput['kind'] = kindHint ?? 'text';
  if (!kindHint) {
    if (/^(pp|p|mp|mf|f|ff|fff)$/.test(trimmed)) kind = 'level';
    else if (/^(sfz|sf|fp)$/.test(trimmed)) kind = 'accent';
    else if (/^(cresc\.?|decresc\.?|calando)$/i.test(trimmed)) kind = 'ramp';
  }
  stream.ctx.dynamics.push({
    part: stream.ctx.partId,
    measure: stream.measureIndex + 1,
    offset: Number(stream.cursor.toFixed(6)),
    text: trimmed,
    kind
  });
}

/** 从 Scheme 文本里抽引号中的文字。 */
function schemeStrings(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/"([^"]*)"/g)) out.push(match[1] ?? '');
  return out;
}

/** 处理 Scheme 记号（`^#'(bold "Allegro")` / `_#'(columns (dynamic "p") (italic " dolce"))`）。 */
function handleScheme(stream: Stream, scheme: string): void {
  const strings = schemeStrings(scheme);
  if (!strings.length) return;
  if (scheme.includes('dynamic')) {
    for (const text of strings) addDynamic(stream, text);
    return;
  }
  for (const text of strings) {
    if (/^(pp|p|mp|mf|f|ff|fff|sfz|sf|fp)$/.test(text.trim())) addDynamic(stream, text);
    else addDynamic(stream, text, 'text');
  }
}

const ARTICULATIONS = new Set(['staccato', 'trill', 'fermata']);

function addArticulation(stream: Stream, name: string): void {
  if (!stream.lastEvent || !ARTICULATIONS.has(name)) return;
  const articulation = name as 'staccato' | 'trill' | 'fermata';
  const list = stream.lastEvent.articulations ?? [];
  if (!list.includes(articulation)) list.push(articulation);
  stream.lastEvent.articulations = list;
  stream.ctx.stats.articulations[articulation] = (stream.ctx.stats.articulations[articulation] ?? 0) + 1;
}

/** 解析 `{ ... }`（透明分组，时间继续往前走）。 */
function parseGroup(stream: Stream, scanner: Scanner): void {
  if (scanner.peek() !== '{') return;
  scanner.next();
  parseMusic(stream, scanner, { stopVoiceSeparator: false });
  scanner.match('}');
}

/** 解析 `\times n/d { ... }`。 */
function parseTuplet(stream: Stream, scanner: Scanner): void {
  scanner.skip();
  const num = Number(scanner.digits() || '0');
  scanner.match('/');
  const den = Number(scanner.digits() || '1');
  if (!num || !den) {
    parseGroup(stream, scanner);
    return;
  }
  const previous = stream.tuplet;
  stream.tuplet = { num, den, factor: num / den, mark: { num, den } };
  stream.ctx.stats.tupletGroups += 1;
  parseGroup(stream, scanner);
  stream.tuplet = previous;
}

/** 解析 `\grace { ... }`：收集音高，不推进时间。 */
function parseGrace(stream: Stream, scanner: Scanner): void {
  const outerPitches = stream.gracePitches;
  const outerSlur = stream.graceSlur;
  const wasGrace = stream.graceMode;
  stream.graceMode = true;
  stream.gracePitches = [];
  stream.graceSlur = false;
  if (scanner.peek() === '{') parseGroup(stream, scanner);
  const collected = stream.gracePitches;
  const collectedSlur = stream.graceSlur;
  stream.graceMode = wasGrace;
  stream.gracePitches = outerPitches;
  stream.gracePitches.push(...collected);
  stream.graceSlur = outerSlur || collectedSlur;
}

/** 解析和弦 `<c es g>`。 */
function parseChord(stream: Stream, scanner: Scanner): void {
  scanner.next();
  const specs: PitchSpec[] = [];
  let slurStart = false;
  let slurEnd = false;
  for (;;) {
    const char = scanner.peek();
    if (!char || char === '>') break;
    if (char === '\\') {
      const command = scanner.command();
      if (/^(pp|p|mp|mf|f|ff|sf|sfz|fp)$/.test(command)) addDynamic(stream, command);
      else if (/^(trill|fermata)$/.test(command)) addArticulation(stream, command);
      continue;
    }
    if (char === '(') {
      slurStart = true;
      scanner.next();
      continue;
    }
    if (char === ')') {
      slurEnd = true;
      scanner.next();
      continue;
    }
    if (char === '-' || char === '^' || char === '_') {
      scanner.next();
      const mark = scanner.peek();
      if (mark === '.') {
        scanner.next();
        addArticulation(stream, 'staccato');
      } else if (mark === '#') handleScheme(stream, scanner.scheme());
      continue;
    }
    const spec = readPitch(scanner);
    if (spec) specs.push(spec);
    else scanner.next();
  }
  scanner.match('>');
  if (!specs.length) return;

  const written = currentWritten(
    stream,
    specs.find(spec => spec.value)
  );
  const factor = stream.tuplet?.factor ?? 1;
  const quarters = writtenQuarters(written.value, written.dots) * factor;
  let firstStep = stream.lastStep;
  const pitches = specs.map((spec, index) => {
    const pitch = makePitch(stream, spec);
    if (index === 0) firstStep = stream.lastStep;
    return pitch;
  });
  // LilyPond 的相对音高：和弦之后的参考音是和弦的**第一个**音，不是最后一个
  stream.lastStep = firstStep;

  if (stream.graceMode) {
    stream.gracePitches.push(...pitches);
    return;
  }
  stream.ctx.stats.noteEvents += 1;
  stream.ctx.stats.pitchCount += pitches.length;
  emit(stream, pitches, quarters, false);
  const event = stream.lastEvent;
  if (event) {
    if (slurStart || stream.graceSlur) event.slurStart = true;
    if (slurEnd) event.slurEnd = true;
  }
}

/** 解析同时发声的声部 `< { ... } \\ { ... } >`。 */
function parseSimultaneous(stream: Stream, scanner: Scanner): void {
  scanner.next();
  const branches: Stream[] = [];
  for (;;) {
    const branch = cloneStream(stream, stream.voice + branches.length);
    if (scanner.peek() === '{') parseGroup(branch, scanner);
    else parseMusic(branch, scanner, { stopVoiceSeparator: true });
    branches.push(branch);
    scanner.skip();
    if (scanner.peekAfter(0) === '\\' && scanner.peekAfter(1) === '\\') {
      scanner.next();
      scanner.next();
      continue;
    }
    break;
  }
  scanner.match('>');
  let furthest = branches[0]!;
  for (const branch of branches) {
    if (branch.measureIndex * 16 + branch.cursor > furthest.measureIndex * 16 + furthest.cursor) furthest = branch;
  }
  stream.measureIndex = furthest.measureIndex;
  stream.cursor = furthest.cursor;
  stream.lastStep = furthest.lastStep;
  stream.lastWritten = furthest.lastWritten;
  stream.pendingSlurEnd = furthest.pendingSlurEnd;
}

/** 处理 `\` 命令。 */
function parseCommand(stream: Stream, scanner: Scanner): void {
  const command = scanner.command();
  if (!command) return;
  if (/^(pp|p|mp|mf|f|ff|sf|sfz|fp)$/.test(command)) {
    addDynamic(stream, command);
    return;
  }
  switch (command) {
    case 'times':
      parseTuplet(stream, scanner);
      return;
    case 'grace':
      parseGrace(stream, scanner);
      return;
    case 'trill':
    case 'fermata':
      addArticulation(stream, command);
      return;
    case 'clef': {
      scanner.skip();
      const name = scanner.clefName();
      // `treble` / `bass` / `alto` / `tenor` / `G` / `F` / `C`，可带 `^8`（8va）或 `_8`（8vb）
      const spec = parseClefName(name);
      if (!spec) {
        // 自检告警只给构建脚本 / 测试看，保持 ASCII（i18n 测试禁止源码里写死中文文案）
        stream.ctx.stats.warnings.push(`unknown clef "${name}" (keeping current clef)`);
        return;
      }
      stream.ctx.clefs.push({
        part: stream.ctx.partId,
        measure: stream.measureIndex + 1,
        offset: Number(stream.cursor.toFixed(6)),
        clef: clefSpecValue(spec)
      });
      stream.ctx.stats.clefMarks += 1;
      return;
    }
    case 'key': {
      const char = scanner.next();
      const minor = scanner.match('\\minor') || scanner.match('minor');
      const major: Record<string, number> = { c: 0, g: 1, d: 2, a: 3, e: 4, b: 5, f: -1 };
      const minorTable: Record<string, number> = { a: 0, e: 1, b: 2, f: -4, c: -3, g: -2, d: -1 };
      stream.ctx.keySignature = (minor ? minorTable : major)[char] ?? stream.ctx.keySignature;
      return;
    }
    case 'time': {
      const num = Number(scanner.digits() || '2');
      scanner.match('/');
      const den = Number(scanner.digits() || '2');
      stream.ctx.timeSignature = { num, den };
      return;
    }
    case 'partial': {
      scanner.skip();
      const digits = scanner.digits();
      let dots = 0;
      while (scanner.peek() === '.') {
        dots += 1;
        scanner.next();
      }
      if (digits) stream.ctx.pickupQuarters = writtenQuarters(Number(digits), dots);
      return;
    }
    case 'bar':
      scanner.skip();
      if (scanner.peek() === '"') {
        scanner.next();
        while (scanner.peek() !== '"' && scanner.peek()) scanner.next();
        scanner.next();
      }
      return;
    case 'stemUp':
    case 'stemDown':
    case 'stemBoth':
    case 'stemNeutral':
    case 'slurUp':
    case 'slurDown':
    case 'phrasingSlurUp':
    case 'notes':
    case 'relative':
      return;
    case 'property':
    case 'override':
    case 'revert':
    case 'set':
      scanner.toLineEnd();
      return;
    default:
      stream.ctx.stats.warnings.push(`unknown command \\${command}`);
      return;
  }
}

/** 解析一段音乐直到 `}` / 声部分隔符。 */
function parseMusic(stream: Stream, scanner: Scanner, options: { stopVoiceSeparator: boolean }): void {
  for (;;) {
    const char = scanner.peek();
    if (!char) return;
    if (char === '}') return;
    if (char === '\\' && scanner.peekAfter(1) === '\\') {
      if (options.stopVoiceSeparator) return;
      scanner.next();
      scanner.next();
      continue;
    }
    if (char === '\\') {
      parseCommand(stream, scanner);
      continue;
    }
    if (char === '|') {
      scanner.next();
      stream.ctx.coverage.set(
        stream.measureIndex,
        Math.max(stream.ctx.coverage.get(stream.measureIndex) ?? 0, stream.cursor)
      );
      stream.measureIndex += 1;
      stream.cursor = 0;
      // 连音线可以跨小节：pendingSlurEnd 不能在小节线处丢掉
      // `.ly` 在行尾用 `%N` 标注小节号（多个声部时是 `%N (1)`）：用它自检小节对位
      const lineEnd = stream.ctx.text.indexOf('\n', scanner.position);
      const line = stream.ctx.text.slice(scanner.position, lineEnd < 0 ? undefined : lineEnd);
      // `.ly` 的 `%N` 标注的是刚结束的那一小节（弱起算第 0 小节），所以 N 对应 index = N + 1
      const comment = /^\s*%(\d+)\s*$/.exec(line);
      if (comment && Number(comment[1]) + 1 !== stream.measureIndex) {
        stream.ctx.stats.warnings.push(
          `${stream.ctx.partId}: barline comment ${comment[1]} != measure ${stream.measureIndex} [${line.trim().slice(0, 24)}]`
        );
      }
      continue;
    }
    if (char === '<') {
      const next = scanner.peekAfter(1);
      if (next === '{' || next === '\\') parseSimultaneous(stream, scanner);
      else parseChord(stream, scanner);
      continue;
    }
    if (char === '{') {
      parseGroup(stream, scanner);
      continue;
    }
    if (char === '(') {
      scanner.next();
      if (stream.graceMode) stream.graceSlur = true;
      else if (stream.lastEvent) stream.lastEvent.slurStart = true;
      continue;
    }
    if (char === ')') {
      scanner.next();
      if (stream.graceMode) {
        // 装饰音内部的 `(` `)` 只是把装饰音连到主音，不单独计一对
        stream.graceSlur = false;
      } else {
        stream.pendingSlurEnd = true;
      }
      continue;
    }
    if (char === '~') {
      scanner.next();
      if (stream.lastEvent) {
        for (const pitch of stream.lastEvent.pitches) pitch.tieToNext = true;
        stream.ctx.stats.ties += 1;
      }
      continue;
    }
    if (char === '[' || char === ']') {
      scanner.next();
      continue;
    }
    if (char === '^' || char === '_') {
      scanner.next();
      const mark = scanner.peek();
      if (mark === '.') {
        scanner.next();
        addArticulation(stream, 'staccato');
      } else if (mark === '#') {
        handleScheme(stream, scanner.scheme());
      } else if (mark === '\\') {
        const name = scanner.command();
        if (ARTICULATIONS.has(name)) addArticulation(stream, name);
      }
      continue;
    }
    if (char === '-') {
      scanner.next();
      const mark = scanner.peek();
      if (mark === '.') {
        scanner.next();
        addArticulation(stream, 'staccato');
      } else if (mark === '^' || mark === '_') {
        scanner.next();
        const after = scanner.peek();
        if (after === '.') {
          scanner.next();
          addArticulation(stream, 'staccato');
        } else if (after === '#') {
          handleScheme(stream, scanner.scheme());
        } else if (after === '\\') {
          const name = scanner.command();
          if (ARTICULATIONS.has(name)) addArticulation(stream, name);
        }
      }
      continue;
    }
    if (char === 'r' || char === 'R' || char === 's') {
      scanner.next();
      const digits = scanner.digits();
      let dots = 0;
      while (scanner.peek() === '.') {
        dots += 1;
        scanner.next();
      }
      let multiplier = 1;
      if (scanner.match('*')) multiplier = Number(scanner.digits() || '1');
      const written = digits ? { value: Number(digits), dots } : currentWritten(stream);
      if (digits) stream.lastWritten = written;
      for (let i = 0; i < multiplier; i += 1) addRest(stream, char !== 's', written);
      continue;
    }
    if (char === '#') {
      handleScheme(stream, scanner.scheme());
      continue;
    }
    const spec = readPitch(scanner);
    if (spec) {
      addNote(stream, [spec]);
      continue;
    }
    scanner.next();
  }
}

/** 找 `name = \notes \relative …` 的谱体。 */
function findPartBody(source: string, name: string): { body: string; reference: string } | null {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*\\\\notes\\s*\\\\relative\\s+([a-g])([',]*)`);
  const match = pattern.exec(source);
  if (!match) return null;
  const brace = source.indexOf('{', match.index + match[0].length);
  if (brace < 0) return null;
  let depth = 0;
  for (let pos = brace; pos < source.length; pos += 1) {
    const char = source[pos]!;
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return { body: source.slice(brace + 1, pos), reference: `${match[1]}${match[2] ?? ''}` };
    }
  }
  return null;
}

/** 从 `\header` 里取字段并还原 LilyPond 的引号/重音转义。 */
function headerField(source: string, name: string): string | undefined {
  const match = new RegExp(`^\\s*${name}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`, 'm').exec(source);
  if (!match) return undefined;
  return match[1]!
    .replace(/``/g, '\u201c')
    .replace(/''/g, '\u201d')
    .replace(/\\'e/g, '\u00e9')
    .replace(/\\'/g, '\u00b4')
    .replace(/\\"/g, '\u201d')
    .replace(/\\\\/g, '\\');
}

/** 把一个声部的解析结果整理成 Measure[]。 */
function buildMeasures(ctx: ParseContext): Measure[] {
  const indexes = [...ctx.measures.keys()].sort((a, b) => a - b);
  const count = indexes.length ? indexes[indexes.length - 1]! + 1 : 0;
  const measures: Measure[] = [];
  let startTick = 0;
  const sums: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const flat = (ctx.measures.get(index) ?? []).slice();
    const voices: NoteEvent[][] = [];
    for (let voice = 0; voice < 4; voice += 1) {
      const list = flat.filter(event => event.voice === voice).sort((a, b) => a.offset - b.offset);
      if (list.length) voices.push(list);
    }
    const lengthQuarters = measureLength(index, ctx.pickupQuarters);
    const lengthTicks = Math.round(lengthQuarters * TICKS_PER_QUARTER);
    for (const list of voices) {
      for (const event of list) {
        event.onset = startTick + event.offset;
        if (event.tuplet) ctx.stats.tupletEvents += 1;
      }
    }
    // 用「时间走到了哪里」判断合拍：起唱较晚的声部（多声部里的第二声部）本来就不填满小节
    const coveredTicks = Math.round((ctx.coverage.get(index) ?? 0) * TICKS_PER_QUARTER);
    if (Math.abs(coveredTicks - lengthTicks) > 1.5) {
      ctx.stats.measureIssues.push(`${ctx.partId} m${index + 1}: ${coveredTicks} != ${lengthTicks}`);
    }
    sums.push(coveredTicks);
    measures.push({
      index,
      events: voices,
      keySignature: ctx.keySignature,
      timeSignature: { ...ctx.timeSignature },
      clef: ctx.partId === 'up' ? 'treble' : 'bass',
      lengthTicks,
      ...(index === count - 1 ? { barlineRight: 'final' as const } : {})
    });
    startTick += lengthTicks;
  }
  ctx.stats.measureSums[ctx.partId] = sums.map(value => Number((value / TICKS_PER_QUARTER).toFixed(4)));
  normalizeSlurs(measures, ctx);
  return measures;
}

/**
 * 让 slurStart / slurEnd 严格成对。
 *
 * 源文件里的 `)` 可能出现在装饰音之后（装饰音内部开的 `(` 不会落到事件上），
 * 直接渲染会出现「只有终点没有起点」的弧线。这里按时间顺序用栈配对：
 * 没有对应起点的终点直接去掉；结尾仍未闭合的起点也去掉。
 */
function normalizeSlurs(measures: Measure[], ctx: ParseContext): void {
  const events: NoteEvent[] = [];
  for (const measure of measures) for (const voice of measure.events) events.push(...voice);
  events.sort((a, b) => a.onset - b.onset || a.voice - b.voice);
  const stack: NoteEvent[] = [];
  let starts = 0;
  let ends = 0;
  for (const event of events) {
    if (event.slurStart) {
      stack.push(event);
      starts += 1;
    }
    if (event.slurEnd) {
      const opened = stack.pop();
      if (opened) {
        ends += 1;
      } else {
        delete event.slurEnd;
      }
    }
  }
  for (const event of stack) {
    delete event.slurStart;
    starts -= 1;
  }
  ctx.stats.slurStarts += starts;
  ctx.stats.slurEnds += ends;
}

/**
 * 解析整份 `.ly`（本曲的两只手：`top` / `bottom`）。
 *
 * 返回的 Score 还没有谱号合并（`clefs` 另行给出，交给 applyClefMarks），
 * 也没有 velocity —— 构建脚本会用力度记号算出来。
 */
export function parseLy(source: string): LyParseResult {
  const stats: LyParseStats = {
    measureCounts: {},
    noteEvents: 0,
    pitchCount: 0,
    tupletGroups: 0,
    tupletEvents: 0,
    slurPairs: 0,
    slurStarts: 0,
    slurEnds: 0,
    ties: 0,
    graceGroups: 0,
    graceNotes: 0,
    articulations: {},
    dynamics: 0,
    accidentals: 0,
    clefMarks: 0,
    measureIssues: [],
    warnings: [],
    measureSums: {}
  };
  const clefs: LyParseResult['clefs'] = [];
  const dynamics: DynamicMarkInput[] = [];
  const parts: Part[] = [];

  for (const [partId, name, staff, fallbackClef] of [
    ['up', 'top', 0, 'treble'],
    ['down', 'bottom', 1, 'bass']
  ] as const) {
    const found = findPartBody(source, name);
    if (!found) {
      stats.warnings.push(`missing part ${name}`);
      continue;
    }
    const markText = found.reference.replace(/[^',]/g, '');
    // `c'` = C4（中央 C），`c` = C3；八度记号直接加减
    const referenceOctave = 3 + markText.split('').reduce((sum, mark) => sum + (mark === "'" ? 1 : -1), 0);
    const ctx: ParseContext = {
      text: found.body,
      pos: 0,
      partId,
      staff,
      keySignature: 0,
      timeSignature: { num: 2, den: 2 },
      pickupQuarters: 0,
      referenceOctave,
      measures: new Map(),
      dynamics,
      clefs,
      stats,
      coverage: new Map(),
      accidentalState: new Map()
    };
    const scanner = new Scanner(ctx);
    const stream = newStream(ctx, 0, referenceOctave * 7);
    parseMusic(stream, scanner, { stopVoiceSeparator: false });
    ctx.coverage.set(stream.measureIndex, Math.max(ctx.coverage.get(stream.measureIndex) ?? 0, stream.cursor));
    const measures = buildMeasures(ctx);
    stats.measureCounts[partId] = measures.length;
    parts.push({ id: partId, clef: fallbackClef, measures });
  }

  stats.slurPairs = stats.slurStarts;
  stats.dynamics = dynamics.length;

  const counts: Record<string, number> = {};
  for (const mark of dynamics) counts[mark.text] = (counts[mark.text] ?? 0) + 1;

  const totalTicks = parts[0]?.measures.reduce((sum, measure) => sum + measure.lengthTicks, 0) ?? 0;
  const usPerQuarter = Math.round(60_000_000 / 216);

  const score: Score = {
    title: headerField(source, 'title') ?? 'Untitled',
    parts,
    tempoMap: [{ tick: 0, usPerQuarter }],
    ticksPerQuarter: TICKS_PER_QUARTER,
    totalTicks,
    pickupTicks: Math.round(
      (parts[0]?.measures[0]?.lengthTicks ?? 0) === 1536 ? 0 : (parts[0]?.measures[0]?.lengthTicks ?? 0)
    ),
    source: 'pathetique-3.ly'
  };
  const subtitle = headerField(source, 'subtitle');
  if (subtitle) score.subtitle = subtitle;
  const composer = headerField(source, 'composer');
  if (composer) score.composer = composer;
  const opus = headerField(source, 'opus');
  if (opus) score.opus = opus;
  const piece = headerField(source, 'piece');
  if (piece) score.piece = piece;

  return {
    score,
    dynamics: { source: 'pathetique-3.ly', count: dynamics.length, counts, marks: dynamics },
    clefs,
    stats
  };
}
