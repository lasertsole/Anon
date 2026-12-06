/**
 * 编辑器扁平音符流 -> 结构化大谱表 Score 的桥接层。
 *
 * 两套模型并存（见 scoreModel.ts 文件头）：编辑器一直用 score.ts 的
 * `ScoreNote[]` 扁平流（只有 midi / 时值 / 连音），而大谱表渲染层
 * （scoreLayout + ScorePage.vue）吃的是 `Score -> Part(up/down) -> Measure -> NoteEvent`。
 * 本模块是两者之间**唯一**的转换点：
 *
 *  - 时值：`DURATION_BEATS`（拍）按 `ticksPerQuarter` 换成 tick，再用 `frac` 得到精确分数；
 *  - 小节：按 4/4 顺次打包，音符跨小节线时先补满当前小节再起新小节（记谱惯例，而不是把小节拉长）；
 *  - 分谱表：midi >= `TREBLE_BASS_SPLIT_MIDI`（C4）进 up=treble，低于它的进 down=bass；
 *  - 空位：每个谱表每个小节的空隙都补 rest，整小节空着就是一个全休止符；
 *  - id：音符事件沿用 `ScoreNote.id`，rest 用 `rest-<part>-m<小节>-o<偏移>` 稳定派生
 *    （播放高亮 / 拖动命中都靠它反查回原始音符）。
 *
 * 刻意不导入 Vue：本模块是纯函数，可被 `node --test` 直接 import。相互引用写显式
 * `.ts` 后缀（与 scoreModel.ts / scoreLayout.ts 的约定一致）。
 *
 * 重要：这里的产物是**派生值**。编辑器的真值永远是 useScore 里的 `notes`，
 * 本模块只被 `computed` 调用，不能反向写回。
 */
import { DURATION_BEATS, type NoteDuration, type ScoreNote } from './score.ts';
import {
  frac,
  type Clef,
  type Fraction,
  type Measure,
  type NoteEvent,
  type Part,
  type Pitch,
  type Score,
  type TimeSignature
} from './scoreModel.ts';
import { staffStep } from './render/scoreLayout.ts';
import { diatonicIndex, keySignatureAlter, naturalMidiOf, spellPitch } from './pitchSpelling.ts';

/** 每四分音符的 tick 数。取 480：五种时值（4 / 2 / 1 / 0.5 / 0.25 拍）都能整除。 */
export const BRIDGE_TICKS_PER_QUARTER = 480;

/** 桥接出来的乐谱一律写成 4/4。 */
export const BRIDGE_TIME_SIGNATURE: TimeSignature = { num: 4, den: 4 };

/**
 * 分谱表的分界音高：C4（MIDI 60）及以上进高音谱表，以下进低音谱表。
 * 与钢琴大谱表的惯例一致（中央 C 归右手）。
 */
export const TREBLE_BASS_SPLIT_MIDI = 60;

/** 编辑器没有 BPM 输入时的默认速度。 */
export const DEFAULT_BRIDGE_BPM = 120;

/** 桥接参数。 */
export interface BridgeOptions {
  /** 分类时间（BPM），写进 tempoMap 的第一项。 */
  bpm?: number;
  /** 每四分音符 tick 数，默认 {@link BRIDGE_TICKS_PER_QUARTER}。 */
  ticksPerQuarter?: number;
  /** 每小节拍数，默认 4（4/4）。 */
  beatsPerMeasure?: number;
  /** 谱表分界音高，默认 {@link TREBLE_BASS_SPLIT_MIDI}。 */
  splitMidi?: number;
  /** 标题（谱面标题区显示，编辑器留空）。 */
  title?: string;
}

/** 每种时值对应的精确分数（单位为四分音符）。 */
export function durationToFraction(duration: NoteDuration): Fraction {
  return beatsToFraction(DURATION_BEATS[duration] ?? 1);
}

/**
 * 分数 -> 五档时值名（拖动改音高时要用它触发试听音长）。
 * 取最接近的一档：编辑器只产生这五档，派生乐谱里的 rest 也只用这五档。
 */
export function fractionToDurationName(value: Fraction): NoteDuration {
  const beats = value.den === 0 ? 1 : value.num / value.den;
  let best: NoteDuration = 'quarter';
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const duration of Object.keys(DURATION_BEATS) as NoteDuration[]) {
    const distance = Math.abs(DURATION_BEATS[duration] - beats);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = duration;
    }
  }
  return best;
}

/** 拍数 -> 精确分数（以四分音符为单位）。用 1/4 拍做分母，五种时值都能精确表达。 */
export function beatsToFraction(beats: number): Fraction {
  return frac(Math.round(beats * 4), 4);
}

