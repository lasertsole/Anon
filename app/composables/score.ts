/**
 * 乐谱数据模型（谱面音符播放 / MIDI 试听 / 键盘弹奏）
 *
 * 音高用 MIDI note number 表示：60 = C4（中央 C）。
 * 高音谱号最下方第一线是 E4（MIDI 64），每向上一线/间音高 +1。
 */

/** 音符时值。 */
export type NoteDuration = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth';

/** 每种时值对应的拍数。 */
export const DURATION_BEATS: Record<NoteDuration, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
};

/**
 * 五种时值，供 UI 选择。
 * 展示名不写死在这里（数据模型与展示解耦）：`labelKey` 是中央四语字典里的词条 key，
 * 由组件用 `t(labelKey)` 解析，语言切换时随之更新。
 */
export const DURATIONS: Array<{ value: NoteDuration; labelKey: string }> = [
  { value: 'whole', labelKey: 'duration.whole' },
  { value: 'half', labelKey: 'duration.half' },
  { value: 'quarter', labelKey: 'duration.quarter' },
  { value: 'eighth', labelKey: 'duration.eighth' },
  { value: 'sixteenth', labelKey: 'duration.sixteenth' },
];

/** 一个谱面音符。 */
export interface ScoreNote {
  /** 稳定唯一 id，用于播放高亮与拖动。 */
  id: string;
  /** MIDI 音高，例如 60=C4。 */
  midi: number;
  /** 时值。 */
  duration: NoteDuration;
  /**
   * 连音标记：与紧随其后的同音高音符连成一条连音线。
   * 播放时第二个音符不再击弦，而是把本音符时值延长到覆盖两者。
   */
  tieToNext?: boolean;
}

/**
 * 反复记号（导航路标）类型。
 *
 * 全部记号都是「小节线式」锚点：`RepeatMark.index` 表示记号落在第 index 个音符
 * **之前**（0..notes.length）。这样反复区间、房子、Fine、To Coda 的含义都统一成
 * 「从某个位置到某个位置」。
 */
export type RepeatMarkType =
  /** ‖: 反复开始。 */
  | 'repeatStart'
  /** :‖ 反复结束（回到最近的 ‖:，没有就回到开头）。 */
  | 'repeatEnd'
  /** 1. / 2. 反复跳跃房子（value 为房号，默认 1）。 */
  | 'volta'
  /** 𝄋 Segno 记号（D.S. 的跳回目标）。 */
  | 'segno'
  /** 𝄌 Coda 记号（尾声起点）。 */
  | 'coda'
  /** To Coda：反复到这里时跳到 𝄌。 */
  | 'toCoda'
  /** Fine：反复到此处停止。 */
  | 'fine'
  /** D.C. Da Capo：跳回乐曲开头。 */
  | 'dc'
  /** D.S. Dal Segno：跳回 𝄋。 */
  | 'ds';

/** D.C. / D.S. 的收尾方式。 */
export type RepeatEnding = 'fine' | 'coda';

/** 一个反复记号。 */
export interface RepeatMark {
  /** 稳定唯一 id。 */
  id: string;
  /** 记号类型。 */
  type: RepeatMarkType;
  /** 锚点：位于第 index 个音符之前（0..notes.length）。 */
  index: number;
  /** 房子房号（仅 volta 使用，默认 1）。 */
  value?: number;
  /** 收尾方式（仅 dc / ds 使用；空表示直接回到结尾）。 */
  ending?: RepeatEnding;
  /** 总演奏遍数（仅 repeatEnd 使用，默认 2）。 */
  times?: number;
}

/**
 * 记号在 UI / 谱面上的展示元数据。
 *
 * 这里只留语言无关的东西（`glyph` 是乐谱符号本身，任何语言下都一样），文案变成中央四语
 * 字典的词条 key（`labelKey` / `hintKey`），由组件用 `t()` 解析——模块级常量里没有
 * setup 上下文，不能裸调 vue-i18n。
 */
