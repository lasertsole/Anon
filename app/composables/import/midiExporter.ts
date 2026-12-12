/**
 * 零依赖标准 MIDI 文件（SMF）导出器：Score -> .mid。
 *
 * 与 `midiImporter.ts` 对称：format 1（每个 Part 一条 MTrk + 一条 tempo 轨）、
 * PPQ 时基、note on/off、tempo / time signature / key signature / track name 元事件。
 * 只表达 MIDI 能承载的信息（音高 + 时间 + 力度）；三连音数字、slur、演奏法、谱号、
 * 临时记号拼写这些记谱语义 MIDI 本身不表达，按约定丢弃——往返测试也按这个边界断言。
 *
 * 纯 TS、无 Vue 依赖，可被 Node 直接 import 做测试。
 */
import { fracToTicks, measureStartTicks, type Measure, type NoteEvent, type Score } from '../scoreModel.ts';

/** 导出选项。 */
export interface MidiExportOptions {
  /** 覆盖导出时的曲名（track name meta）。 */
  title?: string;
  /** 每个音符缺省力度（事件没写 velocity 时用，1-127）。 */
  defaultVelocity?: number;
}

/** 一条待编码的 MIDI 事件（按 tick 排序后转 delta-time）。 */
interface RawMidiEvent {
  tick: number;
  /** 同一 tick 内的稳定顺序：note-off 先于 note-on，元事件最先。 */
  order: number;
  bytes: number[];
}

/** 写变长整数（7 位一组，最高位续接标志）。 */
export function writeVarInt(value: number): number[] {
  const out: number[] = [];
  let remaining = Math.max(0, Math.round(value));
  out.unshift(remaining & 0x7f);
  remaining >>>= 7;
  while (remaining > 0) {
    out.unshift((remaining & 0x7f) | 0x80);
    remaining >>>= 7;
  }
  return out;
}

/** 写大端 16 位整数。 */
function write16(value: number): number[] {
  const n = Math.max(0, Math.min(0xffff, Math.round(value)));
  return [(n >> 8) & 0xff, n & 0xff];
}

/** 写大端 32 位整数。 */
function write32(value: number): number[] {
  const n = Math.max(0, Math.round(value)) >>> 0;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

/** 拼 ASCII 字节（name meta 用）。 */
function asciiBytes(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out.push(code <= 0x7f ? code : 0x3f); // 非 ASCII 用 '?'，MIDI 元事件按 ASCII 约定
  }
  return out;
}

/** 元事件字节（ff type len data）。 */
function metaBytes(type: number, data: number[]): number[] {
  return [0xff, type, ...writeVarInt(data.length), ...data];
}

/** 限制到 MIDI 合法范围。 */
function clampMidi(value: number): number {
  return Math.max(0, Math.min(127, Math.round(value)));
}

/** 取一个小节里所有声部的事件（已展开 voice 层）。 */
function eventsOfMeasure(measure: Measure): NoteEvent[] {
  return measure.events.flat();
}

/**
 * 导出一份 Score 为 MIDI 文件字节。
 *
 * track 0 放 tempo / time signature / key signature / track name；之后每个 Part 一条轨。
 * 事件按绝对 tick 排序、转 delta-time；note-off 排在同 tick 的 note-on 之前，
 * 避免同音高重复触发时把前一个音误延长。
 */
