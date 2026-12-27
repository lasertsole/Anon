/**
 * 乐队总谱聚合层：把各乐器的编辑产物转换成**一份共享时间轴的 BandScore**。
 *
 * 四种编辑产物各自的模型（`Score` / `TabScore` / `ScoreNote[]` / `DrumScore`）都是
 * “单乐器视角”的：小节数、拍号、音高含义都不一样。总谱要求的恰好相反 ——
 * 所有乐器共享同一套小节边界、同一个拍号、同一条时间轴。这一层负责：
 *
 *  1. **乐器元数据**（谱表数 / 谱号 / 移调 / 记谱类别）集中在 `BAND_INSTRUMENTS`；
 *  2. **转换**：各乐器 → `Part`（音高一律存**实际音高**，移调只在排版层做）；
 *  3. **对齐**：小节数取最长者，短的补空小节（空小节 = 全休止，渲染层画全休止符），
 *     全谱共用第一个声部的小节长度 / 拍号 / 调号；
 *  4. **顺序**：按总谱惯例 Vocal → Piano → Keyboard → Guitar → Bass → Drum（打击乐永远最底）。
 *
 * 纯 TS、无 Vue / Nuxt 依赖，可被 Node（type stripping）直接 import；
 * 模块内相互引用一律写显式 `.ts` 后缀。
 */
import {
  frac,
  timeSignatureTicks,
  type BandScore,
  type ClefChangeMark,
  type ClefLike,
  type InstrumentSpec,
  type Measure,
  type NoteEvent,
  type Part,
  type Score,
  type TempoEvent,
  type TimeSignature
} from '../scoreModel.ts';
import { DURATION_BEATS, type ScoreNote } from '../score.ts';
import { DRUM_MIDI, type DrumScore } from '../drum/drumModel.ts';
import { fretToMidi, type TabScore } from '../tab/tabModel.ts';
import { shapePartDynamics } from './bandDynamics.ts';

/** 乐器 id（人声 + 节奏组 + 电子琴；键盘与钢琴分开记谱）。 */
export type BandInstrumentId = 'vocal' | 'piano' | 'guitar' | 'bass' | 'keyboard' | 'drum';

/** 默认每四分音符 tick 数（与编辑器 / TAB / 鼓谱的空谱一致）。 */
export const DEFAULT_BAND_TICKS_PER_QUARTER = 384;

/**
 * 总谱顺序（top → bottom）：Vocal → Piano（大谱表）→ Keyboard（电子琴大谱表）→ Guitar → Bass → Drum。
 *
 * 这是总谱惯例：人声旋律在最上、treble 和声乐器次之、bass 再往下、**percussion 永远最底**
 * （Gould《Behind Bars》与各总谱惯例一致）。将来加管弦乐器时按
 * woodwinds → brass → percussion → rhythm 扩展，不另起一套顺序。
 */
export const BAND_INSTRUMENT_ORDER: readonly BandInstrumentId[] = [
  'vocal',
  'piano',
  'keyboard',
  'guitar',
  'bass',
  'drum'
];

/**
 * 每件乐器的记谱元数据。
 *
 * - `staves`：piano / keyboard = 2（大谱表），其余 = 1；
 * - `clef`：piano / keyboard = [treble, bass]，bass = [bass]，鼓 = [percussion]，人声 = [treble]；
 * - `transposition`：**实际音高 − 记谱音高**，吉他 / 贝斯 = −12（记谱高八度的 8vb 记法）；
 * - `notation`：pitched / tab / percussion（鼓是非音高，位置由 `drumNotation` 查表）。
 */
export const BAND_INSTRUMENTS: Record<BandInstrumentId, InstrumentSpec> = {
  vocal: {
    id: 'vocal',
    name: 'band.instrument.vocal',
    staves: 1,
    clef: ['treble'],
    transposition: 0,
    notation: 'pitched'
  },
  piano: {
    id: 'piano',
    name: 'band.instrument.piano',
    staves: 2,
    clef: ['treble', 'bass'],
    transposition: 0,
    notation: 'pitched'
  },
  guitar: {
    id: 'guitar',
    name: 'band.instrument.guitar',
    staves: 1,
    clef: ['treble'],
    transposition: -12,
    notation: 'tab'
  },
  keyboard: {
    id: 'keyboard',
    name: 'band.instrument.keyboard',
    staves: 2,
    clef: ['treble', 'bass'],
    transposition: 0,
    notation: 'pitched'
  },
  bass: {
    id: 'bass',
    name: 'band.instrument.bass',
    staves: 1,
    clef: ['bass'],
    transposition: -12,
    notation: 'pitched'
  },
  drum: {
    id: 'drum',
    name: 'band.instrument.drum',
    staves: 1,
    clef: ['percussion'],
    transposition: 0,
    notation: 'percussion'
  }
};

