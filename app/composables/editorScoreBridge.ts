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
 *  - 分谱表：**按谱号推导**，不再写死「midi >= C4 进上谱表」。每个音先按
 *    `clefMap` / `clefChanges` 求出它所在小节、所在 tick 处**实际生效的谱号**
 *    （`clefMapping.effectiveClefAt`），再用该谱号下的全音阶步进判断它落在哪条谱表：
 *    步进 >= 0（底线及以上）进 up，否则进 down。这样 alto / tenor / 8va / 8vb 下
 *    同一个 midi 会落到正确的谱表上（例如 8vb 高音谱表里 C4 仍在 up，而普通高音谱表
 *    里 C4 也在 up，但低音谱表里 C4 会落到 down 的上方加线）。
 *    只有在**完全没有谱号信息**（既无 `clefMap` 也无 `clefChanges`）时才退回旧的
 *    `TREBLE_BASS_SPLIT_MIDI`（C4）阈值，保证不传谱号的调用方行为不变；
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
  type ClefLike,
  type ClefSpec,
  type Fraction,
  type Measure,
  type NoteEvent,
  type Part,
  type Pitch,
  type Score,
  type TimeSignature
} from './scoreModel.ts';
import {
  bottomLineDiatonicOf,
  clefSpecEquals,
  clefSpecValue,
  effectiveClefAt,
  midiOfStep,
  stepOf,
  toClefSpec
} from './render/clefMapping.ts';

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

/** 一次谱号变化（编辑器侧写法：小节用 0-based 序号，offset 默认 0 = 小节起点）。 */
export interface BridgeClefChange {
  part: 'up' | 'down';
  /** 0-based 小节序号。 */
  measureIndex: number;
  /** 小节内偏移（tick）；省略 = 0（小节起点）。 */
  offset?: number;
  clef: ClefLike;
}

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
  /**
   * 每个谱表的谱号（可以是非常规谱号 / 八度谱号）。
   * 省略时沿用钢琴惯例：上谱表 treble、下谱表 bass。
   */
  clefMap?: { up?: ClefLike; down?: ClefLike };
  /**
   * 小节中途换谱号（按 measureIndex + offset 生效，之后的音按新谱号定位）。
   *
   * 与 Score 的数据结构一致：offset 为 0 时写 `Measure.clef`（并成为后续小节的
   * 起始谱号），offset 在 (0, 小节长度) 内写 `clefChange` / `clefChanges`。
   */
  clefChanges?: BridgeClefChange[];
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

/**
 * 该音高属于哪个谱表：0 = 上（treble），1 = 下（bass）。
 *
 * 这是**没有谱号信息时**的兜底判定（纯 MIDI 阈值，C4 分界）。有谱号时请用
 * {@link staffIndexOfClef}：alto / tenor / 8va / 8vb 下同一个 midi 的正确归属
 * 与 C4 阈值无关。
 */
export function staffIndexOf(midi: number, splitMidi: number = TREBLE_BASS_SPLIT_MIDI): 0 | 1 {
  return midi >= splitMidi ? 0 : 1;
}

/**
 * 按**实际生效的谱号**判定音高属于哪个谱表。
 *
 * 判据是「该音在这个谱号下的全音阶步进」：步进 >= 0（底线及以上）进上谱表，
 * 否则进下谱表。这样谱号本身（含八度偏移）就决定了归属，不再依赖写死的 C4 阈值。
 *
 * @param midi  实际音高
 * @param clef  该音所在位置实际生效的谱号（含八度偏移）
 * @param fifths 调号（影响黑键拼写，进而影响步进）
 */