export function exportMidi(score: Score, options: MidiExportOptions = {}): Uint8Array {
  const ppq = Math.max(1, Math.round(score.ticksPerQuarter || 480));
  const tracks: RawMidiEvent[][] = [];

  // ---- track 0：全局元事件 ----
  const conductor: RawMidiEvent[] = [];
  conductor.push({
    tick: 0,
    order: 0,
    bytes: metaBytes(0x03, asciiBytes(options.title ?? score.title ?? 'Score'))
  });
  const starts = measureStartTicks(score);
  const firstMeasure = score.parts[0]?.measures[0];
  const initialTime = firstMeasure?.timeSignature ?? { num: 4, den: 4 };
  // 时钟每拍 tick 数：分母 4 = 24、8 = 36（SMF 约定）。
  const clocksPerClick = initialTime.den === 8 ? 36 : 24;
  conductor.push({
    tick: 0,
    order: 1,
    bytes: metaBytes(0x58, [initialTime.num, Math.round(Math.log2(initialTime.den)), clocksPerClick, 8])
  });
  if (firstMeasure && typeof firstMeasure.keySignature === 'number') {
    conductor.push({ tick: 0, order: 1, bytes: metaBytes(0x59, [clampSigned(firstMeasure.keySignature), 0]) });
  }
  for (const tempo of score.tempoMap) {
    const us = Math.max(1, Math.round(tempo.usPerQuarter));
    conductor.push({
      tick: Math.max(0, Math.round(tempo.tick)),
      order: 1,
      bytes: metaBytes(0x51, [(us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff])
    });
  }
  // 拍号 / 调号中途变化也写进 conductor 轨（按小节起点换算成绝对 tick）。
  score.parts[0]?.measures.forEach((measure, index) => {
    const tick = starts[index] ?? 0;
    if (tick === 0 && index === 0) return; // 开头已写
    const denExp = Math.round(Math.log2(measure.timeSignature.den));
    conductor.push({
      tick,
      order: 1,
      bytes: metaBytes(0x58, [measure.timeSignature.num, denExp, clocksPerClick, 8])
    });
    if (typeof measure.keySignature === 'number') {
      conductor.push({ tick, order: 1, bytes: metaBytes(0x59, [clampSigned(measure.keySignature), 0]) });
    }
  });
  tracks.push(conductor);

  // ---- 每个 Part 一条 MTrk ----
  const defaultVelocity = Math.max(1, Math.min(127, Math.round(options.defaultVelocity ?? 96)));
  for (const [partIndex, part] of score.parts.entries()) {
    const events: RawMidiEvent[] = [];
    events.push({
      tick: 0,
      order: 0,
      bytes: metaBytes(0x03, asciiBytes(part.id || `Part ${partIndex + 1}`))
    });
    const channel = partIndex & 0x0f; // 16 通道内轮转
    for (const [measureIndex, measure] of part.measures.entries()) {
      const measureStart = starts[measureIndex] ?? 0;
      for (const event of eventsOfMeasure(measure)) {
        if (event.kind !== 'note' || event.pitches.length === 0) continue;
        const onset = measureStart + event.offset;
        const durationTicks = Math.max(1, fracToTicks(event.duration, ppq));
        const velocity = clampMidi(event.velocity ?? defaultVelocity);
        for (const pitch of event.pitches) {
          const midi = clampMidi(pitch.midi);
          events.push({ tick: onset + durationTicks, order: 1, bytes: [0x80 | channel, midi, 0] });
          events.push({ tick: onset, order: 2, bytes: [0x90 | channel, midi, velocity] });
        }
      }
    }
    tracks.push(events);
  }

  // ---- 编码所有 track ----
  const header = [...asciiBytes('MThd'), ...write32(6), ...write16(1), ...write16(tracks.length), ...write16(ppq)];
  const body: number[] = [];
  for (const events of tracks) {
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    let previousTick = 0;
    const data: number[] = [];
    for (const event of events) {
      const tick = Math.max(0, Math.round(event.tick));
      data.push(...writeVarInt(tick - previousTick), ...event.bytes);
      previousTick = tick;
    }
    data.push(...metaBytes(0x2f, [])); // end of track
    body.push(...asciiBytes('MTrk'), ...write32(data.length), ...data);
  }
  return new Uint8Array([...header, ...body]);
}

/** 调号五度圈位置夹到 MIDI 合法范围（-7..7）。 */
function clampSigned(value: number): number {
  return Math.max(-7, Math.min(7, Math.round(value)));
}