/** 取乐器元数据（未知 id 退回单谱表高音谱号，避免抛异常打断排版）。 */
export function instrumentSpecOf(id: string): InstrumentSpec {
  return (
    (BAND_INSTRUMENTS as Record<string, InstrumentSpec | undefined>)[id] ?? {
      id,
      name: 'band.instrument.unknown',
      staves: 1,
      clef: ['treble'],
      transposition: 0,
      notation: 'pitched'
    }
  );
}

/** 声部的谱表数（省略 `instrument` 的旧 Part 按钢琴大谱表的两谱表处理）。 */
export function partStaffCount(part: Part): number {
  return Math.max(1, part.instrument?.staves ?? 1);
}

/** 声部某张谱表的起始谱号（`Measure.staffClefs` 优先，其次乐器默认谱号）。 */
export function partStaffClef(part: Part, measure: Measure | undefined, staff: number): ClefLike {
  const fromMeasure = measure?.staffClefs?.[staff];
  if (fromMeasure) return fromMeasure;
  if (staff === 0 && measure?.clef) return measure.clef;
  const spec = part.instrument;
  if (spec) return spec.clef[staff] ?? spec.clef[0] ?? part.clef;
  return part.clef;
}

/**
 * 显示音高：`transposed` 谱把实际音高抬成记谱音高（吉他 / 贝斯 +12），
 * `concert` 谱保持实际音高。
 */
export function displayMidiOf(part: Part, midi: number, mode: 'concert' | 'transposed'): number {
  if (mode !== 'transposed') return midi;
  return midi - (part.instrument?.transposition ?? 0);
}

/** 按乐器顺序排序（未知乐器排在最后，保持传入顺序）。 */
export function sortBandParts(parts: Part[]): Part[] {
  const rank = (id: string): number => {
    const index = BAND_INSTRUMENT_ORDER.indexOf(id as BandInstrumentId);
    return index >= 0 ? index : BAND_INSTRUMENT_ORDER.length;
  };
  return parts
    .map((part, order) => ({ part, order }))
    .sort((a, b) => rank(a.part.id) - rank(b.part.id) || a.order - b.order)
    .map(item => item.part);
}

/** 把声部内事件的谱表号夹到本声部的谱表范围内。 */
function clampStaff(staff: number | undefined, staves: number): number {
  const value = Number.isFinite(staff) ? Math.round(staff as number) : 0;
  return Math.min(Math.max(0, value), staves - 1);
}

/** 深拷贝一个小节并按谱表号重映射（合并钢琴上下两只手时用）。 */
function remapMeasureStaff(measure: Measure, staff: number, staves: number): Measure {
  const target = clampStaff(staff, staves);
  const changes: ClefChangeMark[] = [];
  if (measure.clefChange) changes.push({ ...measure.clefChange, staff: target });
  for (const change of measure.clefChanges ?? []) changes.push({ ...change, staff: target });
  return {
    ...measure,
    events: measure.events.map(voice => voice.map(event => ({ ...event, staff: target }))),
    staffClefs: undefined,
    clefChange: undefined,
    clefChanges: changes.length > 0 ? changes : undefined
  };
}

/**
 * 人声：单声部 `Score`（通常只有 `up`）→ 高音谱号单谱表 Part。
 *
 * 人声不移调、不合并双手：`up` 是主旋律；只有一份声部时直接取 `parts[0]`，
 * 所以 AI 扒出来的人声旋律谱可以原样进总谱，不需要改谱面数据。
 */
