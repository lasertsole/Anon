/**
 * 零依赖标准 MIDI 文件（SMF）导入器：.mid -> Score（双谱表 / 小节 / 和弦 / 休止）。
 *
 * 只支持本阶段需要的那部分 SMF：format 0/1、PPQ 时基、note on/off、tempo /
 * time signature / key signature / track name 元事件。不支持的（SMPTE 时基、
 * format 2、sysex 内容）会被忽略而不是报错——导入器宁可少信息，也不整份失败。
 *
 * 产出模型见 scoreModel.ts。谱号按声部分配：右手 treble / 左手 bass。
 * MIDI 本身不携带谱号，中途换谱号由导入后的显示层决定。
 *
 * 纯 TS、无 Vue 依赖，可被 Node 直接 import 做测试。
 */
import {
  frac,
  type Clef,
  type Measure,
  type NoteEvent,
  type Part,
  type Pitch,
  type Score,
  type TempoEvent,
  type TimeSignature
} from '../scoreModel.ts';
import { accidentalOf, keySignatureAlter, spellPitch } from '../pitchSpelling.ts';

/**
 * 演奏型 MIDI 的量化 / 清理选项（AI 扒谱、录音转 MIDI 这类源）。
 *
 * 这类文件的时间戳是「演奏时刻」而不是「记谱时值」：起音比网格早/晚十几 tick、
 * 音符长度是 309 / 623 tick 这种一手演奏值、连奏还会让音尾压住下一个音的起点。
 * 不量化直接记谱，就会得到「一堆分数休止 + 每小节拆成两三个声部」的乱谱。
 * 因此这一步是**可选**的：LilyPond 等按拍生成的 MIDI 保持原样（默认关闭）。
 */
export interface MidiQuantizeOptions {
  /** 量化网格（tick）。省略时取 1/16 音符。 */
  gridTicks?: number;
  /**
   * 单声部清理：把连奏造成的音尾重叠剪到下一个音的起点，并丢掉量化后落在一起的重复音。
   * 对单旋律源（人声、独奏）开着才会得到一条正常旋律线；多声部/和弦源不要开。
   */
  monophonic?: boolean;
}

/** 导入选项。 */
export interface MidiImportOptions {
  /** 弱起小节长度（tick）。省略时自动推断。 */
  pickupTicks?: number;
  /** 演奏型 MIDI 的量化 / 清理（默认不做，见 {@link MidiQuantizeOptions}）。 */
  quantize?: MidiQuantizeOptions;
  /** 覆盖拍号（默认取 MIDI 里的第一个拍号；读不到时按 4/4）。 */
  timeSignature?: TimeSignature;
  /** 覆盖调号（五度圈位置）。 */
  keySignature?: number;
  title?: string;
  composer?: string;
  /** 每个声部最多分几个声部层（期望上限；真正放不下时会新开声部并计入 `voiceOverflows`）。 */
  maxVoices?: number;
}

/** 导入统计（供测试与报告断言，不参与演奏）。 */
export interface MidiImportStats {
  format: number;
  trackCount: number;
  ticksPerQuarter: number;
  /** MIDI 里的 note-on 总数（= 击键次数，已经被延音线合并过）。 */
  noteOns: number;
  /** 按小节线切开后的事件总数（含因延音线而多出的段）。 */
  segments: number;
  /** 声部放不下时超出 `maxVoices` 新开声部的次数（0 = 没有溢出）。 */
  voiceOverflows: number;
  /** 因跨小节而被切开的延音线段数。 */
  tiedSegments: number;
  /** 同一 onset 上最多同时几个音。 */
  maxChord: number;
  minMidi: number;
  maxMidi: number;
  tempoEvents: number;
  bpm: number;
  measureCount: number;
  pickupTicks: number;
  totalTicks: number;
  durationSec: number;
  /** MIDI velocity 的分布信息（本曲全 127，仅作记录，不当力度真值）。 */
  velocity: { min: number; max: number; distinct: number };
  timeSignature: TimeSignature;
  keySignature: number;
  channels: number[];
  /** 末小节超出拍号长度的部分（LilyPond 尾部处理留下的尾巴）。 */
  tailTicks: number;
}

/** 导入结果。 */
export interface MidiImportResult {
  score: Score;
  stats: MidiImportStats;
}

/** 解析过程中的原始音符（未切小节）。 */
interface RawNote {
  start: number;
  end: number;
  midi: number;
  velocity: number;
  channel: number;
  track: number;
}

/** 一条 meta 事件。 */
interface MetaEvent {
  tick: number;
  type: number;
  bytes: number[];
}

