/**
 * 把 `.ly` 里抽出来的「换谱号」与「音高拼写」合并进 MIDI 导入的 Score。
 *
 * 为什么必须分两步：MIDI 只表达音高与时值，**不表达谱号，也不表达拼写**。
 *  - 谱号：左手在曲中 16 次换谱号，MIDI 侧一律画成低音谱表 → 高音区变成一堆上加线；
 *  - 拼写：`gis` 与 `as` 在 MIDI 里是同一个音高（等音），按调号猜会把少数升号音
 *    画成降号（音高对、写法错）。
 *
 * 数据来源：`scores/pathetique-op13-m3/tools/extract_notation.py`。
 * 本模块纯函数、不依赖 Vue，可被 Node 测试。
 */
import type { ClefLike, ClefSpec, Measure, Pitch, Score } from '../scoreModel.ts';
import { LETTER_PC, accidentalOf, keySignatureAlter, spellPitch } from '../pitchSpelling.ts';
import { clefSpecEquals, clefSpecValue, toClefSpec } from '../render/clefMapping.ts';
import { visitNoteMarks } from './scoreMarkVisitor.ts';

/**
 * 一条 `.ly` 谱号事件（measure 是 1-based，offset 是小节内四分音符数）。
 *
 * `clef` 可以是裸谱号名（`'treble'`）或 `ClefSpec`（`{ kind: 'treble', octaveShift: 1 }`，
 * 对应 `\clef "treble^8"` 这类八度谱号）。
 */
export interface ClefMarkInput {
  part: 'up' | 'down';
  measure: number;
  offset: number;
  clef: ClefLike;
}

/** 一条 `.ly` 拼写事件（同一 offset 上的和弦给出多个音名）。 */
export interface SpellingMarkInput {
  part: 'up' | 'down';
  measure: number;
  offset: number;
  notes: Array<{ letter: number; alter: number }>;
}

/** 谱号合并结果。 */
export interface ClefApplyStats {
  /** 成功落到小节上的事件数（应等于 22）。 */
  applied: number;
  /** 小节号越界 / 找不到小节的事件数。 */
  missed: number;
  /** 在「小节起点」生效的换谱号数。 */
  measureChanges: number;
  /** 在「小节中途」生效的换谱号数（模型 clefChange）。 */
  midMeasureChanges: number;
}

/** 拼写合并结果。 */
export interface SpellingApplyStats {
  /** 命中了至少一个音符的拼写事件数。 */
  applied: number;
  /** 找不到对应音符的事件数。 */
  missed: number;
  /** 真正改写了记谱拼写的音符数（默认拼写不一致的）。 */
  changed: number;
}

/** 音名 -> 音级（0-11）。 */
function pitchClassOf(letter: number, alter: number): number {
  return ((((LETTER_PC[letter] ?? 0) + alter) % 12) + 12) % 12;
}

/**
 * 拼写匹配的 tick 容差。
 *
 * 384 tick/四分音符下这是 1/48 拍：既吸收 LilyPond 输出的 4 tick 偏移，
 * 又远小于任何真实音符间距（最短 1/7 拍 = 54 tick）。
 */
export const SPELLING_TOLERANCE = 8;

/**
 * 超出基础容差的额外余量（tick）。SPELLING_TOLERANCE 只覆盖 LilyPond 的 4 tick 偏移；
 * 拼写标记与事件起点之间可能出现更大的量化偏差，因此额外放宽 24 tick（= 1/16 拍），
 * 但仍远小于最短真实音符间距（1/7 拍 ≈ 54 tick）。
 */
export const SPELLING_EXTRA_TOLERANCE = 24;

/**
 * 合并换谱号事件。
 *
 * - `offset <= 0`：本小节起点就换（写进 `Measure.clef`）；
 * - `0 < offset < 小节长度`：写到 `Measure.clefChange`（只有一处）或
 *   `Measure.clefChanges`（同一小节多处），该 tick 之后的音按新谱号定位；
 * - `offset >= 小节长度`：LilyPond 里谱号写在 `|` 之前，实际作用于下一小节。
 *
 * 一小节里多次中途换谱号以前会被降级成「下一小节起点生效」；模型支持
 * `clefChanges` 数组之后按真实 offset 全部保留（`clefChange` 只作为单项兼容入口）。
 * 常规谱号仍写裸字符串，八度谱号写 `{ kind, octaveShift }`（`clefSpecValue`）。
 */
