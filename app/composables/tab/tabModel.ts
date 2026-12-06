/**
 * 吉他六线谱（TAB）的数据模型。
 *
 * 与 `scoreModel.ts` 的钢琴模型**并列存在、互不侵入**：
 *  - 这里没有 `Pitch` / `Clef`：TAB 的「音高」是由 `tuning[string - 1] + fret + capo`
 *    派生出来的，不是源数据。硬塞进 `Score` 会让 `canonScore` 的「pitches 非空」「clef 必填」
 *    校验全部失效，所以单开一套类型。
 *  - 但 `Fraction` / `TimeSignature` / `TempoEvent` / `BarlineKind` 直接复用，
 *    时值语义与钢琴谱完全一致（单位都是四分音符），播放层 / 分页逻辑可以共享。
 *
 * 纯 TS、无 Vue / Nuxt 依赖，可被 Node（type stripping）直接 import 给 tests/*.test.mjs 使用。
 * 模块内相互引用一律写显式 `.ts` 后缀。
 */
import {
  frac,
  fracToNumber,
  type BarlineKind,
  type Fraction,
  type TempoEvent,
  type TimeSignature
} from '../scoreModel.ts';

/** 弦号：1 = 最细的高音 e 弦（画在最上面），6 = 最粗的低音 E 弦（画在最下面）。 */
export type TabString = 1 | 2 | 3 | 4 | 5 | 6;

/** 吉他弦数（六线谱 = 6 条弦线）。 */
export const TAB_STRING_COUNT = 6;

/** 最高品位（24 品 = 两个八度，覆盖常见电吉他 / 民谣吉他）。 */
export const MAX_FRET = 24;

/** 标准调弦 EADGBE，从 1 弦到 6 弦的 MIDI 音高。 */
export const STANDARD_TUNING: [number, number, number, number, number, number] = [64, 59, 55, 50, 45, 40];

/** 一根弦上的一个品位数字。 */
export interface TabFret {
  /** 弦号（1 = 高音 e 弦，6 = 低音 E 弦）。 */
  string: TabString;
  /** 品位：0 = 空弦，1..24 = 品格。 */
  fret: number;
  /** 与后一个同弦同品位的音连成延音（第二个不再拨弦）。 */
  tieToNext?: boolean;
  /** 演奏法（先留字段，本阶段不画记号）。 */
  technique?: 'hammer' | 'pull' | 'slide' | 'bend' | 'vibrato' | 'harmonic';
}

/**
 * 一个记谱事件：同一 x 上的一组品位数字（= 单音或和弦），或休止。
 *
 * 和弦不需要额外的 `chordId`：「同一个 TabNote 的 frets[]」本身就是「同时拨响的几根弦」，
 * 渲染时它们共用同一个 x，纵向各占自己的弦线。
 */
export interface TabNote {
  /** 稳定唯一 id（播放高亮 / 删除定位）。 */
  id: string;
  kind: 'note' | 'rest';
  /** 相对所在小节起点的 tick 偏移（与 NoteEvent.offset 同口径）。 */
  offset: number;
  /** 相对全曲起点的绝对 tick（= 小节起点 + offset）。 */
  onset: number;
  /** 时值，单位四分音符，复用钢琴谱的精确分数。 */
  duration: Fraction;
  /** 同 x 上的品位数字；空数组 = 休止。 */
  frets: TabFret[];
  /** 力度 0-127（播放用，可省略）。 */
  velocity?: number;
  /** 声部序号（TAB 通常单声部，保留字段与 NoteEvent 对齐）。 */
  voice: number;
}

/** 一个小节。 */
export interface TabMeasure {
  /** 0-based 小节号。 */
  index: number;
  /** 按声部组织：events[voice][note]，同一 voice 内按 offset 升序。 */
  events: TabNote[][];
  /** 拍号。 */
  timeSignature: TimeSignature;
  /** 右小节线类型。 */
  barlineRight?: BarlineKind;
  /** 本小节实际长度（tick）；弱起小节短于拍号。 */
  lengthTicks: number;
}

