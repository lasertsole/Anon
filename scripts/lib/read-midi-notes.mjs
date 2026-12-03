/**
 * 最小的 MIDI 读取器：只取 note-on（velocity > 0）的 (tick, pitch)。
 *
 * 用途：`.ly` 解析器负责记谱（时值 / 三连音 / 连音线），但 `\relative` 的八度
 * 推断在少数和弦上会差一个八度。LilyPond 导出的 MIDI 是发声的权威，用它按
 * 「同一个 tick、同一个音级」把音高对齐回去，既保留 `.ly` 的写法又不改变声音。
 */

/** 读取 MIDI 文件里的全部音符。 */
export function readMidiNotes(bytes) {
  let pos = 0;
  const read = n => {
    let value = 0;
    for (let i = 0; i < n; i += 1) value = (value << 8) | bytes[pos + i];
    pos += n;
    return value;
  };
  const vlq = () => {
    let value = 0;
    for (;;) {
      const byte = bytes[pos];
      pos += 1;
      value = (value << 7) | (byte & 0x7f);
      if (!(byte & 0x80)) return value;
    }
  };
  if (read(4) !== 0x4d546864) throw new Error('not a MIDI file');
  read(4); // header length
  const format = read(2);
  const trackCount = read(2);
  const division = read(2);
  const notes = [];
  for (let track = 0; track < trackCount; track += 1) {
    const id = read(4);
    const length = read(4);
    const end = pos + length;
    if (id === 0x4d54726b) {
      let tick = 0;
      let status = 0;
      while (pos < end) {
        tick += vlq();
        const byte = bytes[pos];
        if (byte & 0x80) {
          status = byte;
          pos += 1;
        }
        const type = status & 0xf0;
        if (type === 0x90) {
          const pitch = bytes[pos];
          const velocity = bytes[pos + 1];
          pos += 2;
          if (velocity > 0) notes.push({ tick, pitch });
        } else if (type === 0x80 || type === 0xa0 || type === 0xb0 || type === 0xe0) {
          pos += 2;
        } else if (type === 0xc0 || type === 0xd0) {
          pos += 1;
        } else if (status === 0xff) {
          pos += 1;
          const metaLength = vlq();
          pos += metaLength;
        } else if (status === 0xf0 || status === 0xf7) {
          const sysexLength = vlq();
          pos += sysexLength;
        } else {
          throw new Error(`unknown MIDI status 0x${status.toString(16)} at ${pos}`);
        }
      }
    }
    pos = end;
  }
  return { format, division, notes };
}

/**
 * 用 MIDI 音符把 Score 的音高按音级对齐（只在同一时刻附近找同音级）。
 * 返回 { snapped, missed }。
 */
export function snapPitchesToMidi(score, notes, windowTicks = 24) {
  const byTick = new Map();
  for (const note of notes) {
    const list = byTick.get(note.tick) ?? [];
    list.push(note.pitch);
    byTick.set(note.tick, list);
  }
  const ticks = [...byTick.keys()].sort((a, b) => a - b);
  /**
   * 收集 [tick - windowTicks, tick + windowTicks] 内所有 tick 的音高。
   *
   * `ticks` 已升序，用二分找下界（第一个 >= tick - windowTicks 的下标），
   * 再从那里顺序收集到上界为止——结果与原来的线性扫描逐项相同
   * （同一 tick 内的音高顺序仍按 `byTick` 里的插入顺序）。
   */
  const near = tick => {
    const low = tick - windowTicks;
    const high = tick + windowTicks;
    let lo = 0;
    let hi = ticks.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ticks[mid] < low) lo = mid + 1;
      else hi = mid;
    }
    const out = [];
    for (let i = lo; i < ticks.length; i += 1) {
      const candidate = ticks[i];
      if (candidate > high) break;
      out.push(...byTick.get(candidate));
    }
    return out;
  };

  let snapped = 0;
  let missed = 0;
  for (const part of score.parts) {
    for (const measure of part.measures) {
      for (const voice of measure.events) {
        for (const event of voice) {
          if (event.kind !== 'note') continue;
          const pool = near(event.onset);
          for (const pitch of event.pitches) {
            const pc = ((pitch.midi % 12) + 12) % 12;
            const candidates = pool.filter(midi => ((midi % 12) + 12) % 12 === pc);
            if (!candidates.length) {
              missed += 1;
              continue;
            }
            let best = candidates[0];
            for (const midi of candidates) {
              if (Math.abs(midi - pitch.midi) < Math.abs(best - pitch.midi)) best = midi;
            }
            if (best !== pitch.midi) {
              pitch.midi = best;
              snapped += 1;
            }
          }
        }
      }
    }
  }
  return { snapped, missed };
}
