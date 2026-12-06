/**
 * 结构化乐谱模型：Score / Part / Measure / NoteEvent。
 *
 * 与 score.ts 里的扁平 `ScoreNote[]`（编辑器用的五档时值单音流）**并存**，互不替代：
 * 旧模型继续服务「示例旋律 + 键盘弹奏 + 反复记号」，新模型负责真实钢琴谱
 * （双谱表、小节、和弦、休止、附点、连音、力度）。
 *
 * 该模块刻意不导入 Vue / Nuxt，因此可以被普通 Node（type stripping）直接 import，
 * 供 tests/*.test.mjs 使用。模块内的相互引用一律写显式 `.ts` 后缀。
 */

/** 精确有理数（解决附点 / 三连音 / 4-5、4-7 连音的浮点漂移）。单位为「四分音符」。 */
export interface Fraction {
  readonly num: number;
  readonly den: number;
}

/** 求最大公约数（正整数）。 */
function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

/**
 * 构造既约分数。den 为 0 时退化为 0/1，保证后续运算不会产生 NaN。
 */
export function frac(num: number, den = 1): Fraction {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return { num: 0, den: 1 };
  const sign = den < 0 ? -1 : 1;
  const n = Math.round(num) * sign;
  const d = Math.abs(Math.round(den));
  if (n === 0) return { num: 0, den: 1 };
  const g = gcd(n, d);
  return { num: n / g, den: d / g };
}

/** 分数 -> 小数（仅供播放 / 排版使用，判定相等一律用 fracEquals）。 */
export function fracToNumber(value: Fraction): number {
  return value.num / value.den;
}

/** 分数加法。 */
export function fracAdd(a: Fraction, b: Fraction): Fraction {
  return frac(a.num * b.den + b.num * a.den, a.den * b.den);
}

/** 分数减法。 */
export function fracSub(a: Fraction, b: Fraction): Fraction {
  return frac(a.num * b.den - b.num * a.den, a.den * b.den);
}

/** 分数乘法。 */
export function fracMul(a: Fraction, b: Fraction): Fraction {
  return frac(a.num * b.num, a.den * b.den);
}

/** 分数除法（除数为 0 时返回 0）。 */
export function fracDiv(a: Fraction, b: Fraction): Fraction {
  if (b.num === 0) return frac(0);
  return frac(a.num * b.den, a.den * b.num);
}

/** 分数比较：a>b 返回正数，a<b 返回负数，相等返回 0。 */
export function fracCompare(a: Fraction, b: Fraction): number {
  return a.num * b.den - b.num * a.den;
}

/** 精确相等判定。 */
export function fracEquals(a: Fraction, b: Fraction): boolean {
  return a.num * b.den === b.num * a.den;
}

/** MIDI tick -> 分数（ticksPerQuarter 为每四分音符的 tick 数）。 */
export function fracFromTicks(ticks: number, ticksPerQuarter: number): Fraction {
  return frac(ticks, ticksPerQuarter);
}

/** 分数 -> tick 数（四舍五入到整数 tick）。 */
export function fracToTicks(value: Fraction, ticksPerQuarter: number): number {
  return Math.round((value.num * ticksPerQuarter) / value.den);
}

/** 临时记号（只影响「怎么画」，音高一律以 midi 为准）。 */
export type Accidental = 'sharp' | 'flat' | 'natural' | 'double-sharp' | 'double-flat';

/** 一个音高。 */
export interface Pitch {
  /** MIDI 音高（60 = C4）。 */
  midi: number;
  /** 谱面写法需要的临时记号；省略表示「按调号默认写法，不画记号」。 */
  accidental?: Accidental;
  /**
   * 谱面拼写的**字母**（来自 `.ly` 的 `gis` / `as` 这类音名）。
   * 省略时按调号推断；有值时用它决定画在第几条线/间上（音高仍以 midi 为准）。
   */
  spelling?: { letter: number; alter: number; octave?: number };
  /** 与后一个同音高音符连成延音线（第二个音不再击弦）。 */
  tieToNext?: boolean;
}