export function applyClefMarks(score: Score, marks: ClefMarkInput[]): ClefApplyStats {
  const ticksPerQuarter = score.ticksPerQuarter;
  const stats: ClefApplyStats = { applied: 0, missed: 0, measureChanges: 0, midMeasureChanges: 0 };

  for (const part of score.parts) {
    const byIndex = new Map<number, ClefMarkInput[]>();
    for (const mark of marks) {
      if (mark.part !== part.id) continue;
      const index = mark.measure - 1;
      if (index < 0 || index >= part.measures.length) {
        stats.missed += 1;
        continue;
      }
      const list = byIndex.get(index) ?? [];
      list.push(mark);
      byIndex.set(index, list);
    }
    for (const list of byIndex.values()) list.sort((a, b) => a.offset - b.offset);

    let current: ClefSpec = toClefSpec(part.clef);
    let pending: ClefSpec | null = null;

    for (const measure of part.measures) {
      if (pending !== null) {
        current = pending;
        pending = null;
      }
      measure.clef = clefSpecValue(current);
      delete measure.clefChange;
      delete measure.clefChanges;
      const inside: Array<{ offset: number; clef: ClefLike }> = [];

      for (const mark of byIndex.get(measure.index) ?? []) {
        const tick = Math.round(mark.offset * ticksPerQuarter);
        const spec = toClefSpec(mark.clef, current.kind);
        if (tick <= 0) {
          measure.clef = clefSpecValue(spec);
          current = spec;
          stats.applied += 1;
          stats.measureChanges += 1;
        } else if (tick >= measure.lengthTicks) {
          // 写在 `|` 之前的谱号：从下一小节开始生效
          pending = spec;
          stats.applied += 1;
          stats.measureChanges += 1;
        } else if (inside.length > 0 && clefSpecEquals(inside[inside.length - 1]!.clef, spec)) {
          // 同一 tick 上重复写同一个谱号：幂等，不叠加
          stats.applied += 1;
        } else {
          inside.push({ offset: tick, clef: clefSpecValue(spec) });
          current = spec;
          stats.applied += 1;
          stats.midMeasureChanges += 1;
        }
      }

      if (inside.length === 1) measure.clefChange = inside[0]!;
      else if (inside.length > 1) measure.clefChanges = inside;
    }
  }

  return stats;
}

/** 取某个音高在当前调号下的默认拼写，与 `.ly` 的写法比较。 */
function spellingDiffers(pitch: Pitch, fifths: number, letter: number, alter: number): boolean {
  const current = spellPitch(pitch.midi, fifths);
  return current.letter !== letter || current.alter !== alter;
}

/**
 * 合并音高拼写覆盖。
 *
 * 匹配规则：同一声部、同一小节、offset 相差 <= 8 tick（LilyPond 的 MIDI 输出会把
 * 连音之后的音整体提前 4 tick，导入器的 `snapOnset` 也不会把它们全部吸到网格上，
 * 实测 4/5、4/7 连音处差 4 tick），并且**音级相同**。命中后写
 * `Pitch.spelling`，并按调号决定要不要画临时记号。
 */
export function applySpellingMarks(score: Score, marks: SpellingMarkInput[]): SpellingApplyStats {
  let changed = 0;

  const { applied, missed } = visitNoteMarks(score, marks, {
    tolerance: SPELLING_TOLERANCE + SPELLING_EXTRA_TOLERANCE,
    // 拼写合并的历史口径：声部不存在时静默丢弃，不计 missed（与演奏法不同）
    missOnUnknownPart: false,
    // 只有当事件里存在与记号音级相同的音高时才算「可匹配」
    accept: (event, mark) =>
      event.pitches.some(pitch => {
        const pc = ((pitch.midi % 12) + 12) % 12;
        return mark.notes.some(note => pitchClassOf(note.letter, note.alter) === pc);
      }),
    onHit: (mark, hit) => {
      const fifths = hit.measure.keySignature;
      for (const pitch of hit.event.pitches) {
        const pc = ((pitch.midi % 12) + 12) % 12;
        const match = mark.notes.find(note => pitchClassOf(note.letter, note.alter) === pc);
        if (!match) continue;
        if (spellingDiffers(pitch, fifths, match.letter, match.alter)) {
          pitch.spelling = { letter: match.letter, alter: match.alter };
          const expected = keySignatureAlter(match.letter, fifths);
          pitch.accidental = match.alter === expected ? undefined : (accidentalOf(match.alter) ?? 'natural');
          changed += 1;
        }
      }
      return true;
    }
  });

  return { applied, missed, changed };
}

/** 供测试 / 报告用：（小节, tick）文本键。 */
export function markKey(part: string, measure: number, offsetQuarters: number, ticksPerQuarter = 384): string {
  return `${part}:${measure}:${Math.round(offsetQuarters * ticksPerQuarter)}`;
}

/** 取一个小节的起始 tick 表（索引 = 小节号 0-based）；单一来源在 scoreModel。 */
export { measureStartTicks } from '../scoreModel.ts';

/** 按 0-based 小节号取小节。 */
export function measureAt(score: Score, index: number): Measure | undefined {
  return score.parts[0]?.measures[index];
}