export function vocalPartFromScore(score: Score): Part {
  const spec = BAND_INSTRUMENTS.vocal;
  const source = score.parts.find(part => part.id === 'up') ?? score.parts[0];
  const measures: Measure[] = [];
  for (const [index, measure] of (source?.measures ?? []).entries()) {
    measures.push({
      ...measure,
      index,
      events: measure.events.map((voice, voiceIndex) =>
        voice.map(event => ({ ...event, voice: voiceIndex, staff: 0 }))
      ),
      clef: spec.clef[0]!,
      staffClefs: undefined,
      lengthTicks: measure.lengthTicks
    });
  }
  return { id: 'vocal', clef: spec.clef[0]!, measures, instrument: spec };
}

/**
 * 钢琴：`Score` 的 up / down 两个声部 → **一个两谱表 Part**。
 *
 * 为什么合并：总谱里钢琴占的是“一组两行谱表”，由一个小节线串起来（花括号连）。
 * 合并时上声部进谱表 0、下声部进谱表 1，两只手各自的起始谱号进 `staffClefs`、
 * 各自的换谱号带上 `staff` 号，所以“换的是哪只手”不会丢。
 */
export function pianoPartFromScore(score: Score): Part {
  const spec = BAND_INSTRUMENTS.piano;
  const upper = score.parts.find(part => part.id === 'up') ?? score.parts[0];
  const lower = score.parts.find(part => part.id === 'down') ?? score.parts[1];
  const sources: Array<{ measures: Measure[]; staff: number }> = [];
  if (upper) sources.push({ measures: upper.measures, staff: 0 });
  if (lower && lower !== upper) sources.push({ measures: lower.measures, staff: 1 });
  const count = sources.reduce((max, source) => Math.max(max, source.measures.length), 0);

  const measures: Measure[] = [];
  for (let index = 0; index < count; index += 1) {
    const base = sources[0]?.measures[index] ?? sources[1]?.measures[index];
    if (!base) continue;
    const events: NoteEvent[][] = [];
    const changes: ClefChangeMark[] = [];
    const staffClefs: ClefLike[] = [];
    for (const source of sources) {
      const measure = source.measures[index];
      if (measure) {
        const remapped = remapMeasureStaff(measure, source.staff, spec.staves);
        events.push(...remapped.events);
        changes.push(...(remapped.clefChanges ?? []));
        staffClefs[source.staff] = measure.clef ?? spec.clef[source.staff] ?? 'treble';
      }
    }
    // `events` 原本按声部组织；合并后按“声部序号”重建（同一声部序号内按 offset 排序）
    const byVoice = new Map<number, NoteEvent[]>();
    for (const voice of events) {
      for (const event of voice) {
        const list = byVoice.get(event.voice) ?? [];
        list.push(event);
        byVoice.set(event.voice, list);
      }
    }
    const voices = [...byVoice.keys()].sort((a, b) => a - b);
    measures.push({
      ...base,
      index,
      events: voices.map(voice => byVoice.get(voice)!.sort((a, b) => a.offset - b.offset)),
      keySignature: base.keySignature,
      timeSignature: base.timeSignature,
      clef: base.clef ?? spec.clef[0]!,
      staffClefs,
      clefChange: undefined,
      clefChanges: changes.length > 0 ? changes : undefined,
      lengthTicks: base.lengthTicks
    });
  }

  return {
    id: 'piano',
    clef: (measures[0]?.clef as ClefLike) ?? 'treble',
    measures,
    instrument: spec
  };
}

/** 电子琴：复用钢琴的双手合并逻辑，只换乐器 id 与记谱元数据。 */
export function keyboardPartFromScore(score: Score): Part {
  return {
    ...pianoPartFromScore(score),
    id: 'keyboard',
    instrument: BAND_INSTRUMENTS.keyboard
  };
}

/**
 * 吉他：`TabScore` → 有音高的单谱表 Part（谱号 treble）。
 *
 * 品位 → 实际音高走 `tabModel.fretToMidi()`（定弦 + 品位 + 变调夹），所以这里存的是
 * **实际音高**；记谱高八度由 `InstrumentSpec.transposition = -12` 在排版层处理。
 * 六线谱的“弦”信息不丢弃：`score.tab` 里仍保留原 TabScore，总谱只取音高与节奏。
 */