/** 读取 MIDI 变长整数。 */
function readVarInt(data: Uint8Array, pos: number): { value: number; next: number } {
  let value = 0;
  let cursor = pos;
  for (let i = 0; i < 4; i += 1) {
    const byte = data[cursor];
    if (byte === undefined) return { value, next: cursor };
    cursor += 1;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return { value, next: cursor };
}

/** 读取大端 16 位整数。 */
function read16(data: Uint8Array, pos: number): number {
  return ((data[pos] ?? 0) << 8) | (data[pos + 1] ?? 0);
}

/** 读取大端 32 位整数。 */
function read32(data: Uint8Array, pos: number): number {
  return (
    (((data[pos] ?? 0) << 24) | ((data[pos + 1] ?? 0) << 16) | ((data[pos + 2] ?? 0) << 8) | (data[pos + 3] ?? 0)) >>> 0
  );
}

/** 读取 ASCII 串。 */
function readText(data: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(data[start + i] ?? 0);
  return out;
}

/** 解析结果容器。 */
interface ParsedMidi {
  format: number;
  trackCount: number;
  division: number;
  notes: RawNote[];
  metas: MetaEvent[];
  trackNames: string[];
}

/** 把一个 track chunk 解析成 note / meta 事件。 */
function parseTrack(data: Uint8Array, start: number, end: number, trackIndex: number, out: ParsedMidi): void {
  let pos = start;
  let tick = 0;
  let runningStatus = 0;
  /** 每个 (channel,midi) 上还没收尾的 note-on 队列。 */
  const pending = new Map<string, Array<{ tick: number; velocity: number }>>();

  while (pos < end) {
    const delta = readVarInt(data, pos);
    tick += delta.value;
    pos = delta.next;
    if (pos >= end) break;

    let status = data[pos]!;
    if (status & 0x80) {
      pos += 1;
      if (status < 0xf0) runningStatus = status;
    } else {
      status = runningStatus;
      if (!status) break;
    }

    const type = status & 0xf0;
    const channel = status & 0x0f;

    if (status === 0xff) {
      const metaType = data[pos] ?? 0;
      const lengthInfo = readVarInt(data, pos + 1);
      const body = lengthInfo.next;
      const bytes: number[] = [];
      for (let i = 0; i < lengthInfo.value; i += 1) bytes.push(data[body + i] ?? 0);
      out.metas.push({ tick, type: metaType, bytes });
      if (metaType === 0x03) out.trackNames[trackIndex] = readText(data, body, lengthInfo.value);
      pos = body + lengthInfo.value;
      continue;
    }

    if (status === 0xf0 || status === 0xf7) {
      const lengthInfo = readVarInt(data, pos);
      pos = lengthInfo.next + lengthInfo.value;
      continue;
    }

    if (type === 0x80 || type === 0x90) {
      const midi = data[pos] ?? 0;
      const velocity = data[pos + 1] ?? 0;
      pos += 2;
      const key = `${channel}:${midi}`;
      if (type === 0x90 && velocity > 0) {
        const queue = pending.get(key) ?? [];
        queue.push({ tick, velocity });
        pending.set(key, queue);
      } else {
        const onset = pending.get(key)?.shift();
        if (onset) {
          out.notes.push({
            start: onset.tick,
            end: Math.max(onset.tick + 1, tick),
            midi,
            velocity: onset.velocity,
            channel,
            track: trackIndex
          });
        }
      }
      continue;
    }

    if (type === 0xc0 || type === 0xd0) {
      pos += 1;
      continue;
    }
    // 0xA0 / 0xB0 / 0xE0：各 2 字节数据
    pos += 2;
  }

  // 悬挂音符（没收到 note-off）：按 track 末尾收尾
  for (const [key, queue] of pending) {
    const [channelText, midiText] = key.split(':');
    for (const onset of queue) {
      out.notes.push({
        start: onset.tick,
        end: Math.max(onset.tick + 1, tick),
        midi: Number(midiText),
        velocity: onset.velocity,
        channel: Number(channelText),
        track: trackIndex
      });
    }
  }
}

/** 解析整个 SMF 文件。 */
function parseMidi(data: Uint8Array): ParsedMidi {
  const out: ParsedMidi = {
    format: 1,
    trackCount: 0,
    division: 480,
    notes: [],
    metas: [],
    trackNames: []
  };
  let pos = 0;
  let trackIndex = 0;
  while (pos + 8 <= data.length) {
    const id = readText(data, pos, 4);
    const length = read32(data, pos + 4);
    const body = pos + 8;
    if (id === 'MThd') {
      out.format = read16(data, body);
      out.trackCount = read16(data, body + 2);
      const division = read16(data, body + 4);
      // 最高位为 1 表示 SMPTE 时基（不支持），退化为 480 PPQ
      out.division = division & 0x8000 ? 480 : division || 480;
    } else if (id === 'MTrk') {
      out.trackNames[trackIndex] = '';
      parseTrack(data, body, Math.min(data.length, body + length), trackIndex, out);
      trackIndex += 1;
    }
    pos = body + length;
  }
  return out;
}

/** 取第一个 time signature 元事件。 */
function firstTimeSignature(metas: MetaEvent[]): TimeSignature {
  const meta = metas.find(item => item.type === 0x58);
  if (!meta || meta.bytes.length < 2) return { num: 4, den: 4 };
  const den = 2 ** meta.bytes[1]!;
  return { num: meta.bytes[0]!, den: den > 0 ? den : 4 };
}

/** 取第一个 key signature 元事件（带符号的五度圈位置）。 */
function firstKeySignature(metas: MetaEvent[]): number {
  const meta = metas.find(item => item.type === 0x59);
  if (!meta || meta.bytes.length < 1) return 0;
  const raw = meta.bytes[0]!;
  return raw > 127 ? raw - 256 : raw;
}

/** 收集 tempo map（按 tick 排序、去重、保证 tick 0 有一项）。 */
function collectTempoMap(metas: MetaEvent[]): TempoEvent[] {
  const events: TempoEvent[] = [];
  for (const meta of metas) {
    if (meta.type !== 0x51 || meta.bytes.length < 3) continue;
    const usPerQuarter = ((meta.bytes[0]! << 16) | (meta.bytes[1]! << 8) | meta.bytes[2]!) >>> 0;
    if (usPerQuarter <= 0) continue;
    if (events.some(event => event.tick === meta.tick)) continue;
    events.push({ tick: meta.tick, usPerQuarter });
  }
  events.sort((a, b) => a.tick - b.tick);
  if (events.length === 0) events.push({ tick: 0, usPerQuarter: 500000 });
  if (events[0]!.tick !== 0) events.unshift({ tick: 0, usPerQuarter: events[0]!.usPerQuarter });
  return events;
}

/** 拍号一小节的 tick 数。 */
function barTicks(time: TimeSignature, ticksPerQuarter: number): number {
  return Math.round((time.num * 4 * ticksPerQuarter) / time.den);
}

/**
 * 弱起推断的打分权重（见 `detectPickupTicks`）。
 * 音符正好落在候选弱起的强拍网格上得分最高，其次是两拍（二分音符）网格，
 * 再次是单拍（四分音符）网格。
 */
/** 音符正好落在候选弱起网格的强拍（relative === 0）。 */
const PICKUP_WEIGHT_ON_GRID = 4;
/** 音符落在两拍（二分音符）网格上（relative 是 2 拍的整数倍）。 */
const PICKUP_WEIGHT_HALF_NOTE = 2;
/** 音符落在单拍（四分音符）网格上。 */
const PICKUP_WEIGHT_BEAT = 1;

/**
 * 推断弱起小节长度。
 *
 * 以十六分音符为步长枚举候选弱起长度，按「有多少音符正好落在候选网格的强拍上」
 * 打分（强拍额外加权），取分数最高者；平分时取较小的候选。真实谱面的强拍通常
 * 是和弦或长音的落点，命中数会明显高于错位的候选。
 */
export function detectPickupTicks(notes: RawNote[], bar: number, ticksPerQuarter: number): number {
  if (notes.length === 0) return 0;
  const step = Math.max(1, Math.round(ticksPerQuarter / 4));
  const beat = ticksPerQuarter;
  let best = 0;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (let candidate = 0; candidate < bar; candidate += step) {
    let score = 0;
    for (const note of notes) {
      if (note.start < candidate) continue;
      const relative = (note.start - candidate) % bar;
      if (relative === 0) score += PICKUP_WEIGHT_ON_GRID;
      else if (relative % (beat * 2) === 0) score += PICKUP_WEIGHT_HALF_NOTE;
      else if (relative % beat === 0) score += PICKUP_WEIGHT_BEAT;
    }
    // 越短的弱起越常见；用微小偏置打破平分
    const adjusted = score - candidate / bar;
    if (adjusted > bestScore) {
      bestScore = adjusted;
      best = candidate;
    }
  }
  return best;
}

/** 判断某轨属于哪只手（按 track name 优先，退回通道号）。 */
function partIdOfTrack(trackIndex: number, name: string | undefined, channels: number[]): 'up' | 'down' {
  const lower = (name ?? '').toLowerCase();
  if (lower.includes('down') || lower.includes('lower') || lower.includes('bass')) return 'down';
  if (lower.includes('up') || lower.includes('upper') || lower.includes('treble')) return 'up';
  const channel = channels[0] ?? trackIndex;
  return channel === 0 ? 'up' : 'down';
}

/** 按声部分组音符：两轨分别对应两只手。 */
function groupNotesByPart(parsed: ParsedMidi): Map<'up' | 'down', RawNote[]> {
  const groups = new Map<'up' | 'down', RawNote[]>();
  const byTrack = new Map<number, RawNote[]>();
  for (const note of parsed.notes) {
    const list = byTrack.get(note.track) ?? [];
    list.push(note);
    byTrack.set(note.track, list);
  }
  for (const trackIndex of [...byTrack.keys()].sort((a, b) => a - b)) {
    const notes = byTrack.get(trackIndex)!;
    const channels = [...new Set(notes.map(note => note.channel))].sort((a, b) => a - b);
    const id = partIdOfTrack(trackIndex, parsed.trackNames[trackIndex], channels);
    const list = groups.get(id) ?? [];
    list.push(...notes);
    groups.set(id, list);
  }
  return groups;
}

/**
 * 休止符切分用的标准时值（单位：四分音符），从长到短。
 *
 * 刻意与 `scoreModel.BASE_VALUES` 分开：后者是乐谱模型的时值域（分数/不同单位），
 * 这里是导入器内部的「四分音符倍数」贪心切分表，两者单位与用途不同，不要合并。
 */
const REST_CHUNK_QUARTER_VALUES = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.375, 0.25, 0.125];