/** 一把吉他 = 一个六线谱表。 */
export interface TabStaff {
  /** 调弦：从 1 弦到 6 弦的 MIDI 音高。 */
  tuning: [number, number, number, number, number, number];
  /** 变调夹品位（0 / 省略 = 无）。影响音高换算，不影响画法。 */
  capo?: number;
  measures: TabMeasure[];
}

/** 一份完整六线谱。 */
export interface TabScore {
  title: string;
  subtitle?: string;
  composer?: string;
  /** 六线谱表（通常 1 个；双吉他谱可以是 2 个）。 */
  staves: TabStaff[];
  /** 速度表（与 Score.tempoMap 同结构）。 */
  tempoMap: TempoEvent[];
  /** 每四分音符的 tick 数。 */
  ticksPerQuarter: number;
  /** 全曲总 tick。 */
  totalTicks: number;
  /** 弱起小节长度（tick）；0 = 无弱起。 */
  pickupTicks: number;
  /** 数据来源说明。 */
  source?: string;
}

/** 品位 -> MIDI 音高（考虑变调夹）。 */
export function fretToMidi(staff: TabStaff, fret: TabFret): number {
  return staff.tuning[fret.string - 1]! + fret.fret + (staff.capo ?? 0);
}

/** 主谱表（取第一个）。 */
export function mainTabStaff(score: TabScore): TabStaff {
  return score.staves[0] ?? { tuning: STANDARD_TUNING, measures: [] };
}

/** 全曲小节数。 */
export function tabMeasureCount(score: TabScore): number {
  return mainTabStaff(score).measures.length;
}

/** 每个小节的起始 tick（各小节实际长度累加）。 */
export function tabMeasureStartTicks(score: TabScore): number[] {
  const starts: number[] = [];
  let tick = 0;
  for (const measure of mainTabStaff(score).measures) {
    starts.push(tick);
    tick += measure.lengthTicks;
  }
  return starts;
}

/** 品位数字总数（和弦按弦数计）。 */
export function countFrets(score: TabScore): number {
  let total = 0;
  for (const measure of mainTabStaff(score).measures) {
    for (const notes of measure.events) {
      for (const note of notes) total += note.frets.length;
    }
  }
  return total;
}

/** 同一 offset 上最多同时按几根弦（= 最大和弦音数）。 */
export function maxChordFrets(score: TabScore): number {
  let max = 0;
  for (const measure of mainTabStaff(score).measures) {
    for (const notes of measure.events) {
      for (const note of notes) max = Math.max(max, note.frets.length);
    }
  }
  return max;
}

/** 品位范围（用于判断数字框宽度）。 */
export function fretRange(score: TabScore): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const measure of mainTabStaff(score).measures) {
    for (const notes of measure.events) {
      for (const note of notes) {
        for (const fret of note.frets) {
          min = Math.min(min, fret.fret);
          max = Math.max(max, fret.fret);
        }
      }
    }
  }
  if (!Number.isFinite(min)) return { min: 0, max: 0 };
  return { min, max };
}

/** 校验结果（与 scoreFile 的 `{ok, error}` 风格一致，不抛异常）。 */
export interface TabValidation {
  ok: boolean;
  errors: string[];
}

/**
 * 结构化校验：弦号 1..6、品位 0..24、同事件不重复按同一根弦、offset 落在小节内。
 * 渲染层拿到脏数据时不会画出越界数字，但也绝不静默修正——错误一律收集后返回。
 */
