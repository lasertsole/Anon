/**
 * 编辑器记谱文档：edition 的**真值模型**。
 *
 * 背景（见 `TODO/release-blockers.md` 第 12 项）：编辑器过去用 `score.ts` 的
 * 扁平 `ScoreNote[]`（单音、五档时值、tie），而真实钢琴谱用的是 `scoreModel.ts` 的
 * `NoteEvent` / `Score`（和弦、休止、附点、连音、装饰音、slur、演奏法、力度、谱号变更、
 * 多声部）。本模块把编辑器的真值切到 **`NoteEvent`**：
 *
 *  - `EditorEvent` = `NoteEvent` 去掉 `offset` / `onset`——编辑时事件是一条**有序流**，
 *    位置由 {@link documentToScore} 按拍号顺序排进小节（顺序录入才是编辑器的自然操作，
 *    而小节 / offset 是排版结果，不是录入时该手算的东西）；
 *  - {@link documentToScore} 把有序事件流排成完整的 `Score`（同一套 `ScorePage` 渲染、
 *    同一套播放计划、同一套谱文件格式），所以「编辑 ↔ concert 谱 ↔ 导入导出」只有一份模型；
 *  - {@link documentToNotes} 仍然给出旧的 `ScoreNote[]` 视图：编辑器的选中 / 拖动 /
 *    高亮 / 播放条都还按「一个音一个 id」工作，视图只是兼容层，**不是真值**；
 *  - {@link documentFromNotes} 把旧存档 / 旧 `kind:'editor'` 文件转成文档（读时转换）。
 *
 * 本模块刻意不 import Vue / Nuxt：可被 `node --test` 直接 import；相互引用写显式 `.ts`。
 */
import { DURATION_BEATS, type NoteDuration, type RepeatMark } from '../score.ts';
import {
  frac,
  fracEquals,
  fracToNumber,
  type Accidental,
  type Articulation,
  type ClefLike,
  type DynamicLevel,
  type DynamicMark,
  type Fraction,
  type GraceGroup,
  type Measure,
  type NoteEvent,
  type Part,
  type Pitch,
  type Score,
  type TimeSignature,
  type TupletMark
} from '../scoreModel.ts';
import { clefSpecValue, toClefSpec } from '../render/clefMapping.ts';
import { buildPlaybackOrder } from '../repeatNavigation.ts';

/** 文档格式版本（写进存档 / 谱文件，读到别的版本按旧格式转换）。 */
export const EDITOR_DOCUMENT_VERSION = 2;

/** 排版用的每四分音符 tick 数（与桥接层一致，五种时值都能整除）。 */
export const EDITOR_TICKS_PER_QUARTER = 480;

/** 默认拍号（4/4）。 */
export const DEFAULT_TIME_SIGNATURE: TimeSignature = { num: 4, den: 4 };

/** 默认调号（0 个升降号 = C 大调 / A 小调）。 */
export const DEFAULT_KEY_SIGNATURE = 0;

/** 默认谱号：与钢琴大谱表惯例一致。 */
export const DEFAULT_CLEFS: { up: ClefLike; down: ClefLike } = { up: 'treble', down: 'bass' };

/** 编辑器侧的一件记谱事件（= `NoteEvent` 去掉排版位置）。 */
export type EditorEvent = Omit<NoteEvent, 'offset' | 'onset'>;

/** 力度记号：锚定到某个事件（渲染时换算成小节内 tick）。 */
export interface EditorDynamic {
  /** 稳定唯一 id。 */
  id: string;
  /** 锚定的事件 id。 */
  eventId: string;
  /** 记号文本（'p' / 'sf' / 'cresc.' …）。 */
  text: string;
  level?: DynamicLevel;
  accent?: 'sf' | 'fp';
  ramp?: 'cresc' | 'decresc' | 'calando';
}

/** 小节中途换谱号：锚定到某个事件（渲染时换算成小节 + 偏移）。 */
export interface EditorClefChange {
  /** 稳定唯一 id。 */
  id: string;
  /** 哪个谱表。 */
  part: 'up' | 'down';
  /** 锚定的事件 id。 */
  eventId: string;
  clef: ClefLike;
}

/** 编辑器记谱文档。 */
export interface EditorDocument {
  /** 格式版本。 */
  version: number;
  /** 有序记谱事件流（真值）。 */
  events: EditorEvent[];
  /** 反复记号：`index` = 第 index 个**发声事件**之前。 */
  marks: RepeatMark[];
  bpm: number;
  timeSignature: TimeSignature;
  keySignature: number;
  /** 每个谱表的起始谱号。 */
  clefs: { up: ClefLike; down: ClefLike };
  dynamics: EditorDynamic[];
  clefChanges: EditorClefChange[];
  /** 乐器档位（贝斯复用同一份文档，只换谱号 / 音色）。 */
  instrument?: 'piano' | 'bass';
}

/** 时值组合：基值 + 附点 + 连音。 */
export interface DurationSpec {
  base: NoteDuration;
  /** 附点个数：0（无）/ 1（附点）/ 2（双附点）。 */
  dots?: 0 | 1 | 2;
  /** 连音比例；null / 省略 = 不连音。`{num:2,den:3}` = 三连音。 */
  tuplet?: TupletMark | null;
}