/** 把一段空隙切成若干标准时值的休止符（不跨越拍点）。 */
function restChunks(start: number, end: number, ticksPerQuarter: number): Array<{ offset: number; ticks: number }> {
  const chunks: Array<{ offset: number; ticks: number }> = [];
  const beat = ticksPerQuarter;
  const values = REST_CHUNK_QUARTER_VALUES.map(quarters => quarters * ticksPerQuarter);
  let cursor = start;
  let guard = 0;
  while (cursor < end && guard < 256) {
    guard += 1;
    const remaining = end - cursor;
    let size = 0;
    for (const value of values) {
      if (value <= remaining + 0.001) {
        size = Math.round(value);
        break;
      }
    }
    if (size === 0) size = remaining;
    const offsetInBeat = cursor % beat;
    const toBeat = offsetInBeat === 0 ? 0 : beat - offsetInBeat;
    // 剩余超过一个音、且当前音符会跨过拍点：先补到拍点，再继续切
    if (toBeat > 0 && size > toBeat && remaining > size) size = toBeat;
    const take = Math.min(size, remaining);
    chunks.push({ offset: cursor, ticks: take });
    cursor += take;
  }
  if (cursor < end) chunks.push({ offset: cursor, ticks: end - cursor });
  return chunks;
}

/** 逐小节维护的临时记号状态（同小节内同音高的写法会被记住）。 */
type AccidentalState = Map<string, number>;