export function validateTabScore(score: TabScore): TabValidation {
  const errors: string[] = [];
  if (score.staves.length === 0) errors.push('tab score has no staves');
  score.staves.forEach((staff, staffIndex) => {
    if (staff.tuning.length !== TAB_STRING_COUNT) {
      errors.push(`staff ${staffIndex}: tuning must have ${TAB_STRING_COUNT} strings`);
    }
    staff.measures.forEach((measure, measureIndex) => {
      const label = `staff ${staffIndex} measure ${measureIndex}`;
      if (!Number.isFinite(measure.lengthTicks) || measure.lengthTicks <= 0) {
        errors.push(`${label}: lengthTicks must be > 0`);
      }
      for (const notes of measure.events) {
        for (const note of notes) {
          if (note.offset < 0 || note.offset >= measure.lengthTicks) {
            errors.push(`${label}: note ${note.id} offset ${note.offset} out of measure`);
          }
          if (note.kind === 'note' && note.frets.length === 0) {
            errors.push(`${label}: note ${note.id} has no frets`);
          }
          const strings = new Set<number>();
          for (const fret of note.frets) {
            if (fret.string < 1 || fret.string > TAB_STRING_COUNT) {
              errors.push(`${label}: note ${note.id} string ${fret.string} out of range`);
            }
            if (!Number.isInteger(fret.fret) || fret.fret < 0 || fret.fret > MAX_FRET) {
              errors.push(`${label}: note ${note.id} fret ${fret.fret} out of range`);
            }
            if (strings.has(fret.string)) {
              errors.push(`${label}: note ${note.id} presses string ${fret.string} twice`);
            }
            strings.add(fret.string);
          }
        }
      }
    });
  });
  return { ok: errors.length === 0, errors };
}

/** 新建事件的 id：在同一份谱内保持唯一（`t<递增>`）。 */
function nextNoteId(score: TabScore): string {
  let max = -1;
  for (const staff of score.staves) {
    for (const measure of staff.measures) {
      for (const notes of measure.events) {
        for (const note of notes) {
          const match = /^t(\d+)$/.exec(note.id);
          if (match) max = Math.max(max, Number(match[1]));
        }
      }
    }
  }
  return `t${max + 1}`;
}

/** 录入口：往某个小节的某个 offset 上放一个品位数字（同位置已有事件就并入和弦）。 */
export interface TabInput {
  /** 目标小节（0-based）。 */
  measureIndex: number;
  string: TabString;
  fret: number;
  /** 小节内的 tick 偏移；省略 = 0。 */
  offset?: number;
  /** 时值（单位四分音符）；省略 = 四分音符。 */
  duration?: Fraction;
}

/**
 * 添加 / 修改一个品位数字，返回**新的** TabScore（不修改入参，便于 Vue 响应式比较）。
 *
 * 语义：
 *  - 同一小节同一 offset 已有音符 -> 把 `(string, fret)` 并进它的 `frets[]`（组成和弦）；
 *    该弦原来有数字则覆盖（相当于改品位）；
 *  - 没有 -> 新建一个 TabNote，`onset` 由小节起点 + offset 算出；
 *  - `fret` 超出 0..24 / `offset` 超出小节长度时原样返回（由 validateTabScore 报告）。
 */
export function addTabFret(score: TabScore, input: TabInput): TabScore {
  const offset = Math.max(0, Math.round(input.offset ?? 0));
  const duration = input.duration ?? frac(1);
  if (input.fret < 0 || input.fret > MAX_FRET) return score;
  const staves = score.staves.map((staff, staffIndex) => {
    if (staffIndex !== 0) return staff;
    const measures = staff.measures.map((measure, measureIndex) => {
      if (measureIndex !== input.measureIndex) return measure;
      if (offset >= measure.lengthTicks) return measure;
      const voices = measure.events.map(voice => [...voice]);
      const target = voices[0] ?? (voices[0] = []);
      const existing = target.find(note => note.kind === 'note' && note.offset === offset);
      if (existing) {
        const frets = existing.frets.filter(fret => fret.string !== input.string);
        frets.push({ string: input.string, fret: input.fret });
        frets.sort((a, b) => b.string - a.string);
        const nextNote: TabNote = { ...existing, frets };
        voices[0] = target.map(note => (note === existing ? nextNote : note));
      } else {
        const onset = tabMeasureStartTicks(score)[measureIndex] ?? 0;
        target.push({
          id: nextNoteId(score),
          kind: 'note',
          offset,
          onset: onset + offset,
          duration,
          frets: [{ string: input.string, fret: input.fret }],
          voice: 0
        });
        target.sort((a, b) => a.offset - b.offset);
        voices[0] = target;
      }
      return { ...measure, events: voices };
    });
    return { ...staff, measures };
  });
  return { ...score, staves };
}

