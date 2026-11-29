/**
 * 音高拼写：MIDI 音高 -> 「画在五线谱第几条线/间上」+「要不要画升降还原号」。
 *
 * MIDI 只给绝对音高（半音），不给拼写（C# / Db 同音）。谱面要画对位置就必须选一种
 * 拼写，这里按调号决定：调号里有降号的音级优先写成降号，其余黑键在本曲（c 小调）
 * 按「升高的一级 / 四级」写成升号（cis、fis），这与 .ly 源文件的写法一致。
 * 纯函数、无 Vue 依赖，可被 Node 直接 import。
 */
import type { Accidental } from './scoreModel.ts';

/** 音级字母（0=C … 6=B）。 */
export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;

/** 每个字母的自然音高（相对一个八度的半音数）。 */
export const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];

/** 升号出现顺序：F C G D A E B。 */
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6];

/** 降号出现顺序：B E A D G C F。 */
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];

/** 一个音高的谱面拼写。 */
export interface Spelling {
  /** 音级（0=C … 6=B）。 */
  letter: number;
  /** 变化音：-1 降、0 还原、+1 升。 */
  alter: number;
  /** 八度（C4 = 中央 C 所在八度）。 */
  octave: number;
}

/** 调号（五度圈位置）对某个音级的固有变化音。 */
export function keySignatureAlter(letter: number, fifths: number): number {
  if (fifths > 0) return SHARP_ORDER.slice(0, Math.min(7, fifths)).includes(letter) ? 1 : 0;
  if (fifths < 0) return FLAT_ORDER.slice(0, Math.min(7, -fifths)).includes(letter) ? -1 : 0;
  return 0;
}

/** 拼写 -> 自然音高（去掉变化音后的 midi）。 */
export function naturalMidiOf(letter: number, octave: number): number {
  return (octave + 1) * 12 + LETTER_PC[letter]!;
}

/** 拼写 -> midi。 */
export function midiOfSpelling(spelling: Spelling): number {
  return naturalMidiOf(spelling.letter, spelling.octave) + spelling.alter;
}

/**
 * 给出某个 midi 在本调号下的默认拼写（不考虑小节内临时记号）。
 *
 * 规则：黑键有两种拼写，优先选「与调号一致的写法」；调号里都没写的黑键，
 * 在降号调里把 1 / 6 号音级写成升号（升高的一级、四级，c 小调里就是 cis / fis），
 * 其余写成降号；升号调反之。
 */
export function spellPitch(midi: number, fifths: number): Spelling {
  const pc = ((midi % 12) + 12) % 12;
  const naturalLetter = LETTER_PC.indexOf(pc);
  if (naturalLetter >= 0) {
    const octave = Math.floor(midi / 12) - 1;
    return { letter: naturalLetter, alter: 0, octave };
  }

  // 黑键：取下方字母 +1 与上方字母 -1 两种候选
  const lowerPc = pc - 1;
  const upperPc = pc + 1;
  const lowerLetter = LETTER_PC.indexOf(lowerPc);
  const upperLetter = LETTER_PC.indexOf(upperPc);
  const candidates: Array<{ letter: number; alter: number }> = [];
  if (lowerLetter >= 0) candidates.push({ letter: lowerLetter, alter: 1 });
  if (upperLetter >= 0) candidates.push({ letter: upperLetter, alter: -1 });

  // 1) 与调号固有变化音一致者优先
  for (const candidate of candidates) {
    if (keySignatureAlter(candidate.letter, fifths) === candidate.alter) {
      return finish(candidate.letter, candidate.alter, midi);
    }
  }
  // 2) 降号调：1 / 6 号音级（cis / fis）写成升号，其余降号；升号调反之
  const preferSharp = fifths < 0 ? pc === 1 || pc === 6 : true;
  const chosen = candidates.find((candidate) => (preferSharp ? candidate.alter === 1 : candidate.alter === -1)) ?? candidates[0]!;
  return finish(chosen.letter, chosen.alter, midi);
}

/** 由字母/变化音反推八度。 */
function finish(letter: number, alter: number, midi: number): Spelling {
  const natural = midi - alter;
  const octave = Math.floor(natural / 12) - 1;
  return { letter, alter, octave };
}

/** 拼写 -> 全音阶序号（用于算五线谱上的位置）。 */
export function diatonicIndex(spelling: Spelling): number {
  return spelling.octave * 7 + spelling.letter;
}

/** 变化音 -> 谱面符号。 */
export function accidentalOf(alter: number): Accidental | undefined {
  if (alter === 1) return 'sharp';
  if (alter === -1) return 'flat';
  if (alter === 2) return 'double-sharp';
  if (alter === -2) return 'double-flat';
  return undefined;
}

/** 谱面符号 -> 变化音。 */
export function alterOf(accidental: Accidental | undefined): number {
  switch (accidental) {
    case 'sharp':
      return 1;
    case 'flat':
      return -1;
    case 'double-sharp':
      return 2;
    case 'double-flat':
      return -2;
    default:
      return 0;
  }
}