export function guitarPartFromTab(tab: TabScore): Part {
  const spec = BAND_INSTRUMENTS.guitar;
  const staff = tab.staves?.[0];
  const measures: Measure[] = [];
  for (const [index, measure] of (staff?.measures ?? []).entries()) {
    const events: NoteEvent[][] = [];
    for (let voice = 0; voice < measure.events.length; voice += 1) {
      const notes = measure.events[voice] ?? [];
      events.push(
        notes.map(note => ({
          id: note.id,
          kind: note.kind,
          offset: note.offset,
          onset: note.onset,
          duration: note.duration,
          pitches:
            note.kind === 'note'
              ? note.frets.map(fret => ({
                  midi: fretToMidi(staff!, fret),
                  tieToNext: fret.tieToNext ?? false
                }))
              : [],
          velocity: note.velocity,
          voice,
          staff: 0
        }))
      );
    }
    measures.push({
      index,
      events,
      keySignature: 0,
      timeSignature: measure.timeSignature,
      clef: spec.clef[0]!,
      barlineRight: measure.barlineRight,
      lengthTicks: measure.lengthTicks
    });
  }
  return { id: 'guitar', clef: spec.clef[0]!, measures, instrument: spec };
}

/** 贝斯编辑器的输入（`ScoreNote[]` 是顺序音流，没有小节概念，转换时按拍号切小节）。 */
export interface BassPartInput {
  notes: ScoreNote[];
  timeSignature?: TimeSignature;
  ticksPerQuarter?: number;
}

/** `ScoreNote.duration`（时值名）→ 四分音符为单位的分数。 */
export function noteDurationFraction(duration: ScoreNote['duration']): ReturnType<typeof frac> {
  const beats = DURATION_BEATS[duration] ?? 1;
  return frac(beats * 4, 4);
}

/**
 * 贝斯：编辑器 `ScoreNote[]` → 低音谱号单谱表 Part。
 *
 * 编辑器的贝斯谱是**顺序音流**（没有小节），这里按拍号把它们顺次切成小节；音符起点
 * 落在小节内相对位置，跨小节线长音留在起始小节（不自动拆成连音线——那是记谱细化，
 * MVP 不做，也不影响总谱对齐）。
 */
export function bassPartFromNotes(input: BassPartInput | ScoreNote[]): Part {
  const spec = BAND_INSTRUMENTS.bass;
  const notes = Array.isArray(input) ? input : input.notes;
  const time = (Array.isArray(input) ? undefined : input.timeSignature) ?? { num: 4, den: 4 };
  const tpq = (Array.isArray(input) ? undefined : input.ticksPerQuarter) ?? DEFAULT_BAND_TICKS_PER_QUARTER;
  const measureTicks = Math.max(1, timeSignatureTicks(time, tpq));

  const voices: NoteEvent[][] = [[]];
  let cursor = 0;
  let measureIndex = 0;
  for (const note of notes) {
    const duration = noteDurationFraction(note.duration);
    const durationTicks = Math.round((duration.num * tpq) / duration.den);
    // 音头落在小节内 → 留在本小节；起点已到/越过小节线 → 进入下一小节
    while (cursor >= measureTicks) {
      cursor -= measureTicks;
      measureIndex += 1;
    }
    voices[measureIndex] = voices[measureIndex] ?? [];
    voices[measureIndex]!.push({
      id: note.id,
      kind: 'note',
      offset: cursor,
      onset: measureIndex * measureTicks + cursor,
      duration,
      pitches: [{ midi: note.midi, tieToNext: note.tieToNext ?? false }],
      voice: 0,
      staff: 0
    });
    cursor += Math.max(1, durationTicks);
  }

  const count = Math.max(1, voices.length);
  const measures: Measure[] = [];
  for (let index = 0; index < count; index += 1) {
    measures.push({
      index,
      events: [voices[index] ?? []],
      keySignature: 0,
      timeSignature: time,
      clef: spec.clef[0]!,
      lengthTicks: measureTicks
    });
  }
  return { id: 'bass', clef: spec.clef[0]!, measures, instrument: spec };
}

/**
 * 鼓：`DrumScore` → 打击谱单谱表 Part。
 *
 * 鼓件不是音高：`Pitch.midi` 在这里放的是 **GM 打击乐 key**（`DRUM_MIDI`），
 * 排版层用 `drumNotation.percussionPositionOfMidi()` 查它在五线谱上的位置与符头形状。
 * 音高换算（`stepOf`）对这条声部完全不被调用。
 */