/** 删除一个小节里的一个事件（返回新对象）。 */
export function removeTabNote(score: TabScore, measureIndex: number, noteId: string): TabScore {
  const staves = score.staves.map((staff, staffIndex) => {
    if (staffIndex !== 0) return staff;
    const measures = staff.measures.map((measure, index) => {
      if (index !== measureIndex) return measure;
      return {
        ...measure,
        events: measure.events.map(voice => voice.filter(note => note.id !== noteId))
      };
    });
    return { ...staff, measures };
  });
  return { ...score, staves };
}

/** 取某小节里主声部的全部事件（按 offset 升序）。 */
export function tabNotesOf(measure: TabMeasure): TabNote[] {
  return [...(measure.events[0] ?? [])].sort((a, b) => a.offset - b.offset);
}

/** 时值编码（四分音符数）-> 名字，仅用于示例数据可读性。 */
const QUARTER = 1;
const HALF = 2;

/** 用「小节 -> 事件」的紧凑写法构造小节，避免示例数据写成上千行 JSON。 */
interface ShortNote {
  /** 小节内第几拍（0-based，单位 = 四分音符）。 */
  beat: number;
  /** 时值（四分音符数）。 */
  beats: number;
  frets: TabFret[];
}

function makeMeasure(index: number, notes: ShortNote[], ticksPerQuarter: number): TabMeasure {
  const lengthTicks = 4 * ticksPerQuarter;
  return {
    index,
    timeSignature: { num: 4, den: 4 },
    lengthTicks,
    events: [
      notes.map((note, noteIndex) => ({
        id: `t${index * 8 + noteIndex}`,
        kind: 'note',
        offset: Math.round(note.beat * ticksPerQuarter),
        onset: 0,
        duration: frac(Math.round(note.beats * 4), 4),
        frets: note.frets,
        voice: 0
      }))
    ]
  };
}

/**
 * 示例吉他谱：《小星星》前 8 小节（单音旋律 + 最后一拍 C 和弦）。
 *
 * 用来演示三件事：1 弦/2 弦上的品位数字、空弦 0、以及「同一 x 上 5 根弦的和弦对齐」。
 */
