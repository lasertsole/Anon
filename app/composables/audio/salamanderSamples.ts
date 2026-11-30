/**
 * Salamander Grand Piano 采样表（Tone `Sampler` 的输入）。
 *
 * 采样来自 Tone.js 官方示例集（Salamander Grand Piano V3 by Alexander Holm，
 * CC-BY 3.0），本地副本在 `public/samples/piano/`，**署名要求见 SOURCES.md**。
 *
 * 与旧 `pianoSamples.ts` 的区别：旧模块自己 fetch + decode + 取最近采样点 +
 * 改 playbackRate；现在这些全部交给 Tone `Sampler`（传采样表即可，缺的音由
 * Tone 自动变调补齐）。本文件因此是**纯数据 + 纯函数**，不碰 Web Audio，
 * 可以在 Node 里断言「采样表覆盖全曲音域、磁盘上确实是 mp3」。
 */

/** 一个采样点：MIDI 音高 + Tone 认的音名 + public 下的文件名。 */
export interface SalamanderSample {
  /** 该采样对应的 MIDI 音高。 */
  midi: number;
  /** Tone/Web Audio 用的音名（升号写法，如 `D#1`）。 */
  note: string;
  /** public/samples/piano 下的文件名（保留原采样集的 `Ds1` 拼写）。 */
  file: string;
}

/**
 * 22 个采样点（A0 … C6，每 3 个半音一个）。
 * 覆盖本曲 F1(29)–F6(89)：两端各靠 Tone 的变调延伸几个半音。
 */
export const SALAMANDER_SAMPLES: SalamanderSample[] = [
  { midi: 21, note: 'A0', file: 'A0.mp3' },
  { midi: 24, note: 'C1', file: 'C1.mp3' },
  { midi: 27, note: 'D#1', file: 'Ds1.mp3' },
  { midi: 30, note: 'F#1', file: 'Fs1.mp3' },
  { midi: 33, note: 'A1', file: 'A1.mp3' },
  { midi: 36, note: 'C2', file: 'C2.mp3' },
  { midi: 39, note: 'D#2', file: 'Ds2.mp3' },
  { midi: 42, note: 'F#2', file: 'Fs2.mp3' },
  { midi: 45, note: 'A2', file: 'A2.mp3' },
  { midi: 48, note: 'C3', file: 'C3.mp3' },
  { midi: 51, note: 'D#3', file: 'Ds3.mp3' },
  { midi: 54, note: 'F#3', file: 'Fs3.mp3' },
  { midi: 57, note: 'A3', file: 'A3.mp3' },
  { midi: 60, note: 'C4', file: 'C4.mp3' },
  { midi: 63, note: 'D#4', file: 'Ds4.mp3' },
  { midi: 66, note: 'F#4', file: 'Fs4.mp3' },
  { midi: 69, note: 'A4', file: 'A4.mp3' },
  { midi: 72, note: 'C5', file: 'C5.mp3' },
  { midi: 75, note: 'D#5', file: 'Ds5.mp3' },
  { midi: 78, note: 'F#5', file: 'Fs5.mp3' },
  { midi: 81, note: 'A5', file: 'A5.mp3' },
  { midi: 84, note: 'C6', file: 'C6.mp3' },
];

/** 采样集在 public 下的目录（Tone `baseUrl`）。 */
export const SALAMANDER_BASE_URL = '/samples/piano/';

/** 采样表转成 Tone `Sampler` 的 `urls`（音名 -> 文件名）。 */
export function samplerUrls(samples: SalamanderSample[] = SALAMANDER_SAMPLES): Record<string, string> {
  return Object.fromEntries(samples.map((sample) => [sample.note, sample.file]));
}

/** 采样表覆盖的 MIDI 区间（含端点）。 */
export function sampleRange(samples: SalamanderSample[] = SALAMANDER_SAMPLES): { min: number; max: number } {
  const midis = samples.map((sample) => sample.midi);
  return { min: Math.min(...midis), max: Math.max(...midis) };
}