/** 演奏法 / 力度重音标记。 */
export type Articulation = 'staccato' | 'accent' | 'tenuto' | 'fermata' | 'trill';

/**
 * 谱号**种类**（字形种类）。
 *
 * 常规钢琴谱只用到 treble / bass；alto / tenor 是 C 谱号的两个合法锚点（中提琴、
 * 大提琴/长号），本模型允许它们出现在任何声部的任何小节。
 */
export type Clef = 'treble' | 'bass' | 'alto' | 'tenor';

/** 与 {@link Clef} 同义的具名别名（谱号映射模块与渲染层用它强调「只是字形种类」）。 */
export type ClefKind = Clef;

/** 八度偏移：8va = +1（实际音高比谱面高八度）、8vb = -1、0 = 常规谱号。 */
export type OctaveShift = 1 | 0 | -1;

/**
 * 一个谱号 = 基谱号种类 + 可选八度偏移。
 *
 * 为什么不是「8va 作为一种新谱号种类」：8va 的**字形**与基谱号完全相同，变的只是
 * 同一个音在谱表上的纵向位置（±7 个全音阶步进）。把两件事拆成两个字段之后，
 * 字形选择（glyphKindOf）与位置换算（stepOf）各自只有一个真值来源。
 */
export interface ClefSpec {
  readonly kind: ClefKind;
  /** 省略 = 0（常规谱号）。 */
  readonly octaveShift?: OctaveShift;
}

/**
 * 谱号的**兼容入口**：裸谱号名（旧数据 / 旧调用）或 {@link ClefSpec}。
 *
 * 所有消费方都应先过 `clefMapping.toClefSpec()` 再算账，不要在别处手写
 * `typeof clef === 'string' ? ... : ...`。
 */
export type ClefLike = ClefKind | ClefSpec;

/** 一次换谱号（小节内某个 tick 起生效）。 */
export interface ClefChangeMark {
  /** 相对小节起点的 tick 偏移。 */
  offset: number;
  clef: ClefLike;
}

/** 装饰音组（不占主时值，播放时抢占前一音的时间）。 */
export interface GraceGroup {
  pitches: Pitch[];
}

/** 连音（tuplet）标记：2/3 = 三连音，4/5 与 4/7 是本曲的特殊连音。 */
export interface TupletMark {
  num: number;
  den: number;
}

/** 一个记谱事件：音符（可含多个音高＝和弦）或休止符。 */
export interface NoteEvent {
  /** 稳定唯一 id（播放高亮 / 拖动定位）。 */
  id: string;
  kind: 'note' | 'rest';
  /** 相对所在小节起点的 tick 偏移。 */
  offset: number;
  /** 相对全曲起点的绝对 tick（= 小节起点 + offset，导入时一并算好）。 */
  onset: number;
  /** 时值，单位为四分音符（附点 / 三连音用分数精确表达）。 */
  duration: Fraction;
  /** 空数组 = 休止；长度 > 1 = 和弦。 */
  pitches: Pitch[];
  /** 力度（0-127），由力度层算出；省略时按演奏默认值处理。 */
  velocity?: number;
  articulations?: Articulation[];
  slurStart?: boolean;
  slurEnd?: boolean;
  /** 倚音：不占主时值。 */
  grace?: GraceGroup;
  /** 仅用于绘制 "3" / "5" / "7" 连音数字。 */
  tuplet?: TupletMark;
  /** 声部序号（0 为主声部）。 */
  voice: number;
  /** 谱表序号（0 = 上方谱表，1 = 下方谱表）。 */
  staff: number;
}

/** 拍号。 */
export interface TimeSignature {
  num: number;
  den: number;
}

/** 力度记号种类。 */
export type DynamicLevel = 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff';

