/**
 * 「听来的 MIDI」导入策略：音频转谱拿回的是**演奏型**数据，原样记谱必然乱。
 *
 * 为什么必须单独一层：
 *  - 转谱模型输出的是它「听到」的音符起点/时长（例如 307 / 623 tick 这种演奏值），
 *    没有网格概念。直接导入会让一小节被拆成两三个声部，符干方向交错、连音线堆叠，
 *    看上去就是「音符挤在一起」；
 *  - 演奏型数据还有连奏压尾（前一个音没松手，后一个音就起了），导入器会把这种重叠
 *    当成另一个声部，同样糊成一团。
 *
 * 所以这里先按谱面网格量化（1/16，网格跟着 MIDI 自己的 PPQ 走），再把重叠的音尾
 * 剪到下一个音的起点。这与 `scripts/build-fate-melody.mjs` 生成谱库文件时的取舍一致
 * （那里写死 `gridTicks: 240, monophonic: true`，因为源 MIDI 的 PPQ 是 960）。
 *
 * 和弦不会被剪：`monophonic` 只在「同起点 / 后一个音起点更晚」时收尾，同起点的和弦
 * 各音互不影响，所以钢琴和弦照样保留。
 */
import { importMidi, type MidiImportOptions, type MidiQuantizeOptions } from './midiImporter.ts';
import type { Score } from '../scoreModel.ts';

/** MIDI 头读不出 PPQ 时的兜底值（绝大多数 SMF 是 480）。 */
export const FALLBACK_TICKS_PER_QUARTER = 480;

/** 量化网格 = 四分音符的 1/4（即 1/16）：够收住演奏抖动，又不会把三连音拍平。 */
export const GRID_DIVISIONS = 4;

/** 读 SMF 头里的 ticks-per-quarter；不是合法 MIDI 时给兜底值。 */
export function midiTicksPerQuarter(bytes: Uint8Array): number {
  if (bytes.length < 14) return FALLBACK_TICKS_PER_QUARTER;
  const isMidi = bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64;
  if (!isMidi) return FALLBACK_TICKS_PER_QUARTER;
  const ppq = ((bytes[12] ?? 0) << 8) | (bytes[13] ?? 0);
  return ppq > 0 ? ppq : FALLBACK_TICKS_PER_QUARTER;
}

/** 量化网格（tick）：PPQ 的 1/4。 */
export function gridTicksFor(bytes: Uint8Array): number {
  return Math.max(1, Math.round(midiTicksPerQuarter(bytes) / GRID_DIVISIONS));
}

/** 数一份谱里真正的音符（和弦按音高个数算），用于断言「清理不吃音符」。 */
export function countNotes(score: Pick<Score, 'parts'>): number {
  let total = 0;
  for (const part of score.parts) {
    for (const measure of part.measures) {
      for (const voice of measure.events) {
        for (const event of voice) {
          if (event.kind === 'note') total += event.pitches.length;
        }
      }
    }
  }
  return total;
}

export interface TranscribedImportOptions extends Omit<MidiImportOptions, 'quantize'> {
  /** 关掉连奏清理（想保留原演奏的延音时用）。默认开。 */
  keepSustain?: boolean;
  /** 覆盖量化网格（tick）；默认 PPQ/4。 */
  gridTicks?: number;
}

export interface TranscribedImportResult {
  score: Score;
  /** 实际使用的量化网格（tick）。 */
  gridTicks: number;
  /** 量化后真正落在谱面上的音符数（和弦按音高个数算）。 */
  noteCount: number;
  /** 实际使用的调号（五度圈位置）：0 = 没有调号 / 推断不出。 */
  keySignature: number;
}

/**
 * 把转谱得到的 MIDI 导入成可记谱的 Score。
 *
 * 与手动「导入 MIDI」的区别只在于**先按演奏型数据收拾一遍**：
 *  - 量化：1/16 网格，网格跟着 MIDI 自己的 PPQ 走；
 *  - 连奏清理：把压住下一个音起点的音尾剪掉，免得一小节被拆成两个声部；
 *  - 调号：转谱模型不写调号元事件，按 C 大调记谱会让每个黑键都挂一个 ♯，
 *    所以这里按音级分布推断调号（详见 {@link detectKeySignature}）。
 */