/** 一个 midi 音在当前调号 + 小节状态下的谱面写法。 */
function buildPitch(midi: number, fifths: number, tie: boolean, state: AccidentalState): Pitch {
  const spelling = spellPitch(midi, fifths);
  const key = `${spelling.letter}:${spelling.octave}`;
  const current = state.has(key) ? state.get(key)! : keySignatureAlter(spelling.letter, fifths);
  const pitch: Pitch = { midi };
  if (spelling.alter !== current) {
    pitch.accidental = accidentalOf(spelling.alter);
    state.set(key, spelling.alter);
  }
  if (tie) pitch.tieToNext = true;
  return pitch;
}

/**
 * 检出装饰音（倚音）。
 *
 * LilyPond 生成的 MIDI 里，`\grace` 不是一个标记，而是一个「比目标音稍早开始、
 * 且与目标音重叠」的普通音符：起始提前约 50 tick，时值等于（或被削短后的）
 * 目标音。它常常跨过小节线，如果不识别，会在谱面上变成「一小段残音 + 一串
 * 分数休止」，并制造几十条假延音线。
 *
 * 判据（三个条件同时成立）：
 *  1) 目标音在它之后起音，且间隔不超过一个 16 分音符（窗口）；
 *  2) 它与目标音在时间上重叠（end > target.start）；
 *  3) 它的时值不长于目标音。
 * 正连音（三连音 / 4-5 / 4-7）的相邻音「首尾相接不重叠」，因此不会被误判。
 *
 * @returns 装饰音 -> 它所属的目标音 的映射
 */