/** 一个力度记号（位于小节内某个 tick）。 */
export interface DynamicMark {
  /** 稳定唯一 id。 */
  id: string;
  /** 相对小节起点的 tick 偏移。 */
  offset: number;
  /** 记号文本（'p' / 'sf' / 'cresc.' / 'dolce' …）。 */
  text: string;
  /** 单点力度档位（'p' / 'ff' …）。 */
  level?: DynamicLevel;
  /** 局部突强 / 强后即弱。 */
  accent?: 'sf' | 'fp';
  /** 文字渐变（cresc. / decresc. / calando），从本记号起生效直到下一个记号。 */
  ramp?: 'cresc' | 'decresc' | 'calando';
}

/** 小节线类型。 */
export type BarlineKind = 'single' | 'double' | 'final';

/** 一个小节。 */
export interface Measure {
  /** 0-based 小节号。 */
  index: number;
  /** 按声部组织的记谱事件：events[voice][event]，同一 voice 内按 offset 升序。 */
  events: NoteEvent[][];
  /** 调号（五度圈位置，c 小调 = -3 = 3 个降号）。 */
  keySignature: number;
  /** 拍号。 */
  timeSignature: TimeSignature;
  /**
   * 本小节起始处的谱号。
   *
   * 类型是 {@link ClefLike}：旧数据写裸字符串 `"bass"`，需要八度谱号时写
   * `{ "kind": "bass", "octaveShift": 1 }`（或 `"bass+8"`），两条入口在
   * `clefMapping.toClefSpec()` 里统一。
   */
  clef: ClefLike;
  /**
   * 小节中途换谱号（换在第几 tick / 换成什么谱号）。
   *
   * 旧字段，等价于 `clefChanges` 只有一项时的写法；两者同时存在时按 `clefChanges`
   * 处理（单项的 `clefChange` 仍会被读到，见 `clefMapping.measureClefChanges`）。
   */
  clefChange?: ClefChangeMark;
  /** 一小节内换多次谱号（按 offset 升序；同一 offset 后面的覆盖前面的）。 */
  clefChanges?: ClefChangeMark[];
  /** 本小节内的力度记号。 */
  dynamics?: DynamicMark[];
  /** 右小节线类型。 */
  barlineRight?: BarlineKind;
  /** 本小节实际长度（tick）；弱起小节短于拍号。 */
  lengthTicks: number;
}

/** 一个声部（本曲 = 一只手的谱表）。 */
export interface Part {
  id: 'up' | 'down';
  /** 起始谱号（可以是八度谱号，例如低音 8vb）。 */
  clef: ClefLike;
  measures: Measure[];
}

/** tempo map 的一项（直接照抄 MIDI 结构）。 */
export interface TempoEvent {
  /** 生效位置（tick）。 */
  tick: number;
  /** 每个四分音符的微秒数（500000 = 120 BPM）。 */
  usPerQuarter: number;
}

/** 一份完整乐谱。 */
export interface Score {
  title: string;
  subtitle?: string;
  composer?: string;
  /** 作品号（谱面标题区用，例如 `Op. 13`）。 */
  opus?: string;
  /** 曲式 / 体裁文字（谱面标题区用，例如 `Rondo`）。 */
  piece?: string;
  /** 声部（本曲 = 2 个：右手 up / 左手 down）。 */
  parts: Part[];
  /** 速度表（本曲只有 1 项：♩=216）。 */
  tempoMap: TempoEvent[];
  /** 每四分音符的 tick 数（MIDI 导入时为文件自身的分辨率）。 */
  ticksPerQuarter: number;
  /** 全曲总 tick（含结尾休止）。 */
  totalTicks: number;
  /** 弱起小节长度（tick）；0 表示没有弱起。 */
  pickupTicks: number;
  /** 数据来源说明（导入器写，便于报告追溯）。 */
  source?: string;
}