/** 该音高属于哪个谱表：0 = 上（treble），1 = 下（bass）。 */
export function staffIndexOf(midi: number, splitMidi: number = TREBLE_BASS_SPLIT_MIDI): 0 | 1 {
  return midi >= splitMidi ? 0 : 1;
}

/** 补空位用的时值阶梯（从长到短），单位 tick。 */
const REST_LADDER_BEATS = [4, 2, 1, 0.5, 0.25];

/**
 * 把 `[offset, offset + length)` 的空隙拆成若干个合法的休止符时值。
 *
 * 贪心取最长的能放下的时值：整小节空着就正好是一个全休止，而不会是一串四分休止。
 */
export function restBeatsForGap(lengthBeats: number): number[] {
  const out: number[] = [];
  let remaining = Math.round(lengthBeats * 4) / 4;
  for (const value of REST_LADDER_BEATS) {
    while (remaining >= value - 1e-9) {
      out.push(value);
      remaining = Math.round((remaining - value) * 4) / 4;
    }
  }
  return out;
}

/** 一个已经排好位置（小节 + 小节内偏移）的音符。 */
interface PlacedNote {
  note: ScoreNote;
  /** 小节序号（0-based）。 */
  measureIndex: number;
  /** 小节内偏移（tick）。 */
  offset: number;
  /** 时值（tick）。 */
  length: number;
  staff: 0 | 1;
}

/** 把扁平音符流按 4/4 顺序打包成「小节 + 偏移」的位置表。 */
function placeNotes(
  notes: readonly ScoreNote[],
  barTicks: number,
  ticksPerQuarter: number,
  splitMidi: number
): PlacedNote[] {
  const placed: PlacedNote[] = [];
  let measureIndex = 0;
  let offset = 0;
  for (const note of notes) {
    const length = Math.max(1, Math.round((DURATION_BEATS[note.duration] ?? 1) * ticksPerQuarter));
    // 放不下就换行：先结束当前小节（空隙稍后补 rest），从新小节第 0 tick 起。
    while (offset > 0 && offset + length > barTicks) {
      measureIndex += 1;
      offset = 0;
    }
    placed.push({ note, measureIndex, offset, length, staff: staffIndexOf(note.midi, splitMidi) });
    offset += length;
  }
  return placed;
}

/** 单小节单谱表的事件表（含补位休止）。 */
function measureEvents(
  partId: 'up' | 'down',
  staff: 0 | 1,
  measureIndex: number,
  barTicks: number,
  measureStartTick: number,
  notes: readonly PlacedNote[],
  tieToNextIds: ReadonlySet<string>,
  ticksPerQuarter: number
): NoteEvent[] {
  const events: NoteEvent[] = [];
  let cursor = 0;

  const pushRest = (offset: number, length: number): void => {
    for (const beats of restBeatsForGap(length / ticksPerQuarter)) {
      const durationTicks = Math.round(beats * ticksPerQuarter);
      events.push({
        id: `rest-${partId}-m${measureIndex}-o${offset}`,
        kind: 'rest',
        offset,
        onset: measureStartTick + offset,
        duration: beatsToFraction(beats),
        pitches: [],
        voice: 0,
        staff
      });
      offset += durationTicks;
    }
  };

  for (const placed of notes) {
    if (placed.offset > cursor) pushRest(cursor, placed.offset - cursor);
    const pitch: Pitch = { midi: placed.note.midi };
    if (placed.note.tieToNext && tieToNextIds.has(placed.note.id)) pitch.tieToNext = true;
    events.push({
      id: placed.note.id,
      kind: 'note',
      offset: placed.offset,
      onset: measureStartTick + placed.offset,
      duration: durationToFraction(placed.note.duration),
      pitches: [pitch],
      voice: 0,
      staff
    });
    cursor = placed.offset + placed.length;
  }
  if (cursor < barTicks) pushRest(cursor, barTicks - cursor);
  return events;
}

/** 音符 -> 事件 id 集合，用于「真正连到下一音」的判定。 */
function tieTargets(notes: readonly ScoreNote[]): Set<string> {
  const ids = new Set<string>();
  notes.forEach((note, index) => {
    const next = notes[index + 1];
    if (!note.tieToNext || !next) return;
    // 旧渲染层只在两个音同音高时画连音线，这里保持一致：不同音高忽略 tie 标记。
    if (next.midi !== note.midi) return;
    ids.add(note.id);
  });
  return ids;
}

