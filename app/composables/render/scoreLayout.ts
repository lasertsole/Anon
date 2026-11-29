/**
 * 谱面排版引擎：把 Score 变成可以直接画的一堆坐标。
 *
 * 与旧渲染层最关键的区别是**横向位置按节奏而非数组下标**：
 *  - 小节宽度按「该小节的实际时值」分配（弱起小节自然更窄）；
 *  - 小节内每个事件的 x 由 offset / 小节长度决定（附点、三连音、休止都各占其位），
 *    再叠加一个「最小间距」防止过密的小节糊成一团；
 *  - 纵向位置由谱号 + 调号拼写算出的全音阶步进决定，并给出所需的加线位置。
 *
 * 纯函数、无 Vue 依赖（渲染组件只负责把数字画成 SVG），可被 Node 测试。
 */
import {
  fracToNumber,
  type Clef,
  type Measure,
  type NoteEvent,
  type Score,
  type TimeSignature,
} from '../scoreModel.ts';
import { diatonicIndex, spellPitch } from '../pitchSpelling.ts';

/** 排版参数（单位皆为 SVG 用户单位）。 */
export interface LayoutOptions {
  /** 系统（一行大谱表）宽度。 */
  systemWidth: number;
  /** 五线谱线间距。 */
  lineGap: number;
  /** 两行谱表之间的额外留白。 */
  staffGap: number;
  /** 每个系统放几个小节。 */
  measuresPerSystem: number;
  /** 谱号 / 调号 / 拍号占用的左侧宽度。 */
  headerWidth: number;
  /** 小节左右内边距。 */
  measurePadding: number;
  /** 事件之间的最小水平间距。 */
  minEventSpacing: number;
}

/** 默认排版参数。 */
export const DEFAULT_LAYOUT: LayoutOptions = {
  systemWidth: 1000,
  lineGap: 9,
  staffGap: 26,
  measuresPerSystem: 2,
  headerWidth: 62,
  measurePadding: 10,
  minEventSpacing: 13,
};

/** 一个事件在谱面上的位置。 */
export interface EventPlacement {
  event: NoteEvent;
  /** 事件中心 x（相对系统左边缘）。 */
  x: number;
  /** 每个音高在谱表里的纵向位置与加线。 */
  pitches: Array<{
    midi: number;
    /** 全音阶步进（0 = 该谱表最下面一条线）。 */
    step: number;
    /** 需要的加线步进（-2,-4... 或 10,12...）。 */
    ledgers: number[];
    accidental?: string;
    tieToNext: boolean;
  }>;
  /** 声部序号（决定符干朝向）。 */
  voice: number;
  staff: number;
}

/** 一个小节的位置。 */
export interface MeasurePlacement {
  index: number;
  /** 小节左边缘 x。 */
  x: number;
  /** 小节宽度。 */
  width: number;
  /** 右小节线 x。 */
  barlineX: number;
  /** 小节内的事件。 */
  events: EventPlacement[];
  /** 小节号文本锚点。 */
  numberX: number;
  barlineRight: Measure['barlineRight'];
}

/** 一个系统（一行大谱表）。 */
export interface SystemPlacement {
  index: number;
  /** 系统顶部 y。 */
  y: number;
  /** 上 / 下谱表 5 条线的 y。 */
  staffLines: { upper: number[]; lower: number[] };
  measures: MeasurePlacement[];
  /** 是否是该行的第一个系统。 */
  showsHeader: boolean;
  /** 每个系统开头都重画谱号与调号（真实乐谱的做法）。 */
  showsClef: boolean;
  /** 本系统的拍号（换拍号时逐系统不同）。 */
  timeSignature: TimeSignature;
  /** 本系统的调号（五度圈位置）。 */
  keySignature: number;
}

/** 每个谱号「最下面一条线」的全音阶序号。 */
const BOTTOM_LINE_DIATONIC: Record<Clef, number> = {
  // treble 底线 E4；bass 底线 G2；alto 底线 F3；tenor 底线 D3
  treble: diatonicIndex({ letter: 2, alter: 0, octave: 4 }),
  bass: diatonicIndex({ letter: 4, alter: 0, octave: 2 }),
  alto: diatonicIndex({ letter: 3, alter: 0, octave: 3 }),
  tenor: diatonicIndex({ letter: 1, alter: 0, octave: 3 }),
};

/**
 * MIDI 音高 -> 该谱表内的全音阶步进（0 = 最下面一条线，8 = 最上面一条线）。
 * 步进为偶数时落在线上，奇数为间。
 */
export function staffStep(midi: number, clef: Clef, fifths: number): number {
  const spelling = spellPitch(midi, fifths);
  return diatonicIndex(spelling) - BOTTOM_LINE_DIATONIC[clef];
}

/**
 * 某个步进需要的加线（返回加线所在的步进）。
 * 五线谱内是 0..8；超出范围时每两条加一条加线（-2,-4... / 10,12...）。
 */
export function ledgerSteps(step: number): number[] {
  const out: number[] = [];
  for (let value = -2; value >= step; value -= 2) out.push(value);
  for (let value = 10; value <= step; value += 2) out.push(value);
  return out;
}

/** 小节的实际时值（tick）；弱起小节天然更短。 */
export function measureTicks(measure: Measure): number {
  return measure.lengthTicks;
}

/** 事件在谱表里的平均步进（用于符干方向）。 */
export function eventStep(event: NoteEvent, clef: Clef, fifths: number): number {
  if (event.pitches.length === 0) return 4;
  const steps = event.pitches.map((pitch) => staffStep(pitch.midi, clef, fifths));
  return steps.reduce((a, b) => a + b, 0) / steps.length;
}