function detectGraceTargets(notes: RawNote[], ticksPerQuarter: number): Map<RawNote, RawNote> {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
  /** 装饰音允许比目标音提前的量（一个 16 分音符）。 */
  const window = Math.max(1, Math.round(ticksPerQuarter / 4));
  /** 谱面网格（1/12 四分音符 = 32 tick）：装饰音的起点通常不落在网格上。 */
  const grid = Math.max(1, Math.round(ticksPerQuarter / 12));
  const graces = new Map<RawNote, RawNote>();

  for (let i = 0; i < sorted.length; i += 1) {
    const note = sorted[i]!;
    const duration = note.end - note.start;
    // 超过一个四分音符的音不可能是倚音
    if (duration > ticksPerQuarter) continue;

    // 找「之后起音的第一个音」作为候选目标
    let target: RawNote | undefined;
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (sorted[j]!.start > note.start) {
        target = sorted[j];
        break;
      }
    }
    if (!target) continue;
    const gap = target.start - note.start;
    if (gap > window) continue;

    const overlaps = note.end > target.start;
    const offGrid = note.start % grid !== 0;
    const short = duration <= ticksPerQuarter / 4;
    const targetDuration = target.end - target.start;
    // 形态 A：与被装饰音重叠（LilyPond 常把倚音写成「与目标音同长、提前 50 tick」）
    // 形态 B：不重叠但起点不在网格上，且目标音明显更长（多个倚音串成一组时）
    const formA = overlaps && targetDuration >= duration * 0.9;
    const formB = short && offGrid && targetDuration >= duration * 1.5;
    if (formA || formB) graces.set(note, target);
  }
  return graces;
}

/**
 * 把「贴着小节线」的起点吸附到小节线上。
 *
 * 连音（4/5、4/7）之后，LilyPond 的 tick 取整会让后面一段音符整体偏移几个 tick
 * （本曲是 4 tick）。若一个音「提前 4 tick」起在小节线前，它会被切成
 * 「4 tick 残音 + 一条延音线」，谱面上完全说不通，所以直接吸到小节线上。
 */
function snapOnset(start: number, starts: number[], ticksPerQuarter: number): number {
  const tolerance = Math.max(1, Math.round(ticksPerQuarter / 8));
  for (const barline of starts) {
    const distance = Math.abs(start - barline);
    if (distance <= tolerance) return barline;
    if (barline > start) break;
  }
  return start;
}

/**
 * 把「越界一点点」的音尾拉回小节线。
 *
 * LilyPond 1.6 的 MIDI 输出里存在 263 / 455 tick 这类时值（它按内部时间单位取整，
 * 而不是按记谱时值），它们会越过小节线 70 tick 左右。照原样切开会让谱面凭空多出
 * 150 多条延音线（.ly 里其实只有 42 个 `~`）。
 *
 * 判据：音尾越过小节线、但越界不足一个 16 分音符 → 视作在小节线结束。
 * 真延音线（跨整小节或更长）越界远大于这个容差，不会被吃掉。
 */
function snapEnd(end: number, starts: number[], ticksPerQuarter: number, totalTicks: number): number {
  const clamped = Math.min(end, totalTicks);
  const tolerance = Math.max(1, Math.round(ticksPerQuarter / 4));
  for (let i = starts.length - 1; i >= 0; i -= 1) {
    const start = starts[i]!;
    if (start >= clamped) continue;
    const overshoot = clamped - start;
    if (overshoot < tolerance) return start;
    break;
  }
  return clamped;
}

/**
 * 记谱可用的标准时值（单位：四分音符），从长到短 —— 与 `scoreModel.BASE_VALUES`
 * 的「基础时值 + 附点」一一对应（4 / 3 / 2 / 1.5 / 1 / 0.75 / …）。
 */
const STANDARD_QUARTER_VALUES = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.375, 0.25, 0.1875, 0.125, 0.09375, 0.0625];

/**
 * 把一个量化后的时值拆成若干「画得出来」的标准时值。
 *
 * 量化后的时值常是 5/4、15/4 这种「网格上是整拍、但谱面上没有对应符号」的长度；
 * 不拆开，渲染层只能按最接近的符号画，再用一条延音线去补差额，谱面上就会出现
 * 跨一大截的莫名横线。拆成标准时值并逐段连延音线是与真实乐谱一致的做法。
 */
function standardDurationChunks(
  start: number,
  end: number,
  ticksPerQuarter: number
): Array<{ offset: number; ticks: number }> {
  const out: Array<{ offset: number; ticks: number }> = [];
  let cursor = start;
  let guard = 0;
  while (cursor < end && guard < 64) {
    guard += 1;
    const remaining = end - cursor;
    let take = 0;
    for (const quarters of STANDARD_QUARTER_VALUES) {
      const ticks = Math.round(quarters * ticksPerQuarter);
      if (ticks <= remaining) {
        take = ticks;
        break;
      }
    }
    if (take === 0) take = remaining;
    out.push({ offset: cursor, ticks: take });
    cursor += take;
  }
  return out;
}

/**
 * 把演奏型音符吸附到记谱网格上（见 {@link MidiQuantizeOptions}）。
 *
 * 三步：
 *  1) 起音、音尾各自吸附到最近的网格点，音尾至少保留一个网格（不会量化成 0 时值）；
 *  2) 同轨同通道同音高同起点的重复音只留最长的一个（AI 扒谱常见叠出来的假重复）；
 *  3) `monophonic` 时按起音顺序把重叠的音尾剪到下一个音的起点——否则导入器
 *     会把「连奏」误判成两个声部，谱面就变成两行符干方向相反的旋律。
 */