/** 拍号的 tick 长度。 */
export function timeSignatureTicks(time: TimeSignature, ticksPerQuarter: number): number {
  return Math.round((time.num * 4 * ticksPerQuarter) / time.den);
}

/** 小节在整曲中的起点 tick（按各小节实际长度累加）。 */
export function measureStartTick(score: Score, index: number): number {
  let tick = 0;
  // 缓存小节数组：循环条件与循环体曾各调一次 firstPartMeasures()，对同一份乐谱重复取值。
  const measures = firstPartMeasures(score);
  const limit = Math.min(index, measures.length);
  for (let i = 0; i < limit; i += 1) tick += measures[i]!.lengthTicks;
  return tick;
}

/**
 * 每个小节（0-based）的起始 tick 数组。
 *
 * 测试与构建脚本过去各自手抄同一段累加循环；统一从这里导出，
 * 避免「一处改了长度算法、另一处没跟上」的静默漂移。
 */
export function measureStartTicks(score: Score): number[] {
  const starts: number[] = [];
  let tick = 0;
  for (const measure of firstPartMeasures(score)) {
    starts.push(tick);
    tick += measure.lengthTicks;
  }
  return starts;
}

/** 取主声部的小节数组（各声部小节数一致，取第一个即可）。 */
export function firstPartMeasures(score: Score): Measure[] {
  return score.parts[0]?.measures ?? [];
}

/** 全曲小节数。 */
export function measureCount(score: Score): number {
  return firstPartMeasures(score).length;
}

/** 展开一个声部的全部事件（按 onset 升序）。 */
export function flattenVoice(measure: Measure): NoteEvent[] {
  return measure.events.flat();
}

/** 展开一份乐谱的全部事件。 */
export function flattenScore(score: Score): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (const part of score.parts) {
    for (const measure of part.measures) out.push(...flattenVoice(measure));
  }
  return out;
}

/** 全曲音符（不含休止符）的事件数。 */
export function countNoteEvents(score: Score): number {
  return flattenScore(score).filter(event => event.kind === 'note').length;
}

/** 全曲发声的音高总数（和弦按音高个数计）。 */
export function countPitches(score: Score): number {
  return flattenScore(score).reduce((sum, event) => sum + event.pitches.length, 0);
}

/** 同一 onset 上最多同时发几个音。 */
export function maxChordSize(score: Score): number {
  const byOnset = new Map<number, number>();
  for (const event of flattenScore(score)) {
    if (event.kind !== 'note' || event.pitches.length === 0) continue;
    byOnset.set(event.onset, (byOnset.get(event.onset) ?? 0) + event.pitches.length);
  }
  let max = 0;
  for (const size of byOnset.values()) max = Math.max(max, size);
  return max;
}

/** 音域：[最低音, 最高音]。 */
export function pitchRange(score: Score): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const event of flattenScore(score)) {
    for (const pitch of event.pitches) {
      min = Math.min(min, pitch.midi);
      max = Math.max(max, pitch.midi);
    }
  }
  if (min === Number.POSITIVE_INFINITY) return { min: 0, max: 0 };
  return { min, max };
}

/** 从 tempo map 取某一 tick 处的 BPM（♩=）。 */
export function bpmAtTick(tempoMap: TempoEvent[], tick: number): number {
  let usPerQuarter = 500000;
  for (const event of tempoMap) {
    if (event.tick <= tick) usPerQuarter = event.usPerQuarter;
    else break;
  }
  return 60_000_000 / usPerQuarter;
}

/** 乐谱起始速度（BPM）。 */
export function initialBpm(score: Score): number {
  return bpmAtTick(score.tempoMap, 0);
}

/** 记谱时值的基础名称（用于渲染符头 / 符尾）。 */
export type NoteValueName = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth' | 'thirty-second' | 'sixty-fourth';