export function drumPartFromDrumScore(score: DrumScore): Part {
  const spec = BAND_INSTRUMENTS.drum;
  const tpq = score.ticksPerQuarter > 0 ? score.ticksPerQuarter : DEFAULT_BAND_TICKS_PER_QUARTER;
  const measures: Measure[] = [];
  let start = 0;
  for (const [index, measure] of (score.measures ?? []).entries()) {
    const events: NoteEvent[] = [];
    for (const note of measure.notes ?? []) {
      events.push({
        id: note.id,
        kind: 'note',
        offset: Math.max(0, note.onset - start),
        onset: note.onset,
        duration: frac(note.duration, tpq),
        pitches: [{ midi: DRUM_MIDI[note.drum] ?? DRUM_MIDI.snare }],
        velocity: note.velocity,
        voice: 0,
        staff: 0
      });
    }
    measures.push({
      index,
      events: [events.sort((a, b) => a.offset - b.offset)],
      keySignature: 0,
      timeSignature: measure.timeSignature,
      clef: spec.clef[0]!,
      lengthTicks: measure.lengthTicks
    });
    start += measure.lengthTicks;
  }
  return { id: 'drum', clef: spec.clef[0]!, measures, instrument: spec };
}

/** 对齐参数（取自参考声部 = 总谱里第一个有内容的乐器）。 */
export interface BandAlignReference {
  /** 全谱小节数。 */
  count: number;
  timeSignature: TimeSignature;
  keySignature: number;
  ticksPerQuarter: number;
}

/**
 * 小节对齐：所有声部补到同一小节数，缺的小节补**空小节**（渲染成全休止）。
 *
 * 补出来的小节用参考声部的拍号 / 调号 / 小节长度，所以小节线在整个系统里天然对齐；
 * 多出来的小节裁掉（各乐器长度不一致时以最长者为准，见 {@link buildBandScore}）。
 */
export function alignBandParts(parts: Part[], reference: BandAlignReference): Part[] {
  const measureTicks = Math.max(1, timeSignatureTicks(reference.timeSignature, reference.ticksPerQuarter));
  return parts.map(part => {
    const spec = part.instrument;
    const staves = partStaffCount(part);
    const measures: Measure[] = [];
    for (let index = 0; index < reference.count; index += 1) {
      const existing = part.measures[index];
      if (existing) {
        measures.push({ ...existing, index });
        continue;
      }
      const clefs: ClefLike[] = [];
      for (let staff = 0; staff < staves; staff += 1) clefs.push((spec?.clef[staff] as ClefLike) ?? part.clef);
      measures.push({
        index,
        events: [],
        keySignature: reference.keySignature,
        timeSignature: reference.timeSignature,
        clef: clefs[0] ?? part.clef,
        staffClefs: staves > 1 ? clefs : undefined,
        lengthTicks: measureTicks
      });
    }
    return { ...part, measures };
  });
}

/** 总谱聚合的输入：任何一件乐器缺席都允许（总谱只排已有的乐器）。 */
export interface BandScoreInput {
  vocal?: Score;
  piano?: Score;
  keyboard?: Score;
  guitar?: TabScore;
  bass?: BassPartInput | ScoreNote[];
  drum?: DrumScore;
  title?: string;
  subtitle?: string;
  composer?: string;
  /** 速度（BPM）；没给 `tempoMap` 时用它合成一条恒速 tempo map。 */
  bpm?: number;
  tempoMap?: TempoEvent[];
  ticksPerQuarter?: number;
  pickupTicks?: number;
  source?: string;
  /** 是否补/重塑力度（默认 true；关掉只用于需要原样数据的对比测试）。 */
  shapeDynamics?: boolean;
}

/** 取第一小节拍号（没有就 4/4）。 */
function firstTimeSignature(part: Part | undefined): TimeSignature {
  return part?.measures[0]?.timeSignature ?? { num: 4, den: 4 };
}