function quantizeRawNotes(notes: RawNote[], ticksPerQuarter: number, options: MidiQuantizeOptions): RawNote[] {
  const grid = Math.max(1, Math.round(options.gridTicks ?? ticksPerQuarter / 4));
  const snapped = notes.map(note => {
    const start = Math.round(note.start / grid) * grid;
    const end = Math.max(start + grid, Math.round(note.end / grid) * grid);
    return { ...note, start, end };
  });
  snapped.sort((a, b) => a.start - b.start || a.midi - b.midi || b.end - a.end);

  // 2) 同一 (track, channel, midi, start) 只保留最长的一个
  const deduped: RawNote[] = [];
  const seen = new Map<string, RawNote>();
  for (const note of snapped) {
    const key = `${note.track}:${note.channel}:${note.midi}:${note.start}`;
    const previous = seen.get(key);
    if (previous) {
      if (note.end > previous.end) {
        previous.end = note.end;
      }
      continue;
    }
    seen.set(key, note);
    deduped.push(note);
  }

  if (!options.monophonic) return deduped;

  // 3) 单声部：按轨 / 通道分组，逐音把尾巴剪到下一个音的起点
  const byStream = new Map<string, RawNote[]>();
  for (const note of deduped) {
    const key = `${note.track}:${note.channel}`;
    const list = byStream.get(key) ?? [];
    list.push(note);
    byStream.set(key, list);
  }
  const trimmed: RawNote[] = [];
  for (const list of byStream.values()) {
    list.sort((a, b) => a.start - b.start || b.end - a.end);
    for (let i = 0; i < list.length; i += 1) {
      const note = list[i]!;
      const next = list[i + 1];
      if (next && note.end > next.start && note.start < next.start) note.end = next.start;
      if (note.end <= note.start) note.end = note.start + grid;
      trimmed.push(note);
    }
  }
  return trimmed;
}

/**
 * 导入一份 MIDI 文件。
 *
 * @param data SMF 字节
 * @param options 导入选项
 */