export function staffIndexOfClef(midi: number, clef: ClefLike, fifths = 0): 0 | 1 {
  return stepOf(midi, clef, fifths) >= 0 ? 0 : 1;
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

/**
 * 把扁平音符流按 4/4 顺序打包成「小节 + 偏移」的位置表。
 *
 * 谱表归属由 `resolveClef(measureIndex, offset)` 给出的**实际生效谱号**决定
 * （见 {@link staffIndexOfClef}）；`resolveClef` 返回 `null` 表示调用方没有任何
 * 谱号信息，此时退回 `splitMidi` 的 C4 阈值，保持旧行为不变。
 */
function placeNotes(
  notes: readonly ScoreNote[],
  barTicks: number,
  ticksPerQuarter: number,
  splitMidi: number,
  resolveClef: (measureIndex: number, offset: number) => ClefLike | null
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
    const clef = resolveClef(measureIndex, offset);
    const staff = clef ? staffIndexOfClef(note.midi, clef) : staffIndexOf(note.midi, splitMidi);
    placed.push({ note, measureIndex, offset, length, staff });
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
 * 形态固定为两个声部（up = 上谱表，down = 下谱表），小节数由内容长度决定，且
 * **至少一个小节**：空编辑器也要画出一个空的 4/4 大谱表（两个全休止符）。
 *
 * 谱号不再写死：`options.clefMap` 给出每个谱表的（可能是非常规 / 八度）谱号，
 * `options.clefChanges` 给出小节中途换谱号。谱号状态像 `lyNotation.applyClefMarks`
 * 一样**跨小节延续**：一处换号之后，后面小节沿用新谱号，直到再次换号。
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

  /**
   * 有没有任何谱号信息。没有时 `placeNotes` 退回 C4 阈值，行为与改动前完全一致。
   */
  const hasClefInfo = Boolean(options.clefMap?.up || options.clefMap?.down || options.clefChanges?.length);

  /**
   * 某个 tick 处**实际生效的谱号**（含八度偏移），用于判定谱表归属。
   *
   * 这里把 `clefMap` / `clefChanges` 先折算成「该小节起点谱号 + 小节内换号」的
   * 临时 `Measure` 形状，再交给 `clefMapping.effectiveClefAt` —— 与渲染层用的是
   * **同一个**判定函数，所以「画在哪条谱表」与「画在第几线」不会各说各话。
   *
   * 返回 `null` = 调用方没给谱号，交给 `placeNotes` 走 C4 兜底。
   */
  const resolveClef = (measureIndex: number, offset: number): ClefLike | null => {
    if (!hasClefInfo) return null;
    // 起点谱号：clefMap 优先，缺省沿用钢琴惯例（上 treble / 下 bass）。
    // 谱表归属判定发生在「还不知道该音属于哪个谱表」之前，所以这里用上谱表的
    // 起点谱号作为基准；下谱表的音会在步进判定里自然落到 down。
    const startClef = toClefSpec(options.clefMap?.up ?? 'treble');
    const changes = (options.clefChanges ?? [])
      .filter(change => change.measureIndex === measureIndex)
      .map(change => ({ offset: Math.max(0, Math.round(change.offset ?? 0)), clef: change.clef }));
    const probe: Pick<Measure, 'clef' | 'clefChange' | 'clefChanges'> = {
      clef: clefSpecValue(startClef),
      clefChange: undefined,
      clefChanges: changes.length ? changes : undefined
    };
    return effectiveClefAt(probe, offset);
  };

  const placed = placeNotes(notes, barTicks, ticksPerQuarter, splitMidi, resolveClef);
  const measureCount = Math.max(1, ...placed.map(item => item.measureIndex + 1));
  const ties = tieTargets(notes);

  /** 某个声部在某小节里的换谱号（按 offset 升序）。 */
  const changesFor = (id: 'up' | 'down', index: number): BridgeClefChange[] =>
    (options.clefChanges ?? [])
      .filter(change => change.part === id && change.measureIndex === index)
      .slice()
      .sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));

  const buildPart = (id: 'up' | 'down', staff: 0 | 1, defaultClef: ClefLike): Part => {
    const start = toClefSpec(options.clefMap?.[id] ?? defaultClef);
    const measures: Measure[] = [];
    let running: ClefSpec = start;

    for (let index = 0; index < measureCount; index += 1) {
      const measureStartTick = index * barTicks;
      const mine = placed
        .filter(item => item.measureIndex === index && item.staff === staff)
        .sort((a, b) => a.offset - b.offset);

      // 本小节起点谱号 = 上一小节结束时延续下来的谱号（offset <= 0 的换号会改写它）
      let startClefOfMeasure: ClefSpec = running;
      let lastClef: ClefSpec = running;
      const inside: Array<{ offset: number; clef: ClefLike }> = [];
      for (const change of changesFor(id, index)) {
        const offset = Math.max(0, Math.round(change.offset ?? 0));
        const spec = toClefSpec(change.clef, lastClef.kind);
        if (offset <= 0) {
          // 小节起点换号：直接改 Measure.clef（也就成为后续小节的起点）
          startClefOfMeasure = spec;
          lastClef = spec;
        } else if (offset >= barTicks) {
          // 写在小节线上：算下一小节起点（与 .ly 导入同一口径）
          lastClef = spec;
        } else if (inside.length > 0 && clefSpecEquals(inside[inside.length - 1]!.clef, spec)) {
          // 同一处重复写同一个谱号：幂等
        } else {
          inside.push({ offset, clef: clefSpecValue(spec) });
          lastClef = spec;
        }
      }

      // `Measure.clef` 是**小节起点**的谱号：小节中途的换号只写进 clefChange(s)，
      // 不能反过来改起点谱号（否则前半段的音会按后半段的谱号定位）。
      const measure: Measure = {
        index,
        events: [measureEvents(id, staff, index, barTicks, measureStartTick, mine, ties, ticksPerQuarter)],
        keySignature: 0,
        timeSignature: { ...BRIDGE_TIME_SIGNATURE },
        clef: clefSpecValue(startClefOfMeasure),
        lengthTicks: barTicks
      };
      if (inside.length === 1) measure.clefChange = inside[0]!;
      else if (inside.length > 1) measure.clefChanges = inside;
      measures.push(measure);
      running = lastClef;
    }
    return { id, clef: clefSpecValue(start), measures };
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

/**
 * 谱号（含八度偏移）下「最下面一条线」的全音阶序号。
 *
 * 薄包装：真值在 `clefMapping.BOTTOM_LINE_DIATONIC` / `bottomLineDiatonicOf()`。
 * 旧实现靠「从 midi 0..127 里扫出 staffStep === 0 的音再反查」来避免抄表，但那
 * 等于把同一个换算又写了一遍，且 8va/8vb 会让扫描结果随八度偏移漂移；现在直接用
 * 共享的解析式。
 *
 * `fifths` 参数保留只为兼容旧调用（底线是自然音，与调号无关）。
 */
export function bottomLineDiatonic(clef: ClefLike, fifths = 0): number {
  void fifths;
  return bottomLineDiatonicOf(clef);
}

/**
 * `stepOf` 的逆：谱表步进 -> MIDI 音高（竖拖改音高用）。
 *
 * 已废弃：真值在 `clefMapping.midiOfStep()`，调用方请直接 import 它。
 * 保留这个别名只为不破坏既有 import（`EditorGrandStaff.vue` 已改为直接用
 * `midiOfStep`，新代码不应再引用本函数）。
 *
 * @deprecated 用 `clefMapping.midiOfStep(step, clef, fifths)`。
 */
export function staffStepToMidi(step: number, clef: ClefLike, fifths = 0): number {
  return midiOfStep(step, clef, fifths);
}

/** 某个音高在给定谱号下的步进（拖动开始时记录起点用）。 */
export function midiToStaffStep(midi: number, clef: ClefLike, fifths = 0): number {
  return stepOf(midi, clef, fifths);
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