/** 给一个小节里的事件排 x 坐标。 */
function placeMeasureEvents(
  measure: Measure,
  x: number,
  width: number,
  clef: Clef,
  fifths: number,
  options: LayoutOptions,
): EventPlacement[] {
  const usable = Math.max(1, width - options.measurePadding * 2);
  const length = Math.max(1, measure.lengthTicks);
  const out: EventPlacement[] = [];

  for (let voice = 0; voice < measure.events.length; voice += 1) {
    const events = measure.events[voice]!;
    let lastX = Number.NEGATIVE_INFINITY;
    for (const event of events) {
      const ratio = event.offset / length;
      let eventX = x + options.measurePadding + ratio * usable;
      // 最小间距：同声部相邻事件至少拉开 minEventSpacing
      eventX = Math.max(eventX, lastX + options.minEventSpacing);
      lastX = eventX;
      out.push({
        event,
        x: Math.min(x + width - options.measurePadding, eventX),
        pitches: event.pitches.map((pitch) => {
          const step = staffStep(pitch.midi, clef, fifths);
          return {
            midi: pitch.midi,
            step,
            ledgers: ledgerSteps(step),
            accidental: pitch.accidental,
            tieToNext: pitch.tieToNext ?? false,
          };
        }),
        voice,
        staff: event.staff,
      });
    }
  }

  out.sort((a, b) => a.x - b.x || a.voice - b.voice);
  return out;
}

/**
 * 把一个声部的小节切成系统（每系统 measuresPerSystem 个小节）。
 * 小节宽度按时值比例分配，但保证每个小节至少有一个最小宽度。
 */
export function layoutPart(
  measures: Measure[],
  clef: Clef,
  fifths: number,
  options: LayoutOptions = DEFAULT_LAYOUT,
): SystemPlacement[] {
  const perSystem = Math.max(1, options.measuresPerSystem);
  const systems: SystemPlacement[] = [];
  const staffHeight = options.lineGap * 4;
  const lineGap = options.lineGap;
  const systemHeight = staffHeight * 2 + options.staffGap + options.lineGap * 2;

  for (let start = 0; start < measures.length; start += perSystem) {
    const slice = measures.slice(start, start + perSystem);
    const y = systems.length * systemHeight;
    const contentWidth = options.systemWidth - options.headerWidth;

    const staffTop = y + lineGap;
    const upper = [0, 1, 2, 3, 4].map((index) => staffTop + index * lineGap);
    const lowerTop = staffTop + staffHeight + options.staffGap;
    const lower = [0, 1, 2, 3, 4].map((index) => lowerTop + index * lineGap);

    let cursor = options.headerWidth;
    const placed: MeasurePlacement[] = [];
    // 小节宽度：主项是「每小节等宽」，只按时值做轻微修正（弱起小节略窄）。
    // 完全按时值比例会让 1.5 拍的弱起小节只占满小节的 3/8，视觉上很不像谱。
    const maxTicks = Math.max(...slice.map((measure) => measureTicks(measure)), 1);
    const weights = slice.map((measure) => 0.8 + 0.2 * (measureTicks(measure) / maxTicks));
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const widthPerWeight = contentWidth / weightSum;
    for (let i = 0; i < slice.length; i += 1) {
      const measure = slice[i]!;
      const width = Math.max(options.lineGap * 8, weights[i]! * widthPerWeight);
      placed.push({
        index: measure.index,
        x: cursor,
        width,
        barlineX: cursor + width,
        events: placeMeasureEvents(measure, cursor, width, clef, fifths, options),
        numberX: cursor + 3,
        barlineRight: measure.barlineRight,
      });
      cursor += width;
    }

    systems.push({
      index: systems.length,
      y,
      staffLines: { upper, lower },
      measures: placed,
      showsHeader: systems.length === 0,
      showsClef: true,
      timeSignature: slice[0]?.timeSignature ?? { num: 4, den: 4 },
      keySignature: fifths,
    });
  }

  return systems;
}

/** 一份乐谱的整体排版。 */
export interface ScoreLayout {
  systems: Record<'up' | 'down', SystemPlacement[]>;
  /** 单个系统的总高度。 */
  systemHeight: number;
  /** 每个声部的谱号。 */
  clefs: Record<'up' | 'down', Clef>;
}

/** 整谱排版：上下两个声部各自切系统，行数一致。 */
export function layoutScore(score: Score, options: LayoutOptions = DEFAULT_LAYOUT): ScoreLayout {
  const upper = score.parts.find((part) => part.id === 'up') ?? score.parts[0]!;
  const lower = score.parts.find((part) => part.id === 'down') ?? score.parts[1] ?? upper;
  const upperSystems = layoutPart(upper.measures, upper.clef, fifthsOf(upper.measures), options);
  const lowerSystems = layoutPart(lower.measures, lower.clef, fifthsOf(lower.measures), options);

  return {
    systems: { up: upperSystems, down: lowerSystems },
    systemHeight: options.lineGap * 4 * 2 + options.staffGap + options.lineGap * 2,
    clefs: { up: upper.clef, down: lower.clef },
  };
}

/** 取某小节集合的调号（本曲全曲一致）。 */
export function fifthsOf(measures: Measure[]): number {
  return measures[0]?.keySignature ?? 0;
}

/** 事件时值（四分音符数）。 */
export function durationInQuarters(event: NoteEvent): number {
  return fracToNumber(event.duration);
}
