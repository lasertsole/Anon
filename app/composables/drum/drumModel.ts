/**
 * 架子鼓（drum kit）的数据模型。
 *
 * 与钢琴 `ScoreNote[]` / 吉他 `TabScore` **并列存在、互不侵入**：
 *  - 鼓是非音高乐器，`midi` 在这里只作为「鼓件触发 key」使用（通用 MIDI 打击映射），
 *    不是音高；硬塞进 `Score` 会让 `Pitch` / `Clef` / 音域校验全部失去意义。
 *  - 时值语义仍与钢琴谱一致（单位都是 tick，`ticksPerQuarter` 决定一拍多长），
 *    播放层可以复用同一套「tick -> 秒」的换算习惯。
 *
 * 纯 TS、无 Vue / Nuxt 依赖，可被 Node（type stripping）直接 import 给 tests/*.test.mjs 使用。
 * 模块内相互引用一律写显式 `.ts` 后缀。
 */
import type { TimeSignature } from '../scoreModel.ts';

/** 支持的鼓件（MVP 八件，覆盖 rock / pop 常用编制）。 */
export type DrumKind = 'kick' | 'snare' | 'hihat' | 'tom1' | 'tom2' | 'floor' | 'ride' | 'crash';

/**
 * 鼓件顺序：**从谱面最上面一行到最下面一行**。
 *
 * 记谱约定（与常见打击谱一致，EditorDrumScore 的行顺序直接用这个数组）：
 *  crash / ride 吊镲在最上，hihat 在其下，桶鼓居中，snare 在桶鼓下，kick 在最底。
 */
export const DRUM_KINDS: readonly DrumKind[] = ['crash', 'ride', 'hihat', 'tom1', 'tom2', 'snare', 'floor', 'kick'];

/**
 * 鼓件 -> 通用 MIDI 打击乐映射（GM percussion）。
 *
 * 这组数字是**播放层的派发 key**：`DrumScore -> PreviewEvent` 时写进 `midi` 字段，
 * 播放器按 key 选对应合成声（见 `audio/drumVoices.ts`）。数值本身不参与音高计算。
 */
export const DRUM_MIDI: Record<DrumKind, number> = {
  kick: 36,
  snare: 38,
  hihat: 42,
  floor: 43,
  tom2: 47,
  crash: 49,
  tom1: 50,
  ride: 51
};

/** 网格分辨率：每四分音符 4 格 = 16 分音符网格。 */
export const DRUM_STEPS_PER_QUARTER = 4;

/** 默认力度（0-127）。 */
export const DEFAULT_DRUM_VELOCITY = 100;

/** 一次鼓击。 */
export interface DrumNote {
  /** 稳定唯一 id（播放高亮 / 删除定位）。 */
  id: string;
  /** 哪件鼓。 */
  drum: DrumKind;
  /** 相对全曲起点的绝对 tick。 */
  onset: number;
  /** 时值（tick）；鼓声尾音长度由音色决定，这个值只用于谱面占位与校验。 */
  duration: number;
  /** 力度 0-127。 */
  velocity: number;
}

/** 一个小节。 */
export interface DrumMeasure {
  /** 0-based 小节号。 */
  index: number;
  /** 拍号。 */
  timeSignature: TimeSignature;
  /** 本小节实际长度（tick）。 */
  lengthTicks: number;
  /** 本小节的鼓击，按 onset 升序。 */
  notes: DrumNote[];
}

/** 一份完整的鼓谱。 */
export interface DrumScore {
  title: string;
  subtitle?: string;
  composer?: string;
  /** 速度（每分钟拍数）。 */
  bpm: number;
  /** 每四分音符的 tick 数。 */
  ticksPerQuarter: number;
  /** 全曲总 tick。 */
  totalTicks: number;
  measures: DrumMeasure[];
  /** 数据来源说明。 */
  source?: string;
}

/** 结构化校验结果（与 `TabValidation` 同形）。 */
export interface DrumValidation {
  ok: boolean;
  errors: string[];
}

/** 各小节的起始 tick（`measureStartTicks[i]` = 第 i 小节起点）。 */
export function drumMeasureStartTicks(score: DrumScore): number[] {
  const starts: number[] = [];
  let cursor = 0;
  for (const measure of score.measures) {
    starts.push(cursor);
    cursor += measure.lengthTicks;
  }
  return starts;
}

/** 网格步长（tick）：16 分音符。 */
export function drumStepTicks(score: DrumScore): number {
  return Math.max(1, Math.round(score.ticksPerQuarter / DRUM_STEPS_PER_QUARTER));
}

/** 全曲鼓击次数。 */
export function drumHitCount(score: DrumScore): number {
  return score.measures.reduce((sum, measure) => sum + measure.notes.length, 0);
}

/** 谱面实际用到的鼓件（按 `DRUM_KINDS` 顺序）。 */
export function drumKindsPresent(score: DrumScore): DrumKind[] {
  const used = new Set<DrumKind>();
  for (const measure of score.measures) for (const note of measure.notes) used.add(note.drum);
  return DRUM_KINDS.filter(kind => used.has(kind));
}

/**
 * 结构化校验：鼓件合法、onset 落在小节内、时值 > 0、力度 0-127、同小节同鼓件同位置不重复。
 *
 * 渲染层拿到脏数据时不会画出越界格子，但也绝不静默修正——错误一律收集后返回。
 */