/** 三连音。 */
export const TRIPLET: TupletMark = { num: 2, den: 3 };

/** 五连音。 */
export const QUINTUPLET: TupletMark = { num: 4, den: 5 };

/** 七连音。 */
export const SEPTUPLET: TupletMark = { num: 4, den: 7 };

/** UI 可选附点个数。 */
export const DOT_OPTIONS: Array<0 | 1 | 2> = [0, 1, 2];

/** 附点系数（分子 / 分母）：无附点 1/1、附点 3/2、双附点 7/4。 */
const DOT_FACTOR: ReadonlyArray<{ num: number; den: number }> = [
  { num: 1, den: 1 },
  { num: 3, den: 2 },
  { num: 7, den: 4 }
];

/** 时值组合 -> 精确分数（单位：四分音符）。 */
export function durationFraction(spec: DurationSpec): Fraction {
  const beats = DURATION_BEATS[spec.base] ?? 1;
  const dots = spec.dots ?? 0;
  const factor = DOT_FACTOR[dots] ?? DOT_FACTOR[0]!;
  const plain = frac(Math.round(beats * 4) * factor.num, 4 * factor.den);
  const tuplet = spec.tuplet;
  if (!tuplet || tuplet.num <= 0 || tuplet.den <= 0) return plain;
  // 三连音 = 3 个音占 2 个的时间：时值 × num/den（2/3）。
  return frac(plain.num * tuplet.num, plain.den * tuplet.den);
}

/**
 * 精确分数 -> 最接近的时值组合（供 UI 回显）。
 *
 * 先精确匹配（含三/五/七连音），匹配不到就取最近的基值——默认文档永远走精确分支。
 */
export function durationSpecOf(value: Fraction): DurationSpec {
  const bases = Object.keys(DURATION_BEATS) as NoteDuration[];
  const tuplets: Array<TupletMark | null> = [null, TRIPLET, QUINTUPLET, SEPTUPLET];
  for (const base of bases) {
    for (const dots of DOT_OPTIONS) {
      for (const tuplet of tuplets) {
        if (fracEquals(durationFraction({ base, dots, tuplet }), value)) {
          return tuplet ? { base, dots, tuplet } : { base, dots };
        }
      }
    }
  }
  const beats = fracToNumber(value);
  let best: NoteDuration = 'quarter';
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const base of bases) {
    const distance = Math.abs(DURATION_BEATS[base] - beats);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = base;
    }
  }
  return { base: best, dots: 0 };
}

/** 时值组合 -> 旧模型的五档时值名（兼容视图 / 试听音长用）。 */
export function baseDurationOf(value: Fraction): NoteDuration {
  return durationSpecOf(value).base;
}

let eventIdCounter = 0;