/**
 * 把各乐器编辑产物聚合成一份 BandScore。
 *
 * 规范落地点：
 *  - 乐器顺序固定（Vocal → Piano → Keyboard → Guitar → Bass → Drum），与传入顺序无关；
 *  - 小节数取最长者、其余补空小节（对齐，`alignBandParts`）；
 *  - 拍号 / 调号 / 小节长度全谱统一（取第一个乐器的第一小节）；
 *  - 各乐器音高一律存**实际音高**（concert），transposed 谱由排版层换算。
 */
export function buildBandScore(input: BandScoreInput): BandScore {
  const converted: Part[] = [];
  if (input.vocal) converted.push(vocalPartFromScore(input.vocal));
  if (input.piano) converted.push(pianoPartFromScore(input.piano));
  if (input.keyboard) converted.push(keyboardPartFromScore(input.keyboard));
  if (input.guitar) converted.push(guitarPartFromTab(input.guitar));
  if (input.bass) converted.push(bassPartFromNotes(input.bass));
  if (input.drum) converted.push(drumPartFromDrumScore(input.drum));

  const parts = sortBandParts(converted);
  const ticksPerQuarter =
    input.ticksPerQuarter ??
    input.piano?.ticksPerQuarter ??
    input.vocal?.ticksPerQuarter ??
    input.keyboard?.ticksPerQuarter ??
    input.guitar?.ticksPerQuarter ??
    input.drum?.ticksPerQuarter ??
    DEFAULT_BAND_TICKS_PER_QUARTER;

  const reference: BandAlignReference = {
    count: parts.reduce((max, part) => Math.max(max, part.measures.length), 0),
    timeSignature: firstTimeSignature(parts[0]),
    keySignature: parts[0]?.measures[0]?.keySignature ?? 0,
    ticksPerQuarter
  };
  const aligned = alignBandParts(parts, reference);
  // 力度层：缺力度 / 恒定力度（AI 扒谱常见）的声部按拍位重音与乐句弧线补出起伏，
  // 已有真实力度分布的声部原样保留 —— 见 `bandDynamics.shapePartDynamics()`。
  const shaped =
    input.shapeDynamics === false ? aligned : aligned.map(part => shapePartDynamics(part, { ticksPerQuarter }));

  const tempoMap: TempoEvent[] =
    input.tempoMap && input.tempoMap.length > 0
      ? input.tempoMap
      : [{ tick: 0, usPerQuarter: Math.round(60_000_000 / Math.max(1, input.bpm ?? 120)) }];

  const totalTicks = (aligned[0]?.measures ?? []).reduce((sum, measure) => sum + measure.lengthTicks, 0);

  return {
    title:
      input.title ??
      input.vocal?.title ??
      input.piano?.title ??
      input.keyboard?.title ??
      input.guitar?.title ??
      input.drum?.title ??
      '',
    subtitle:
      input.subtitle ??
      input.vocal?.subtitle ??
      input.piano?.subtitle ??
      input.keyboard?.subtitle ??
      input.guitar?.subtitle,
    composer:
      input.composer ??
      input.vocal?.composer ??
      input.piano?.composer ??
      input.keyboard?.composer ??
      input.guitar?.composer,
    parts: shaped,
    tempoMap,
    ticksPerQuarter,
    totalTicks,
    pickupTicks: input.pickupTicks ?? input.piano?.pickupTicks ?? 0,
    source: input.source ?? 'band'
  };
}

/** 总谱里用到的乐器 id（按总谱顺序）。 */
export function bandInstrumentIds(score: BandScore): string[] {
  return score.parts.map(part => part.id);
}

/** 某件乐器的小节数（对齐之后应当全谱一致）。 */
export function bandPartMeasureCount(score: BandScore, id: string): number {
  return score.parts.find(part => part.id === id)?.measures.length ?? 0;
}

/** 总谱里所有谱表数之和（渲染/布局用它开 N 行谱表）。 */
export function bandStaffCount(score: BandScore): number {
  return score.parts.reduce((sum, part) => sum + partStaffCount(part), 0);
}

/** 一件乐器在某系统里的谱号数组（按谱表顺序）。 */
export function bandPartClefs(part: Part): ClefLike[] {
  const staves = partStaffCount(part);
  const out: ClefLike[] = [];
  for (let staff = 0; staff < staves; staff += 1) {
    out.push(partStaffClef(part, part.measures[0], staff));
  }
  return out;
}