export function importMidi(data: Uint8Array, options: MidiImportOptions = {}): MidiImportResult {
  const parsed = parseMidi(data);
  const ticksPerQuarter = parsed.division;

  if (parsed.notes.length === 0) {
    throw new Error('MIDI import failed: file contains no notes');
  }

  const timeSignature = options.timeSignature ?? firstTimeSignature(parsed.metas);
  const keySignature = options.keySignature ?? firstKeySignature(parsed.metas);
  const tempoMap = collectTempoMap(parsed.metas);
  const bar = barTicks(timeSignature, ticksPerQuarter);

  const notes = options.quantize
    ? quantizeRawNotes(parsed.notes, ticksPerQuarter, options.quantize)
    : [...parsed.notes];
  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
  const pickupTicks = options.pickupTicks ?? detectPickupTicks(notes, bar, ticksPerQuarter);
  const lastEnd = notes.reduce((max, note) => Math.max(max, note.end), 0);

  // 小节网格：第 0 小节是弱起（长度 = pickup），其余每小节 = 拍号长度
  const measureCount = Math.max(1, Math.ceil((lastEnd - pickupTicks) / bar));
  const measureStarts: number[] = [];
  for (let i = 0; i < measureCount; i += 1) {
    measureStarts.push(i === 0 ? 0 : pickupTicks + (i - 1) * bar);
  }
  // 末小节允许延长：LilyPond 的尾部处理会让最后一个音越过小节线 1 拍
  const lastMeasureStart = measureStarts[measureCount - 1]!;
  const gridEnd = lastMeasureStart + (measureCount === 1 ? pickupTicks || bar : bar);
  const totalTicks = Math.max(gridEnd, lastEnd);
  const tailTicks = Math.max(0, totalTicks - gridEnd);

  /** 音符 tick -> 小节号。 */
  const measureIndexOf = (tick: number): number => {
    if (tick < pickupTicks) return 0;
    return Math.min(measureCount - 1, 1 + Math.floor((tick - pickupTicks) / bar));
  };

  // 音符分组读的是 `parsed.notes`，量化结果必须一起喂进去（否则量化只影响弱起推断）
  const groups = groupNotesByPart({ ...parsed, notes });
  const partOrder: Array<'up' | 'down'> =
    groups.has('up') && groups.has('down') ? ['up', 'down'] : groups.has('up') ? ['up'] : ['down'];
  const maxVoices = options.maxVoices ?? 4;
  const parts: Part[] = [];
  let segmentsTotal = 0;
  let tiedTotal = 0;
  let voiceOverflows = 0;

  for (let partIndex = 0; partIndex < partOrder.length; partIndex += 1) {
    const partId = partOrder[partIndex]!;
    const clef: Clef = partId === 'up' ? 'treble' : 'bass';
    const partNotes = groups.get(partId) ?? [];

    // 0) 检出装饰音：它们不占时间轴，挂到目标音的 grace 字段上
    const graceTargets = detectGraceTargets(partNotes, ticksPerQuarter);
    const gracePitchesOf = new Map<RawNote, number[]>();
    for (const [grace, target] of graceTargets) {
      const list = gracePitchesOf.get(target) ?? [];
      list.push(grace.midi);
      gracePitchesOf.set(target, list);
    }
    const soundingNotes = partNotes.filter(note => !graceTargets.has(note));

    // 1) 按小节线切开（跨小节的首段带 tieToNext）
    interface Segment {
      measure: number;
      offset: number;
      ticks: number;
      midi: number;
      velocity: number;
      tie: boolean;
      gracePitches: number[];
    }
    const segments: Segment[] = [];
    for (const note of soundingNotes) {
      let cursor = snapOnset(note.start, measureStarts, ticksPerQuarter);
      const end = snapEnd(note.end, measureStarts, ticksPerQuarter, totalTicks);
      let guard = 0;
      while (cursor < end && guard < 128) {
        guard += 1;
        const measure = measureIndexOf(cursor);
        const measureStart = measureStarts[measure]!;
        const measureEnd = measure === measureCount - 1 ? totalTicks : measureStarts[measure + 1]!;
        const segEnd = Math.min(end, measureEnd);
        /**
         * 量化来源再拆一道标准时值：把 [cursor, segEnd) 切成画得出来的符号，
         * 前几段带 `tieToNext` 连到下一段（跨小节时最后一段也连）。
         */
        const chunks = options.quantize
          ? standardDurationChunks(cursor, segEnd, ticksPerQuarter)
          : [{ offset: cursor, ticks: Math.max(1, segEnd - cursor) }];
        for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
          const chunk = chunks[chunkIndex]!;
          const tie = chunkIndex < chunks.length - 1 || segEnd < end;
          segments.push({
            measure,
            offset: chunk.offset - measureStart,
            ticks: Math.max(1, chunk.ticks),
            midi: note.midi,
            velocity: note.velocity,
            tie,
            gracePitches: cursor === note.start && chunkIndex === 0 ? (gracePitchesOf.get(note) ?? []) : []
          });
          if (tie) tiedTotal += 1;
        }
        cursor = segEnd;
      }
    }
    segmentsTotal += segments.length;

    // 2) 逐小节：同 onset + 同时值的音合并成和弦，再分配到声部
    const measures: Measure[] = [];
    for (let index = 0; index < measureCount; index += 1) {
      const lengthTicks =
        index === measureCount - 1 ? totalTicks - measureStarts[index]! : index === 0 ? pickupTicks || bar : bar;
      const own = segments.filter(segment => segment.measure === index);
      const accidentalState: AccidentalState = new Map();

      // 和弦分组
      const chordMap = new Map<
        string,
        {
          offset: number;
          ticks: number;
          pitches: Array<{ midi: number; tie: boolean }>;
          gracePitches: number[];
          velocity: number;
        }
      >();
      for (const segment of own) {
        const key = `${segment.offset}:${segment.ticks}`;
        const entry = chordMap.get(key);
        if (entry) {
          entry.pitches.push({ midi: segment.midi, tie: segment.tie });
          entry.gracePitches.push(...segment.gracePitches);
        } else
          chordMap.set(key, {
            offset: segment.offset,
            ticks: segment.ticks,
            pitches: [{ midi: segment.midi, tie: segment.tie }],
            gracePitches: [...segment.gracePitches],
            velocity: segment.velocity
          });
      }
      const chords = [...chordMap.values()].sort((a, b) => a.offset - b.offset || a.ticks - b.ticks);

      // 声部分配：同一 voice 内不许时间重叠
      const voiceEnds: number[] = [];
      const voices: NoteEvent[][] = [];
      for (const chord of chords) {
        let voice = voiceEnds.findIndex(end => end <= chord.offset);
        if (voice < 0) {
          // 所有声部都还在响：新开一个声部。`maxVoices` 只是期望上限，
          // 超过它也不能回退覆盖 voice 0 的 end——那会让同一 voice 内时间重叠，
          // 破坏「同声部无时间重叠」不变式。
          voice = voices.length;
          voiceEnds.push(0);
          voices.push([]);
          if (voice >= maxVoices) voiceOverflows += 1;
        }
        voiceEnds[voice] = chord.offset + chord.ticks;

        // 同一小节内同音高的写法会被记住，决定后面要不要画还原号
        const pitches: Pitch[] = chord.pitches
          .slice()
          .sort((a, b) => a.midi - b.midi)
          .map(item => buildPitch(item.midi, keySignature, item.tie, accidentalState));
        const event: NoteEvent = {
          id: `n-${partId}-${index}-${voice}-${voices[voice]!.length}`,
          kind: 'note',
          offset: chord.offset,
          onset: measureStarts[index]! + chord.offset,
          duration: frac(chord.ticks, ticksPerQuarter),
          pitches,
          velocity: chord.velocity,
          voice,
          staff: partIndex
        };
        if (chord.gracePitches.length > 0) {
          event.grace = {
            pitches: chord.gracePitches
              .slice()
              .sort((a, b) => a - b)
              .map(midi => buildPitch(midi, keySignature, false, new Map()))
          };
        }
        // 三连音**不再**从时值反推：普通八分音符（1/2 拍）乘以 3/2 正好等于附点
        // 八分（3/4），`inferTuplet` 会把它们全判成 2/3 三连音（实测 1872/2503）。
        // 记谱层的连音编号只能来自权威源（`.ly` 的 `\times`），MIDI 只给时值。
        voices[voice]!.push(event);
      }

      // 3) 休止：把每个声部没被填满的空隙补成休止符
      for (let voice = 0; voice < voices.length; voice += 1) {
        const list = voices[voice]!;
        const filled: NoteEvent[] = [];
        let cursor = 0;
        const pushRests = (from: number, to: number): void => {
          for (const chunk of restChunks(from, to, ticksPerQuarter)) {
            filled.push({
              id: `r-${partId}-${index}-${voice}-${filled.length}`,
              kind: 'rest',
              offset: chunk.offset,
              onset: measureStarts[index]! + chunk.offset,
              duration: frac(chunk.ticks, ticksPerQuarter),
              pitches: [],
              voice,
              staff: partIndex
            });
          }
        };
        for (const event of list) {
          if (event.offset > cursor) pushRests(cursor, event.offset);
          filled.push(event);
          cursor = event.offset + Math.round((event.duration.num * ticksPerQuarter) / event.duration.den);
        }
        if (cursor < lengthTicks) pushRests(cursor, lengthTicks);
        voices[voice] = filled.sort((a, b) => a.offset - b.offset);
      }

      if (voices.length === 0) {
        voices.push([
          {
            id: `r-${partId}-${index}-0-0`,
            kind: 'rest',
            offset: 0,
            onset: measureStarts[index]!,
            duration: frac(lengthTicks, ticksPerQuarter),
            pitches: [],
            voice: 0,
            staff: partIndex
          }
        ]);
      }

      measures.push({
        index,
        events: voices,
        keySignature,
        timeSignature,
        clef,
        barlineRight: index === measureCount - 1 ? 'final' : 'single',
        lengthTicks
      });
    }

    parts.push({ id: partId, clef, measures });
  }

  // 统计：和弦 / 音域 / velocity，供测试与报告断言
  const byOnset = new Map<number, number>();
  let minMidi = 127;
  let maxMidi = 0;
  const velocities = new Set<number>();
  for (const part of parts) {
    for (const measure of part.measures) {
      for (const event of measure.events.flat()) {
        if (event.kind !== 'note') continue;
        byOnset.set(event.onset, (byOnset.get(event.onset) ?? 0) + event.pitches.length);
        for (const pitch of event.pitches) {
          minMidi = Math.min(minMidi, pitch.midi);
          maxMidi = Math.max(maxMidi, pitch.midi);
        }
        if (event.velocity !== undefined) velocities.add(event.velocity);
      }
    }
  }
  const maxChord = Math.max(0, ...byOnset.values());
  const usPerQuarter = tempoMap[0]!.usPerQuarter;

  const score: Score = {
    title: options.title ?? 'Imported MIDI',
    composer: options.composer,
    parts,
    tempoMap,
    ticksPerQuarter,
    totalTicks,
    pickupTicks,
    source: `SMF format ${parsed.format}, ${parsed.trackCount} tracks, ${ticksPerQuarter} PPQ`
  };

  const stats: MidiImportStats = {
    format: parsed.format,
    trackCount: parsed.trackCount,
    ticksPerQuarter,
    noteOns: parsed.notes.length,
    segments: segmentsTotal,
    voiceOverflows,
    tiedSegments: tiedTotal,
    maxChord,
    minMidi,
    maxMidi,
    tempoEvents: tempoMap.length,
    bpm: 60_000_000 / usPerQuarter,
    measureCount,
    pickupTicks,
    totalTicks,
    durationSec: (totalTicks / ticksPerQuarter) * (usPerQuarter / 1_000_000),
    velocity: {
      min: Math.min(...velocities),
      max: Math.max(...velocities),
      distinct: velocities.size
    },
    timeSignature,
    keySignature,
    channels: [...new Set(parsed.notes.map(note => note.channel))].sort((a, b) => a - b),
    tailTicks
  };

  return { score, stats };
}