/** 生成一个稳定唯一的事件 id。 */
export function nextEditorEventId(prefix = 'e'): string {
  eventIdCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${eventIdCounter}`;
}

/** 新建一份空文档（一个小节、无事件）。 */
export function createEditorDocument(
  options: {
    bpm?: number;
    timeSignature?: TimeSignature;
    keySignature?: number;
    clefs?: { up?: ClefLike; down?: ClefLike };
    instrument?: 'piano' | 'bass';
  } = {}
): EditorDocument {
  return {
    version: EDITOR_DOCUMENT_VERSION,
    events: [],
    marks: [],
    bpm: options.bpm ?? 120,
    timeSignature: options.timeSignature ?? { ...DEFAULT_TIME_SIGNATURE },
    keySignature: options.keySignature ?? DEFAULT_KEY_SIGNATURE,
    clefs: { up: options.clefs?.up ?? DEFAULT_CLEFS.up, down: options.clefs?.down ?? DEFAULT_CLEFS.down },
    dynamics: [],
    clefChanges: [],
    ...(options.instrument ? { instrument: options.instrument } : {})
  };
}

/** 一个音高（显式临时记号可选；音高本身一律以 midi 为准）。 */
export function pitchOf(midi: number, accidental?: Accidental): Pitch {
  return accidental ? { midi, accidental } : { midi };
}

/** 新建一个音符事件（`midis` 长度 > 1 即和弦）。 */
export function createNoteEvent(input: {
  midis: number[];
  duration: DurationSpec;
  staff?: number;
  voice?: number;
  id?: string;
}): EditorEvent {
  const event: EditorEvent = {
    id: input.id ?? nextEditorEventId('n'),
    kind: 'note',
    duration: durationFraction(input.duration),
    pitches: input.midis.map(pitchOf),
    voice: input.voice ?? 0,
    staff: input.staff ?? 0
  };
  if (input.duration.tuplet && input.duration.tuplet.num > 0 && input.duration.tuplet.den > 0) {
    event.tuplet = { ...input.duration.tuplet };
  }
  return event;
}

/** 新建一个休止符事件。 */
export function createRestEvent(input: {
  duration: DurationSpec;
  staff?: number;
  voice?: number;
  id?: string;
}): EditorEvent {
  return {
    id: input.id ?? nextEditorEventId('r'),
    kind: 'rest',
    duration: durationFraction(input.duration),
    pitches: [],
    voice: input.voice ?? 0,
    staff: input.staff ?? 0
  };
}

/** 文档里的发声事件（反复记号 / 旧视图都按这个序列数）。 */
export function pitchedEvents(doc: EditorDocument): EditorEvent[] {
  return doc.events.filter(event => event.kind === 'note');
}

/** 事件在 `doc.events` 里的下标（找不到返回 -1）。 */
export function indexOfEvent(doc: EditorDocument, id: string): number {
  return doc.events.findIndex(event => event.id === id);
}

/** 按 id 找事件。 */
export function findEvent(doc: EditorDocument, id: string): EditorEvent | undefined {
  return doc.events.find(event => event.id === id);
}

/** 事件在「发声事件」序列里的下标（休止符不计；找不到返回 -1）。 */
export function pitchedIndexOf(doc: EditorDocument, id: string): number {
  let index = 0;
  for (const event of doc.events) {
    if (event.id === id) return event.kind === 'note' ? index : -1;
    if (event.kind === 'note') index += 1;
  }
  return -1;
}

/** 复制一份文档并替换事件数组（纯函数式更新的公共底座）。 */
function withEvents(doc: EditorDocument, events: EditorEvent[]): EditorDocument {
  return { ...doc, events };
}

/** 在指定位置插入事件（省略 index = 追加到末尾）。 */
export function insertEvent(doc: EditorDocument, event: EditorEvent, index?: number): EditorDocument {
  const events = doc.events.slice();
  const at = index === undefined ? events.length : Math.max(0, Math.min(events.length, index));
  events.splice(at, 0, event);
  // 反复记号是位置锚点：插入点之后的记号整体右移一格（只数发声事件）。
  const pitchedBefore = doc.events.slice(0, at).filter(item => item.kind === 'note').length;
  const marks =
    event.kind === 'note'
      ? doc.marks.map(mark => (mark.index >= pitchedBefore ? { ...mark, index: mark.index + 1 } : mark))
      : doc.marks;
  return { ...withEvents(doc, events), marks };
}

/** 删除事件；反复记号与力度 / 换谱号锚点一起清理。 */
export function removeEvent(doc: EditorDocument, id: string): EditorDocument {
  const index = indexOfEvent(doc, id);
  if (index < 0) return doc;
  const event = doc.events[index]!;
  const pitchedBefore = doc.events.slice(0, index).filter(item => item.kind === 'note').length;
  const marks =
    event.kind === 'note'
      ? doc.marks.map(mark => (mark.index > pitchedBefore ? { ...mark, index: mark.index - 1 } : mark))
      : doc.marks;
  return {
    ...withEvents(
      doc,
      doc.events.filter(item => item.id !== id)
    ),
    marks,
    dynamics: doc.dynamics.filter(item => item.eventId !== id),
    clefChanges: doc.clefChanges.filter(item => item.eventId !== id)
  };
}

/** 把事件移到指定下标（左右拖动换序）。 */
export function moveEvent(doc: EditorDocument, id: string, toIndex: number): EditorDocument {
  const from = indexOfEvent(doc, id);
  if (from < 0) return doc;
  const target = Math.max(0, Math.min(doc.events.length - 1, toIndex));
  if (from === target) return doc;
  const events = doc.events.slice();
  const [event] = events.splice(from, 1);
  if (!event) return doc;
  events.splice(target, 0, event);
  return withEvents(doc, events);
}

/** 用新的音高数组替换事件（空数组 = 变成休止符）。 */
export function setEventPitches(doc: EditorDocument, id: string, pitches: Pitch[]): EditorDocument {
  const sorted = pitches.slice().sort((a, b) => a.midi - b.midi);
  return withEvents(
    doc,
    doc.events.map(event =>
      event.id === id ? { ...event, kind: sorted.length ? 'note' : 'rest', pitches: sorted } : event
    )
  );
}

/** 在事件上叠加一个和弦音（同音高幂等）。 */
export function addChordTone(doc: EditorDocument, id: string, midi: number): EditorDocument {
  const event = findEvent(doc, id);
  if (!event || event.kind !== 'note') return doc;
  if (event.pitches.some(pitch => pitch.midi === midi)) return doc;
  return setEventPitches(doc, id, [...event.pitches, pitchOf(midi)]);
}

/** 从事件上删掉一个和弦音（删到空就变成休止符）。 */
export function removeChordTone(doc: EditorDocument, id: string, midi: number): EditorDocument {
  const event = findEvent(doc, id);
  if (!event) return doc;
  return setEventPitches(
    doc,
    id,
    event.pitches.filter(pitch => pitch.midi !== midi)
  );
}

/** 修改事件时值（基值 + 附点 + 连音）；连音标记同时写进 `tuplet` 供渲染画数字。 */
export function setEventDuration(doc: EditorDocument, id: string, spec: DurationSpec): EditorDocument {
  return withEvents(
    doc,
    doc.events.map(event => {
      if (event.id !== id) return event;
      const next: EditorEvent = { ...event, duration: durationFraction(spec) };
      if (spec.tuplet && spec.tuplet.num > 0 && spec.tuplet.den > 0) next.tuplet = { ...spec.tuplet };
      else delete next.tuplet;
      return next;
    })
  );
}

/** 给事件挂 / 摘演奏法（断奏、延长、重音……）。 */
export function toggleArticulation(doc: EditorDocument, id: string, articulation: Articulation): EditorDocument {
  return withEvents(
    doc,
    doc.events.map(event => {
      if (event.id !== id) return event;
      const current = event.articulations ?? [];
      const articulations = current.includes(articulation)
        ? current.filter(item => item !== articulation)
        : [...current, articulation];
      const next: EditorEvent = { ...event };
      if (articulations.length) next.articulations = articulations;
      else delete next.articulations;
      return next;
    })
  );
}

/** 给事件加倚音组（`midis` 为空 = 清除）。 */
export function setEventGrace(doc: EditorDocument, id: string, midis: number[]): EditorDocument {
  return withEvents(
    doc,
    doc.events.map(event => {
      if (event.id !== id) return event;
      const next: EditorEvent = { ...event };
      if (midis.length) {
        const grace: GraceGroup = {
          pitches: midis
            .slice()
            .sort((a, b) => a - b)
            .map(pitchOf)
        };
        next.grace = grace;
      } else {
        delete next.grace;
      }
      return next;
    })
  );
}

/**
 * 连接两个事件画一条 slur（起点 `slurStart`、终点 `slurEnd`）。
 *
 * 与 tie 的区别：tie 只连同音高、影响发声；slur 跨不同音高、只画弧。
 */
export function setSlur(doc: EditorDocument, fromId: string, toId: string): EditorDocument {
  const from = indexOfEvent(doc, fromId);
  const to = indexOfEvent(doc, toId);
  if (from < 0 || to < 0 || to <= from) return doc;
  return withEvents(
    doc,
    doc.events.map(event => {
      if (event.id === fromId) return { ...event, slurStart: true, slurEnd: false };
      if (event.id === toId) return { ...event, slurEnd: true };
      return event;
    })
  );
}

/** 删除所有 slur 标记。 */
export function clearSlurs(doc: EditorDocument): EditorDocument {
  return withEvents(
    doc,
    doc.events.map(event => {
      const next: EditorEvent = { ...event };
      delete next.slurStart;
      delete next.slurEnd;
      return next;
    })
  );
}

/** 给事件挂一个力度记号。 */
export function addDynamic(
  doc: EditorDocument,
  input: {
    eventId: string;
    text: string;
    level?: DynamicLevel;
    accent?: 'sf' | 'fp';
    ramp?: 'cresc' | 'decresc' | 'calando';
    id?: string;
  }
): EditorDocument {
  const dynamic: EditorDynamic = {
    id: input.id ?? nextEditorEventId('dyn'),
    eventId: input.eventId,
    text: input.text
  };
  if (input.level) dynamic.level = input.level;
  if (input.accent) dynamic.accent = input.accent;
  if (input.ramp) dynamic.ramp = input.ramp;
  return { ...doc, dynamics: [...doc.dynamics, dynamic] };
}

/** 删除一个力度记号（同 `eventId` 已有同文本时先替换）。 */
export function removeDynamic(doc: EditorDocument, id: string): EditorDocument {
  return { ...doc, dynamics: doc.dynamics.filter(item => item.id !== id) };
}

/** 在某事件处换谱号（锚定事件，渲染时换算成小节 + 偏移）。 */
export function addClefChange(
  doc: EditorDocument,
  input: { part: 'up' | 'down'; eventId: string; clef: ClefLike; id?: string }
): EditorDocument {
  const change: EditorClefChange = {
    id: input.id ?? nextEditorEventId('clef'),
    part: input.part,
    eventId: input.eventId,
    clef: input.clef
  };
  return { ...doc, clefChanges: [...doc.clefChanges, change] };
}

/** 删除换谱号。 */
export function removeClefChange(doc: EditorDocument, id: string): EditorDocument {
  return { ...doc, clefChanges: doc.clefChanges.filter(item => item.id !== id) };
}

/** 改拍号（全曲统一）。 */
export function setTimeSignature(doc: EditorDocument, time: TimeSignature): EditorDocument {
  return { ...doc, timeSignature: { num: time.num, den: time.den } };
}

/** 改调号（全曲统一，五度圈位置）。 */
export function setKeySignature(doc: EditorDocument, fifths: number): EditorDocument {
  return { ...doc, keySignature: Math.max(-7, Math.min(7, Math.round(fifths))) };
}

/** 改事件声部（0 主声部 / 1 第二声部）。 */
export function setEventVoice(doc: EditorDocument, id: string, voice: number): EditorDocument {
  return withEvents(
    doc,
    doc.events.map(event => (event.id === id ? { ...event, voice: Math.max(0, Math.round(voice)) } : event))
  );
}

/** 改事件谱表（0 上 / 1 下）。 */
export function setEventStaff(doc: EditorDocument, id: string, staff: number): EditorDocument {
  return withEvents(
    doc,
    doc.events.map(event => (event.id === id ? { ...event, staff: staff === 1 ? 1 : 0 } : event))
  );
}

/** 显式的临时记号和弦全部音高（音高以 midi 为准，记号只影响"怎么画"）。 */
export function setEventAccidental(doc: EditorDocument, id: string, accidental: Accidental | null): EditorDocument {
  return withEvents(
    doc,
    doc.events.map(event => {
      if (event.id !== id) return event;
      const pitches = event.pitches.map(pitch => {
        const next: Pitch = { ...pitch };
        if (accidental) next.accidental = accidental;
        else delete next.accidental;
        return next;
      });
      return { ...event, pitches };
    })
  );
}

/** 合法临时记号（存档读入时用）。 */
const ACCIDENTALS: Accidental[] = ['sharp', 'flat', 'natural', 'double-sharp', 'double-flat'];

/**
 * 设 / 清事件的手动符杠组。
 *
 * `group` 为 `null` / 空 = 清除，回到自动分组；同声部同谱表同组的音强制连杠。
 */
export function setEventBeamGroup(doc: EditorDocument, id: string, group: string | null): EditorDocument {
  const clean = group?.trim() ?? '';
  return withEvents(
    doc,
    doc.events.map(event => {
      if (event.id !== id) return event;
      const next: EditorEvent = { ...event };
      if (clean) next.beamGroup = clean;
      else delete next.beamGroup;
      return next;
    })
  );
}

/** 一个小节的 tick 长度。 */
export function measureTicks(doc: EditorDocument): number {
  return Math.max(1, Math.round((doc.timeSignature.num * 4 * EDITOR_TICKS_PER_QUARTER) / doc.timeSignature.den));
}

/** 一个事件在文档里的排版位置。 */
export interface EventPlacement {
  event: EditorEvent;
  /** 0-based 小节号。 */
  measureIndex: number;
  /** 小节内 tick 偏移。 */
  offset: number;
  /** 时值（tick）。 */
  length: number;
}

/**
 * 把有序事件流按拍号排进小节。
 *
 * 每个（谱表 + 声部）各有一条游标：它们互相独立，所以第二声部不会被主声部的时值推着走。
 * 放不下就换小节（不做跨小节切分；编辑器是录入工具，跨小节由用户自己拆）。
 */
export function placeDocumentEvents(doc: EditorDocument): {
  placements: EventPlacement[];
  measureCount: number;
} {
  const barTicks = measureTicks(doc);
  const cursors = new Map<string, { measureIndex: number; offset: number }>();
  const placements: EventPlacement[] = [];
  let measureCount = 1;
  for (const event of doc.events) {
    const length = Math.max(1, Math.round((event.duration.num * EDITOR_TICKS_PER_QUARTER) / event.duration.den));
    const key = `${event.staff}/${event.voice}`;
    const cursor = cursors.get(key) ?? { measureIndex: 0, offset: 0 };
    if (cursor.offset > 0 && cursor.offset + length > barTicks) {
      cursor.measureIndex += 1;
      cursor.offset = 0;
    }
    placements.push({ event, measureIndex: cursor.measureIndex, offset: cursor.offset, length });
    measureCount = Math.max(measureCount, cursor.measureIndex + 1);
    cursor.offset += length;
    cursors.set(key, cursor);
  }
  return { placements, measureCount };
}

/** 补空位用的休止符时值阶梯（从长到短，单位 tick）。 */
const REST_LADDER_TICKS = [1920, 960, 480, 240, 120];

/** 把一段空隙拆成合法休止符（贪心取最长）。 */
function restLengthsForGap(length: number): number[] {
  const out: number[] = [];
  let remaining = Math.max(0, Math.round(length));
  for (const value of REST_LADDER_TICKS) {
    while (remaining >= value) {
      out.push(value);
      remaining -= value;
    }
  }
  return out;
}

/** 把 tick 换成以四分音符为单位的分数。 */
function tickFraction(ticks: number): Fraction {
  return frac(ticks, EDITOR_TICKS_PER_QUARTER);
}

/** 某个事件的时间位置（找不到返回 null）。 */
function placementOf(placements: EventPlacement[], id: string): EventPlacement | null {
  return placements.find(item => item.event.id === id) ?? null;
}

/** 把文档排成一份完整 `Score`（两个谱表：up / down）。 */
export function documentToScore(
  doc: EditorDocument,
  options: { clefs?: { up?: ClefLike; down?: ClefLike } } = {}
): Score {
  const clefs = { up: options.clefs?.up ?? doc.clefs.up, down: options.clefs?.down ?? doc.clefs.down };
  const { placements, measureCount } = placeDocumentEvents(doc);
  const barTicks = measureTicks(doc);
  const dynamics: DynamicMark[] = [];

  /** 生成一个声部的全部小节。 */
  const buildPart = (id: 'up' | 'down', staff: number): Part => {
    const measures: Measure[] = [];
    let runningClef = clefs[id];
    for (let measureIndex = 0; measureIndex < measureCount; measureIndex += 1) {
      // 本小节的换谱号（offset 0 改小节起点谱号，之后的写进 clefChanges）
      const inside: Array<{ offset: number; clef: ClefLike }> = [];
      for (const change of doc.clefChanges) {
        if (change.part !== id) continue;
        const placement = placementOf(placements, change.eventId);
        if (!placement || placement.measureIndex !== measureIndex) continue;
        if (placement.offset === 0) runningClef = change.clef;
        else inside.push({ offset: placement.offset, clef: change.clef });
      }
      inside.sort((a, b) => a.offset - b.offset);

      const mine = placements
        .filter(item => item.event.staff === staff && item.measureIndex === measureIndex)
        .sort((a, b) => a.offset - b.offset || a.event.voice - b.event.voice);

      const voices = new Map<number, EditorEvent[]>();
      for (const item of mine) {
        const list = voices.get(item.event.voice) ?? [];
        list.push(item.event);
        voices.set(item.event.voice, list);
      }

      const eventsByVoice: NoteEvent[][] = [];
      for (const [voice, voiceEvents] of [...voices.entries()].sort((a, b) => a[0] - b[0])) {
        const events: NoteEvent[] = [];
        let cursor = 0;
        for (const event of voiceEvents) {
          const placement = placementOf(placements, event.id)!;
          if (placement.offset > cursor) {
            for (const gap of restLengthsForGap(placement.offset - cursor)) {
              events.push({
                id: `rest-${id}-m${measureIndex}-v${voice}-o${cursor}`,
                kind: 'rest',
                offset: cursor,
                onset: measureIndex * barTicks + cursor,
                duration: tickFraction(gap),
                pitches: [],
                voice,
                staff
              });
              cursor += gap;
            }
          }
          const note: NoteEvent = {
            ...event,
            offset: placement.offset,
            onset: measureIndex * barTicks + placement.offset
          };
          events.push(note);
          cursor = placement.offset + placement.length;
        }
        if (cursor < barTicks) {
          for (const gap of restLengthsForGap(barTicks - cursor)) {
            events.push({
              id: `rest-${id}-m${measureIndex}-v${voice}-o${cursor}`,
              kind: 'rest',
              offset: cursor,
              onset: measureIndex * barTicks + cursor,
              duration: tickFraction(gap),
              pitches: [],
              voice,
              staff
            });
            cursor += gap;
          }
        }
        eventsByVoice.push(events);
      }
      if (!eventsByVoice.length) {
        eventsByVoice.push([
          {
            id: `rest-${id}-m${measureIndex}-v0-o0`,
            kind: 'rest',
            offset: 0,
            onset: measureIndex * barTicks,
            duration: tickFraction(barTicks),
            pitches: [],
            voice: 0,
            staff
          }
        ]);
      }

      const measure: Measure = {
        index: measureIndex,
        events: eventsByVoice,
        keySignature: doc.keySignature,
        timeSignature: { ...doc.timeSignature },
        clef: clefSpecValue(toClefSpec(clefValueOf(runningClef))),
        lengthTicks: barTicks
      };
      if (inside.length) {
        measure.clefChanges = inside.map(item => ({ offset: item.offset, clef: clefValueOf(item.clef) }));
      }
      measures.push(measure);
    }
    return { id, clef: clefs[id], measures };
  };

  // 力度记号：按锚定事件换算成「小节 + 偏移」，挂到对应谱表的 Measure.dynamics。
  for (const entry of doc.dynamics) {
    const placement = placementOf(placements, entry.eventId);
    if (!placement) continue;
    const mark: DynamicMark = {
      id: entry.id,
      offset: placement.offset,
      text: entry.text
    };
    if (entry.level) mark.level = entry.level;
    if (entry.accent) mark.accent = entry.accent;
    if (entry.ramp) mark.ramp = entry.ramp;
    dynamics.push(mark);
  }

  const parts = [buildPart('up', 0), buildPart('down', 1)];
  if (dynamics.length) {
    for (const part of parts) {
      for (const measure of part.measures) {
        const mine = dynamics.filter(mark =>
          part.measures[measure.index]!.events.some(list => list.some(event => event.offset === mark.offset))
        );
        if (mine.length) measure.dynamics = mine.map(mark => ({ ...mark }));
      }
    }
  }

  return {
    title: '',
    parts,
    tempoMap: [{ tick: 0, usPerQuarter: Math.max(1, Math.round(60_000_000 / Math.max(1, doc.bpm))) }],
    ticksPerQuarter: EDITOR_TICKS_PER_QUARTER,
    totalTicks: measureCount * barTicks,
    pickupTicks: 0,
    source: 'editor'
  };
}

/** 谱号 -> 兼容写法（裸字符串优先，保证与旧数据逐字节一致）。 */
function clefValueOf(clef: ClefLike): ClefLike {
  const spec = toClefSpec(clef);
  return spec.octaveShift ? spec : spec.kind;
}

/**
 * 文档 -> 旧 `ScoreNote[]` 视图（兼容层）。
 *
 * 只输出发声事件（休止符没有 id 视图）；时值折成最近的五档基值——旧视图只用来做选中 /
 * 拖动 / 高亮 / 试听音长，精确时值在文档里。
 */
export function documentToNotes(
  doc: EditorDocument
): Array<{ id: string; midi: number; duration: NoteDuration; tieToNext?: boolean }> {
  return doc.events
    .filter(event => event.kind === 'note' && event.pitches.length > 0)
    .map(event => {
      const first = event.pitches[0]!;
      const note: { id: string; midi: number; duration: NoteDuration; tieToNext?: boolean } = {
        id: event.id,
        midi: first.midi,
        duration: baseDurationOf(event.duration)
      };
      if (first.tieToNext) note.tieToNext = true;
      return note;
    });
}

/**
 * 旧 `ScoreNote[]` -> 文档（旧存档 / 旧 `kind:'editor'` 文件的读时转换）。
 *
 * 谱表按 C4（MIDI 60）分界，与桥接层的兜底口径一致；时值取五档基值。
 */
export function documentFromNotes(
  notes: ReadonlyArray<{ id: string; midi: number; duration: NoteDuration; tieToNext?: boolean }>,
  options: {
    marks?: RepeatMark[];
    bpm?: number;
    instrument?: 'piano' | 'bass';
  } = {}
): EditorDocument {
  const doc = createEditorDocument({
    bpm: options.bpm ?? 120,
    ...(options.instrument ? { instrument: options.instrument } : {})
  });
  const events: EditorEvent[] = notes.map(note => {
    const pitch: Pitch = { midi: note.midi };
    if (note.tieToNext) pitch.tieToNext = true;
    return {
      id: note.id,
      kind: 'note',
      duration: durationFraction({ base: note.duration }),
      pitches: [pitch],
      voice: 0,
      staff: note.midi >= 60 ? 0 : 1
    };
  });
  return {
    ...doc,
    events,
    marks: (options.marks ?? []).map(mark => ({ ...mark }))
  };
}

/** 值是否是普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 读一个整数并夹到区间；不是有限数时返回 null。 */
function readInt(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** 规范化一个分数。 */
function readFraction(value: unknown): Fraction | null {
  if (!isRecord(value)) return null;
  const num = readInt(value.num, -100000, 100000);
  const den = readInt(value.den, 1, 100000);
  if (num === null || den === null) return null;
  return frac(num, den);
}

/** 规范化一个事件（形状不对返回 null）。 */
function readEvent(value: unknown): EditorEvent | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || !value.id) return null;
  const kind = value.kind === 'rest' ? 'rest' : value.kind === 'note' ? 'note' : null;
  const duration = readFraction(value.duration);
  if (!kind || !duration) return null;
  const voice = readInt(value.voice, 0, 15);
  const staff = readInt(value.staff, 0, 1);
  if (voice === null || staff === null) return null;
  const pitches: Pitch[] = [];
  if (Array.isArray(value.pitches)) {
    for (const raw of value.pitches) {
      if (!isRecord(raw)) continue;
      const midi = readInt(raw.midi, 0, 127);
      if (midi === null) continue;
      const pitch: Pitch = { midi };
      if (raw.tieToNext === true) pitch.tieToNext = true;
      if (typeof raw.accidental === 'string' && ACCIDENTALS.includes(raw.accidental as Accidental)) {
        pitch.accidental = raw.accidental as Accidental;
      }
      pitches.push(pitch);
    }
  }
  const event: EditorEvent = { id: value.id, kind, duration, pitches, voice, staff };
  if (Array.isArray(value.articulations)) {
    const allowed: Articulation[] = ['staccato', 'accent', 'tenuto', 'fermata', 'trill'];
    const articulations = value.articulations.filter(
      (item): item is Articulation => typeof item === 'string' && (allowed as string[]).includes(item)
    );
    if (articulations.length) event.articulations = articulations;
  }
  if (isRecord(value.grace) && Array.isArray(value.grace.pitches)) {
    const gracePitches = value.grace.pitches
      .map(raw => (isRecord(raw) ? readInt(raw.midi, 0, 127) : null))
      .filter((midi): midi is number => midi !== null)
      .map(pitchOf);
    if (gracePitches.length) event.grace = { pitches: gracePitches };
  }
  if (isRecord(value.tuplet)) {
    const num = readInt(value.tuplet.num, 1, 99);
    const den = readInt(value.tuplet.den, 1, 99);
    if (num !== null && den !== null) event.tuplet = { num, den };
  }
  if (value.slurStart === true) event.slurStart = true;
  if (value.slurEnd === true) event.slurEnd = true;
  if (typeof value.beamGroup === 'string' && value.beamGroup.trim()) {
    event.beamGroup = value.beamGroup.trim().slice(0, 64);
  }
  return event;
}

/**
 * 规范化一份文档（存档 / 谱文件入口）。
 *
 * 脏数据一律返回 null（由调用方退回旧模型 / 空文档），绝不抛异常——用户拖进来的
 * JSON 可能是任何东西。
 */
export function parseEditorDocument(raw: unknown): EditorDocument | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.events)) return null;
  const events: EditorEvent[] = [];
  for (const item of raw.events) {
    const event = readEvent(item);
    if (!event) return null;
    events.push(event);
  }
  const bpm = readInt(raw.bpm, 40, 300) ?? 120;
  const time = isRecord(raw.timeSignature) ? raw.timeSignature : {};
  const num = readInt(time.num, 1, 32) ?? DEFAULT_TIME_SIGNATURE.num;
  const den = readInt(time.den, 1, 32) ?? DEFAULT_TIME_SIGNATURE.den;
  const keySignature = readInt(raw.keySignature, -7, 7) ?? DEFAULT_KEY_SIGNATURE;
  const clefs = isRecord(raw.clefs) ? raw.clefs : {};
  const up = typeof clefs.up === 'string' ? clefs.up : DEFAULT_CLEFS.up;
  const down = typeof clefs.down === 'string' ? clefs.down : DEFAULT_CLEFS.down;
  const pitchedCount = events.filter(event => event.kind === 'note').length;
  const marks: RepeatMark[] = Array.isArray(raw.marks)
    ? raw.marks
        .filter(
          (mark): mark is RepeatMark =>
            isRecord(mark) &&
            typeof mark.id === 'string' &&
            typeof mark.type === 'string' &&
            typeof mark.index === 'number'
        )
        .map(mark => ({ ...mark, index: Math.max(0, Math.min(pitchedCount, Math.round(mark.index))) }))
    : [];
  const dynamics: EditorDynamic[] = Array.isArray(raw.dynamics)
    ? raw.dynamics
        .filter(
          (item): item is EditorDynamic =>
            isRecord(item) &&
            typeof item.id === 'string' &&
            typeof item.eventId === 'string' &&
            typeof item.text === 'string'
        )
        .map(item => ({ ...item }))
    : [];
  const clefChanges: EditorClefChange[] = Array.isArray(raw.clefChanges)
    ? raw.clefChanges
        .filter(
          (item): item is EditorClefChange =>
            isRecord(item) &&
            typeof item.id === 'string' &&
            typeof item.eventId === 'string' &&
            (item.part === 'up' || item.part === 'down')
        )
        .map(item => ({ ...item }))
    : [];
  const doc: EditorDocument = {
    version: EDITOR_DOCUMENT_VERSION,
    events,
    marks,
    bpm,
    timeSignature: { num, den },
    keySignature,
    clefs: { up, down },
    dynamics,
    clefChanges
  };
  if (raw.instrument === 'bass') doc.instrument = 'bass';
  return doc;
}

/** 文档是否是「旧模型能完全表达」的简单谱（单音、无附点 / 连音 / 装饰 / 力度 / 换谱号）。 */
export function isSimpleDocument(doc: EditorDocument): boolean {
  if (doc.dynamics.length || doc.clefChanges.length) return false;
  if (doc.timeSignature.num !== 4 || doc.timeSignature.den !== 4) return false;
  if (doc.keySignature !== 0) return false;
  return doc.events.every(
    event =>
      event.kind === 'note' &&
      event.pitches.length === 1 &&
      event.voice === 0 &&
      !event.articulations?.length &&
      !event.grace &&
      !event.tuplet &&
      !event.beamGroup &&
      !event.slurStart &&
      !event.slurEnd &&
      event.pitches.every(pitch => !pitch.accidental) &&
      fracEquals(event.duration, durationFraction({ base: baseDurationOf(event.duration) }))
  );
}

/** 预览播放事件（秒；结构与 `audio/previewTimeline.PreviewEvent` 一致）。 */
export interface EditorPreviewEvent {
  time: number;
  midi: number;
  durationSec: number;
  noteId: string;
}

/**
 * 文档 -> 预览播放时间轴（钢琴视图的实际发声口径）。
 *
 * 与旧 `buildPreviewTimeline` 的区别：时值取**精确分数**（附点 / 三连音不再被四舍五入），
 * 和弦一次发多个音，断奏缩短、延长（fermata）加长，倚音提前一点抢占主音时间，
 * 延音线仍然只击弦一次。
 */
export function documentToPreviewTimeline(doc: EditorDocument): {
  events: EditorPreviewEvent[];
  totalSec: number;
} {
  const pitched = pitchedEvents(doc);
  const order = buildPlaybackOrder(pitched.length, doc.marks);
  const beatSec = 60 / Math.max(1, doc.bpm);
  const events: EditorPreviewEvent[] = [];
  let time = 0;
  /** 仍未闭合的延音线：下一次同音高击弦要并入上一次事件。 */
  let openTie: { midi: number; eventIndex: number } | null = null;

  for (const index of order) {
    const event = pitched[index];
    if (!event || event.pitches.length === 0) continue;
    const beatLength = fracToNumber(event.duration) * beatSec;
    const articulations = event.articulations ?? [];
    const factor = articulations.includes('staccato') ? 0.5 : articulations.includes('fermata') ? 1.5 : 1;
    const sounding = Math.max(0.01, beatLength * factor);
    const root = event.pitches[0]!;

    if (openTie && openTie.midi === root.midi) {
      // 延音线：把这一段的时值加到上一次击弦上，不再发新音。
      const previous = events[openTie.eventIndex];
      if (previous) previous.durationSec += sounding;
      openTie = root.tieToNext ? { midi: root.midi, eventIndex: openTie.eventIndex } : null;
      time += beatLength;
      continue;
    }

    // 倚音：不占主时值，在主音前一小段时间里依次发声。
    // 乐曲开头没有「前一小段时间」，这时把主音顺延一个很小的量，保证倚音先响。
    const gracePitches = event.grace?.pitches ?? [];
    let mainTime = time;
    if (gracePitches.length) {
      const span = Math.min(beatLength * 0.25, gracePitches.length * 0.05);
      const each = Math.max(0.02, span / gracePitches.length);
      const start = Math.max(0, time - span);
      gracePitches.forEach((pitch, i) => {
        events.push({
          time: start + each * i,
          midi: pitch.midi,
          durationSec: each,
          noteId: event.id
        });
      });
      mainTime = Math.max(time, start + span);
    }

    const eventIndex = events.length;
    for (const pitch of event.pitches) {
      events.push({ time: mainTime, midi: pitch.midi, durationSec: sounding, noteId: event.id });
    }
    openTie = root.tieToNext ? { midi: root.midi, eventIndex } : null;
    time += beatLength;
  }

  return { events, totalSec: time };
}