/**
 * 编辑器音符流 -> 大谱表 Score。
 *
 * 形态固定为两个声部（up = treble 上谱表，down = bass 下谱表），小节数由内容长度
 * 决定，且**至少一个小节**：空编辑器也要画出一个空的 4/4 大谱表（两个全休止符）。
 */
export function editorNotesToScore(
  notes: readonly ScoreNote[] = [],
  bpm: number = DEFAULT_BRIDGE_BPM,
  options: BridgeOptions = {}
): Score {
  const ticksPerQuarter = options.ticksPerQuarter ?? BRIDGE_TICKS_PER_QUARTER;
  const beatsPerMeasure = options.beatsPerMeasure ?? BRIDGE_TIME_SIGNATURE.num;
  const splitMidi = options.splitMidi ?? TREBLE_BASS_SPLIT_MIDI;
  const barTicks = Math.max(1, Math.round(beatsPerMeasure * ticksPerQuarter));

  const placed = placeNotes(notes, barTicks, ticksPerQuarter, splitMidi);
  const measureCount = Math.max(1, ...placed.map(item => item.measureIndex + 1));
  const ties = tieTargets(notes);

  const buildPart = (id: 'up' | 'down', staff: 0 | 1, clef: Clef): Part => {
    const measures: Measure[] = [];
    for (let index = 0; index < measureCount; index += 1) {
      const measureStartTick = index * barTicks;
      const mine = placed
        .filter(item => item.measureIndex === index && item.staff === staff)
        .sort((a, b) => a.offset - b.offset);
      measures.push({
        index,
        events: [measureEvents(id, staff, index, barTicks, measureStartTick, mine, ties, ticksPerQuarter)],
        keySignature: 0,
        timeSignature: { ...BRIDGE_TIME_SIGNATURE },
        clef,
        lengthTicks: barTicks
      });
    }
    return { id, clef, measures };
  };

  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : DEFAULT_BRIDGE_BPM;

  return {
    title: options.title ?? '',
    parts: [buildPart('up', 0, 'treble'), buildPart('down', 1, 'bass')],
    tempoMap: [{ tick: 0, usPerQuarter: Math.round(60_000_000 / safeBpm) }],
    ticksPerQuarter,
    totalTicks: measureCount * barTicks,
    pickupTicks: 0,
    source: 'editor'
  };
}

/** 每个谱号「最下面一条线」的全音阶序号缓存（按 clef + 调号）。 */
const bottomLineCache = new Map<string, number>();

/**
 * 谱号 + 调号下「最下面一条线」的全音阶序号。
 *
 * 不写死数字表（scoreLayout.ts 内部那份是私有常量），而是**反查 staffStep**：
 * 找到 staffStep === 0 的音高，再用它算全音阶序号。这样即使以后排版层的谱号锚点
 * 变了，这里的反算也不会悄悄漂移。
 */
export function bottomLineDiatonic(clef: Clef, fifths = 0): number {
  const key = `${clef}:${fifths}`;
  const cached = bottomLineCache.get(key);
  if (cached !== undefined) return cached;
  let resolved = diatonicIndex({ letter: 2, alter: 0, octave: 4 });
  for (let midi = 0; midi <= 127; midi += 1) {
    if (staffStep(midi, clef, fifths) === 0) {
      resolved = diatonicIndex(spellPitch(midi, fifths));
      break;
    }
  }
  bottomLineCache.set(key, resolved);
  return resolved;
}

/**
 * `staffStep` 的逆：谱表步进 -> MIDI 音高（竖拖改音高用）。
 *
 * 必须在**音符所在谱表自己的谱号**下反算：同样是「往下拖一个线间距」，低音谱表
 * 得到的是另一组音高（BOTTOM 线 = G2，而不是 E4）。用旧的 100 高 viewBox 换算
 * 在双谱表下会直接把音高改错。
 */
export function staffStepToMidi(step: number, clef: Clef, fifths = 0): number {
  const diatonic = bottomLineDiatonic(clef, fifths) + step;
  const letter = ((diatonic % 7) + 7) % 7;
  const octave = (diatonic - letter) / 7;
  return naturalMidiOf(letter, octave) + keySignatureAlter(letter, fifths);
}

/** 某个音高在给定谱号下的步进（拖动开始时记录起点用）。 */
export function midiToStaffStep(midi: number, clef: Clef, fifths = 0): number {
  return staffStep(midi, clef, fifths);
}

/** 从派生乐谱里反查某个音符 id 所在的小节序号。 */
export function measureIndexOfEvent(score: Score, eventId: string): number {
  for (const part of score.parts) {
    for (const measure of part.measures) {
      for (const voice of measure.events) {
        if (voice.some(event => event.id === eventId)) return measure.index;
      }
    }
  }
  return -1;
}