export function createDemoTabScore(): TabScore {
  const ticksPerQuarter = 384;
  const measures: TabMeasure[] = [
    makeMeasure(
      0,
      [
        { beat: 0, beats: QUARTER, frets: [{ string: 2, fret: 1 }] },
        { beat: 1, beats: QUARTER, frets: [{ string: 2, fret: 1 }] },
        { beat: 2, beats: QUARTER, frets: [{ string: 1, fret: 3 }] },
        { beat: 3, beats: QUARTER, frets: [{ string: 1, fret: 3 }] }
      ],
      ticksPerQuarter
    ),
    makeMeasure(
      1,
      [
        { beat: 0, beats: QUARTER, frets: [{ string: 1, fret: 5 }] },
        { beat: 1, beats: QUARTER, frets: [{ string: 1, fret: 5 }] },
        { beat: 2, beats: HALF, frets: [{ string: 1, fret: 3 }] }
      ],
      ticksPerQuarter
    ),
    makeMeasure(
      2,
      [
        { beat: 0, beats: QUARTER, frets: [{ string: 1, fret: 1 }] },
        { beat: 1, beats: QUARTER, frets: [{ string: 1, fret: 1 }] },
        { beat: 2, beats: QUARTER, frets: [{ string: 1, fret: 0 }] },
        { beat: 3, beats: QUARTER, frets: [{ string: 1, fret: 0 }] }
      ],
      ticksPerQuarter
    ),
    makeMeasure(
      3,
      [
        { beat: 0, beats: QUARTER, frets: [{ string: 2, fret: 3 }] },
        { beat: 1, beats: QUARTER, frets: [{ string: 2, fret: 3 }] },
        { beat: 2, beats: HALF, frets: [{ string: 2, fret: 1 }] }
      ],
      ticksPerQuarter
    ),
    makeMeasure(
      4,
      [
        { beat: 0, beats: QUARTER, frets: [{ string: 1, fret: 3 }] },
        { beat: 1, beats: QUARTER, frets: [{ string: 1, fret: 3 }] },
        { beat: 2, beats: QUARTER, frets: [{ string: 1, fret: 1 }] },
        { beat: 3, beats: QUARTER, frets: [{ string: 1, fret: 1 }] }
      ],
      ticksPerQuarter
    ),
    makeMeasure(
      5,
      [
        { beat: 0, beats: QUARTER, frets: [{ string: 1, fret: 0 }] },
        { beat: 1, beats: QUARTER, frets: [{ string: 1, fret: 0 }] },
        { beat: 2, beats: HALF, frets: [{ string: 2, fret: 3 }] }
      ],
      ticksPerQuarter
    ),
    makeMeasure(
      6,
      [
        { beat: 0, beats: QUARTER, frets: [{ string: 2, fret: 1 }] },
        { beat: 1, beats: QUARTER, frets: [{ string: 2, fret: 1 }] },
        { beat: 2, beats: QUARTER, frets: [{ string: 1, fret: 3 }] },
        { beat: 3, beats: QUARTER, frets: [{ string: 1, fret: 3 }] }
      ],
      ticksPerQuarter
    ),
    // 最后一小节：最后半拍是一个 5 音 C 和弦（x32010），演示和弦纵向对齐
    {
      index: 7,
      timeSignature: { num: 4, den: 4 },
      lengthTicks: 4 * ticksPerQuarter,
      barlineRight: 'final' as BarlineKind,
      events: [
        [
          {
            id: 't56',
            kind: 'note' as const,
            offset: 0,
            onset: 0,
            duration: frac(1),
            frets: [{ string: 1, fret: 5 }],
            voice: 0
          },
          {
            id: 't57',
            kind: 'note' as const,
            offset: 384,
            onset: 0,
            duration: frac(1),
            frets: [{ string: 1, fret: 5 }],
            voice: 0
          },
          {
            id: 't58',
            kind: 'note' as const,
            offset: 768,
            onset: 0,
            duration: frac(1),
            frets: [{ string: 1, fret: 3 }],
            voice: 0
          },
          {
            id: 't59',
            kind: 'note' as const,
            offset: 1152,
            onset: 0,
            duration: frac(1),
            frets: [
              { string: 5, fret: 3 },
              { string: 4, fret: 2 },
              { string: 3, fret: 0 },
              { string: 2, fret: 1 },
              { string: 1, fret: 0 }
            ] as TabFret[],
            voice: 0
          }
        ]
      ]
    }
  ];

  // onset 统一按小节起点补全（示例数据里先留 0，这里一次算好，避免手抄错）
  let tick = 0;
  for (const measure of measures) {
    measure.events[0]!.forEach(note => {
      note.onset = tick + note.offset;
    });
    tick += measure.lengthTicks;
  }

  const totalTicks = measures.reduce((sum, measure) => sum + measure.lengthTicks, 0);
  return {
    title: 'Tab Demo · Twinkle Twinkle',
    subtitle: 'Six-string tablature sample',
    composer: 'Traditional',
    staves: [{ tuning: STANDARD_TUNING, measures }],
    tempoMap: [{ tick: 0, usPerQuarter: Math.round(60_000_000 / 100) }],
    ticksPerQuarter,
    totalTicks,
    pickupTicks: 0,
    source: 'createDemoTabScore()'
  };
}

/** 一份空谱（8 小节 4/4），用于从零录入。 */
export function createEmptyTabScore(): TabScore {
  const ticksPerQuarter = 384;
  const measures: TabMeasure[] = Array.from({ length: 8 }, (_, index) => ({
    index,
    timeSignature: { num: 4, den: 4 },
    lengthTicks: 4 * ticksPerQuarter,
    events: [[]]
  }));
  return {
    title: 'Untitled Tab',
    staves: [{ tuning: STANDARD_TUNING, measures }],
    tempoMap: [{ tick: 0, usPerQuarter: 600_000 }],
    ticksPerQuarter,
    totalTicks: measures.length * 4 * ticksPerQuarter,
    pickupTicks: 0,
    source: 'createEmptyTabScore()'
  };
}

/** 时值（四分音符数）-> 显示文本（编辑器下拉用，文案由调用方 i18n 化）。 */
export function durationBeats(duration: Fraction): number {
  return fracToNumber(duration);
}