export const REPEAT_MARK_META: Record<RepeatMarkType, { labelKey: string; glyph: string; hintKey: string }> = {
  repeatStart: { labelKey: 'mark.repeatStart.label', glyph: '‖:', hintKey: 'mark.repeatStart.hint' },
  repeatEnd: { labelKey: 'mark.repeatEnd.label', glyph: ':‖', hintKey: 'mark.repeatEnd.hint' },
  volta: { labelKey: 'mark.volta.label', glyph: '1.', hintKey: 'mark.volta.hint' },
  segno: { labelKey: 'mark.segno.label', glyph: '𝄋', hintKey: 'mark.segno.hint' },
  coda: { labelKey: 'mark.coda.label', glyph: '𝄌', hintKey: 'mark.coda.hint' },
  toCoda: { labelKey: 'mark.toCoda.label', glyph: 'To Coda', hintKey: 'mark.toCoda.hint' },
  fine: { labelKey: 'mark.fine.label', glyph: 'Fine', hintKey: 'mark.fine.hint' },
  dc: { labelKey: 'mark.dc.label', glyph: 'D.C.', hintKey: 'mark.dc.hint' },
  ds: { labelKey: 'mark.ds.label', glyph: 'D.S.', hintKey: 'mark.ds.hint' },
};

/** 可添加到谱面的记号顺序（供工具栏渲染）。 */
export const REPEAT_MARK_ORDER: RepeatMarkType[] = [
  'repeatStart',
  'repeatEnd',
  'volta',
  'segno',
  'toCoda',
  'coda',
  'fine',
  'dc',
  'ds',
];

/** 生成唯一记号 id。 */
let markIdCounter = 0;
export function nextMarkId(): string {
  markIdCounter += 1;
  return `mark-${markIdCounter}-${Date.now().toString(36)}`;
}

/** C4..C5 的半音音阶（13 个键），覆盖全部音级（含升降号）。 */
export const SCALE: number[] = Array.from({ length: 13 }, (_, i) => 60 + i);

/**
 * 电脑键盘 -> MIDI 的映射（半音阶，标准 DAW 键位）。
 * 白键 A S D F G H J K = C4 D4 E4 F4 G4 A4 B4 C5
 * 黑键 W E   T Y U     = C#4 D#4 F#4 G#4 A#4
 */
export const KEY_TO_MIDI: Record<string, number> = {
  a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66,
  g: 67, y: 68, h: 69, u: 70, j: 71, k: 72,
};

/** 反向映射：MIDI -> 键盘按键（提示用）。 */
export const MIDI_TO_KEY: Record<number, string> = Object.fromEntries(
  Object.entries(KEY_TO_MIDI).map(([key, midi]) => [midi, key.toUpperCase()]),
);

/**
 * 示例旋律：覆盖全部五种时值与全部白键音级（C4..C5）。
 * 用于一打开就能听、能看到所有时值的符头差异。
 */
export function createSampleMelody(): ScoreNote[] {
  const seq: Array<[number, NoteDuration]> = [
    [60, 'whole'],     // C4 全音符
    [62, 'half'],      // D4 二分音符
    [64, 'quarter'],   // E4 四分音符
    [65, 'eighth'],    // F4 八分音符
    [67, 'eighth'],    // G4 八分音符
    [69, 'sixteenth'], // A4 十六分音符
    [71, 'sixteenth'], // B4 十六分音符
    [72, 'quarter'],   // C5 四分音符
  ];
  return seq.map(([midi, duration], index) => ({
    id: `note-${index + 1}`,
    midi,
    duration,
  }));
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** MIDI note -> 音名，例如 60 -> "C4"。 */
export function midiToName(midi: number): string {
  const name = NOTE_NAMES[midi % 12] ?? 'C';
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

/** MIDI note -> 频率（Hz），A4=440。 */
export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * MIDI note -> 高音谱号内的 y 坐标（viewBox 单位，相对于该行五线谱的 translateY）。
 * 一行五线谱本地坐标里，最下方第一线 y = lineGap*5（=10），对应 E4（MIDI 64）。
 */
export function midiToStaffY(midi: number, heightPercent = 10): number {
  const lineGap = heightPercent / 5;
  const bottomLineY = lineGap * 5;
  return bottomLineY - (midi - 64) * (lineGap / 2);
}

/** 反向：谱面本地 y -> MIDI（拖动时吸附到最近半音）。 */
export function staffYToMidi(y: number, heightPercent = 10): number {
  const lineGap = heightPercent / 5;
  const bottomLineY = lineGap * 5;
  const steps = Math.round((bottomLineY - y) / (lineGap / 2));
  return 64 + steps;
}

/** 生成唯一 id。 */
let idCounter = 1000;
export function nextNoteId(): string {
  idCounter += 1;
  return `note-${idCounter}`;
}