export function importTranscribedMidi(
  bytes: Uint8Array,
  options: TranscribedImportOptions = {}
): TranscribedImportResult {
  const { keepSustain = false, gridTicks, ...rest } = options;
  const grid = gridTicks ?? gridTicksFor(bytes);
  const quantize: MidiQuantizeOptions = { gridTicks: grid, monophonic: !keepSustain };
  const base: MidiImportOptions = { ...rest, quantize };

  const first = importMidi(bytes, base);
  const noteCount = countNotes(first.score);
  // MIDI 自己写了调号（或调用方指定了）就尊重它，别自作聪明。
  const declared = rest.keySignature ?? first.score.parts[0]?.measures[0]?.keySignature ?? 0;
  if (declared !== 0) {
    return { score: first.score, gridTicks: grid, noteCount, keySignature: declared };
  }

  const detected = detectKeySignature(first.score);
  if (detected === 0) {
    return { score: first.score, gridTicks: grid, noteCount, keySignature: 0 };
  }

  const second = importMidi(bytes, { ...base, keySignature: detected });
  return { score: second.score, gridTicks: grid, noteCount: countNotes(second.score), keySignature: detected };
}

/**
 * 大调 / 小调的调性轮廓（Krumhansl–Schmuckler），下标 = 相对主音的音级。
 *
 * 用途很窄：转谱出来的 MIDI 没有调号，只能用「哪些音级唱得久」去猜最可能的调。
 */
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** 大调主音的音级 → 五度圈位置（C=0 / G=1 … / Ab=-4 / Eb=-3）。 */
const MAJOR_FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
/** 小调主音的音级 → 五度圈位置（a=0 / e=1 … / f=-4 / c=-3）。 */
const MINOR_FIFTHS = [-3, 4, -1, 6, 1, -4, 3, -2, 5, 0, -5, 2];

/** 音级时长直方图（按音符时值加权，和弦里每个音都算一份；时值单位是四分音符）。 */
export function pitchClassWeights(score: Pick<Score, 'parts'>): number[] {
  const weights = new Array<number>(12).fill(0);
  for (const part of score.parts) {
    for (const measure of part.measures) {
      for (const voice of measure.events) {
        for (const event of voice) {
          if (event.kind !== 'note') continue;
          const quarters = event.duration.num / event.duration.den;
          if (!(quarters > 0)) continue;
          for (const pitch of event.pitches) {
            const pc = ((pitch.midi % 12) + 12) % 12;
            weights[pc] = (weights[pc] ?? 0) + quarters;
          }
        }
      }
    }
  }
  return weights;
}

/** 皮尔逊相关系数（两串等长数组）；全零输入返回 -1，避免除零。 */
function correlation(a: number[], b: number[]): number {
  const n = a.length;
  const meanA = a.reduce((sum, value) => sum + value, 0) / n;
  const meanB = b.reduce((sum, value) => sum + value, 0) / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = (a[i] ?? 0) - meanA;
    const db = (b[i] ?? 0) - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  if (denA === 0 || denB === 0) return -1;
  return num / Math.sqrt(denA * denB);
}

/** 把轮廓按主音旋转，让下标 0 对应当前候选主音（音级 i 对应主音上方 i 个半音）。 */
function rotate(profile: number[], tonic: number): number[] {
  return profile.map((_, i) => profile[(((i - tonic) % 12) + 12) % 12] ?? 0);
}

/**
 * 从谱面音级分布推断调号（返回五度圈位置，C 大调/a 小调 = 0）。
 *
 * 音级权重按「时值」累加而不是按「音数」：主音与属音通常占的时间最长，
 * 一串快速经过音不该把调性带跑。24 个候选（12 大调 + 12 小调）里取相关度最高者。
 */
export function detectKeySignature(score: Pick<Score, 'parts'>): number {
  const weights = pitchClassWeights(score);
  if (weights.every(value => value === 0)) return 0;

  let best = { fifths: 0, score: -Infinity };
  for (let tonic = 0; tonic < 12; tonic += 1) {
    const major = correlation(weights, rotate(MAJOR_PROFILE, tonic));
    if (major > best.score) best = { fifths: MAJOR_FIFTHS[tonic] ?? 0, score: major };
    const minor = correlation(weights, rotate(MINOR_PROFILE, tonic));
    if (minor > best.score) best = { fifths: MINOR_FIFTHS[tonic] ?? 0, score: minor };
  }
  return best.fifths;
}