export function validateDrumScore(score: DrumScore): DrumValidation {
  const errors: string[] = [];
  if (!Number.isFinite(score.bpm) || score.bpm <= 0) errors.push('score bpm must be > 0');
  if (!Number.isInteger(score.ticksPerQuarter) || score.ticksPerQuarter <= 0) {
    errors.push('score ticksPerQuarter must be a positive integer');
  }
  if (score.measures.length === 0) errors.push('drum score has no measures');

  const starts = drumMeasureStartTicks(score);
  score.measures.forEach((measure, measureIndex) => {
    const label = `measure ${measureIndex}`;
    if (!Number.isFinite(measure.lengthTicks) || measure.lengthTicks <= 0) {
      errors.push(`${label}: lengthTicks must be > 0`);
    }
    const start = starts[measureIndex] ?? 0;
    const seen = new Set<string>();
    for (const note of measure.notes) {
      if (!DRUM_KINDS.includes(note.drum)) errors.push(`${label}: note ${note.id} has unknown drum ${note.drum}`);
      if (!Number.isInteger(note.onset) || note.onset < start || note.onset >= start + measure.lengthTicks) {
        errors.push(`${label}: note ${note.id} onset ${note.onset} out of measure`);
      }
      if (!Number.isInteger(note.duration) || note.duration <= 0) {
        errors.push(`${label}: note ${note.id} duration must be a positive integer`);
      }
      if (!Number.isInteger(note.velocity) || note.velocity < 0 || note.velocity > 127) {
        errors.push(`${label}: note ${note.id} velocity ${note.velocity} out of range`);
      }
      const slot = `${note.drum}@${note.onset}`;
      if (seen.has(slot)) errors.push(`${label}: duplicate hit ${slot}`);
      seen.add(slot);
    }
  });
  return { ok: errors.length === 0, errors };
}

/** 新建鼓击的 id：在同一份谱内保持唯一（`d<递增>`）。 */
function nextDrumNoteId(score: DrumScore): string {
  let max = -1;
  for (const measure of score.measures) {
    for (const note of measure.notes) {
      const match = /^d(\d+)$/.exec(note.id);
      if (match) max = Math.max(max, Number(match[1]));
    }
  }
  return `d${max + 1}`;
}

/** 录入口：在某小节某拍位放 / 撤一次鼓击。 */
export interface DrumHitInput {
  /** 目标小节（0-based）。 */
  measureIndex: number;
  drum: DrumKind;
  /** 小节内的 tick 偏移（网格步长的整数倍）。 */
  offset: number;
  /** 时值（tick）；省略 = 一个网格步长。 */
  duration?: number;
  /** 力度；省略 = 100。 */
  velocity?: number;
}

/**
 * 切换一次鼓击，返回**新的** DrumScore（不修改入参，便于 Vue 响应式比较）。
 *
 * 语义：
 *  - 同小节、同鼓件、同位置已经有鼓击 -> 删除它（再点一次 = 撤销）；
 *  - 没有 -> 新建一个 `DrumNote`；
 *  - `offset` 越界 / 非整数时原样返回（由 `validateDrumScore` 报告）。
 */
export function toggleDrumHit(score: DrumScore, input: DrumHitInput): DrumScore {
  const offset = Math.round(input.offset);
  if (offset < 0 || !Number.isInteger(offset)) return score;
  const start = drumMeasureStartTicks(score)[input.measureIndex];
  if (start === undefined) return score;
  const measure = score.measures[input.measureIndex];
  if (!measure || offset >= measure.lengthTicks) return score;
  const onset = start + offset;

  const existing = measure.notes.find(note => note.drum === input.drum && note.onset === onset);
  const notes = existing
    ? measure.notes.filter(note => note !== existing)
    : [
        ...measure.notes,
        {
          id: nextDrumNoteId(score),
          drum: input.drum,
          onset,
          duration: input.duration ?? drumStepTicks(score),
          velocity: input.velocity ?? DEFAULT_DRUM_VELOCITY
        }
      ].sort((a, b) => a.onset - b.onset || DRUM_KINDS.indexOf(a.drum) - DRUM_KINDS.indexOf(b.drum));

  return {
    ...score,
    measures: score.measures.map((item, index) => (index === input.measureIndex ? { ...item, notes } : item))
  };
}

/** 删除全曲任意位置的一次鼓击（返回新对象）。 */
export function removeDrumNote(score: DrumScore, noteId: string): DrumScore {
  return {
    ...score,
    measures: score.measures.map(measure => ({
      ...measure,
      notes: measure.notes.filter(note => note.id !== noteId)
    }))
  };
}

/** 取某小节某鼓件的全部鼓击（按 onset 升序）。 */
export function drumNotesOf(measure: DrumMeasure, drum: DrumKind): DrumNote[] {
  return measure.notes.filter(note => note.drum === drum).sort((a, b) => a.onset - b.onset);
}

/** 一小节的网格格数（4/4 下 = 16）。 */
export function drumStepCount(score: DrumScore, measure: DrumMeasure): number {
  return Math.max(1, Math.round(measure.lengthTicks / drumStepTicks(score)));
}

/** 一份空谱（8 小节 4/4），用于从零录入。 */
export function createEmptyDrumScore(): DrumScore {
  const ticksPerQuarter = 384;
  const bpm = 100;
  const measures: DrumMeasure[] = Array.from({ length: 8 }, (_, index) => ({
    index,
    timeSignature: { num: 4, den: 4 },
    lengthTicks: 4 * ticksPerQuarter,
    notes: []
  }));
  return {
    title: 'Untitled Drum Score',
    bpm,
    ticksPerQuarter,
    totalTicks: measures.length * 4 * ticksPerQuarter,
    measures,
    source: 'createEmptyDrumScore()'
  };
}

/** 谱面规模（编辑器信息条展示用）。 */
export function drumScoreStats(score: DrumScore): { measureCount: number; hitCount: number } {
  return { measureCount: score.measures.length, hitCount: drumHitCount(score) };
}