/** 基础时值表（单位：四分音符）。 */
const BASE_VALUES: Array<{ name: NoteValueName; value: Fraction; flags: number }> = [
  { name: 'whole', value: frac(4), flags: 0 },
  { name: 'half', value: frac(2), flags: 0 },
  { name: 'quarter', value: frac(1), flags: 0 },
  { name: 'eighth', value: frac(1, 2), flags: 1 },
  { name: 'sixteenth', value: frac(1, 4), flags: 2 },
  { name: 'thirty-second', value: frac(1, 8), flags: 3 },
  { name: 'sixty-fourth', value: frac(1, 16), flags: 4 }
];

/** 渲染用的时值解析结果。 */
export interface NoteSymbol {
  name: NoteValueName;
  /** 附点个数（0 / 1）。 */
  dots: number;
  /** 符尾数（0 = 没有符尾，符头为空心/实心）。 */
  flags: number;
  /** 是否空心符头（全音符 / 二分音符）。 */
  hollow: boolean;
}

/**
 * 把「实际时值」解析成「谱面怎么写」。
 *
 * 有连音时先把时值还原成记谱时值（三连音八分音符实际 1/3 拍，记谱是 1/2 拍），
 * 再匹配基础时值 + 附点。匹配不上时退回最接近的基础时值，避免渲染出空符头。
 */
export function noteSymbol(duration: Fraction, tuplet?: TupletMark): NoteSymbol {
  const written = tuplet ? fracMul(duration, frac(tuplet.den, tuplet.num)) : duration;
  for (const base of BASE_VALUES) {
    if (fracEquals(written, base.value)) {
      return {
        name: base.name,
        dots: 0,
        flags: base.flags,
        hollow: base.flags === 0 && (base.name === 'whole' || base.name === 'half')
      };
    }
    const dotted = fracMul(base.value, frac(3, 2));
    if (fracEquals(written, dotted)) {
      return {
        name: base.name,
        dots: 1,
        flags: base.flags,
        hollow: base.flags === 0 && (base.name === 'whole' || base.name === 'half')
      };
    }
  }
  // 兜底：按最接近的基础时值渲染（装饰音等不规则时值会走到这里）
  const target = fracToNumber(written);
  let best = BASE_VALUES[BASE_VALUES.length - 1]!;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const base of BASE_VALUES) {
    const distance = Math.abs(fracToNumber(base.value) - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = base;
    }
  }
  return {
    name: best.name,
    dots: 0,
    flags: best.flags,
    hollow: best.flags === 0 && (best.name === 'whole' || best.name === 'half')
  };
}

/**
 * 由实际时值反推连音标记（2/3 三连音、4/5、4/7 …）。
 *
 * **注意**：只在「写成时值正好是一个基础时值」时才成立。早先的实现还允许
 * 「写成时值 = 基础时值 × 3/2」，于是普通八分音符（1/2 × 3/2 = 3/4 = 附点八分）
 * 被判成 2/3 三连音，2503 个事件里 1872 个挂上了「3」。MIDI 导入已不再调用它；
 * 记谱层的连音编号一律来自 `.ly` 的 `\times`。
 */
export function inferTuplet(duration: Fraction): TupletMark | undefined {
  // 候选按顺序尝试。{ num: 4, den: 6 } 与 { num: 2, den: 3 } 既约后等价，
  // 且 2/3 在前面先命中，因此 4/6 是永远走不到的死分支，已删除。
  const candidates: TupletMark[] = [
    { num: 2, den: 3 },
    { num: 4, den: 5 },
    { num: 4, den: 7 }
  ];
  for (const candidate of candidates) {
    const written = fracMul(duration, frac(candidate.den, candidate.num));
    for (const base of BASE_VALUES) {
      // 只接受「写成时值 = 基础时值」，不再接受附点写法（那会把八分判成三连音）
      if (fracEquals(written, base.value)) {
        return candidate;
      }
    }
  }
  return undefined;
}
