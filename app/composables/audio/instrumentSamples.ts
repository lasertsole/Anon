/**
 * 吉他 / 贝斯的采样表（Tone `Sampler` 的输入）。
 *
 * 采样来自 `nbrosowsky/tonejs-instruments`（CC-BY 3.0），本地副本在
 * `public/samples/guitar/` 与 `public/samples/bass/`，署名见各自 README.md。
 * 这里只做「文件名 -> Tone 音名」的纯转换，不碰 Web Audio，Node 可直接测试。
 *
 * 采样集用 `s` 表示升号（`As2` = A#2），Tone 认 `#`，转换只在边界做一次。
 */
export const GUITAR_BASE_URL = '/samples/guitar/';
export const BASS_BASE_URL = '/samples/bass/';

/** `guitar-acoustic` 的 37 个 mp3（A2–D5）。 */
export const GUITAR_SAMPLE_FILES: readonly string[] = [
  'A2.mp3',
  'A3.mp3',
  'A4.mp3',
  'As2.mp3',
  'As3.mp3',
  'As4.mp3',
  'B2.mp3',
  'B3.mp3',
  'B4.mp3',
  'C3.mp3',
  'C4.mp3',
  'C5.mp3',
  'Cs3.mp3',
  'Cs4.mp3',
  'Cs5.mp3',
  'D2.mp3',
  'D3.mp3',
  'D4.mp3',
  'D5.mp3',
  'Ds2.mp3',
  'Ds3.mp3',
  'Ds4.mp3',
  'E2.mp3',
  'E3.mp3',
  'E4.mp3',
  'F2.mp3',
  'F3.mp3',
  'F4.mp3',
  'Fs2.mp3',
  'Fs3.mp3',
  'Fs4.mp3',
  'G2.mp3',
  'G3.mp3',
  'G4.mp3',
  'Gs2.mp3',
  'Gs3.mp3',
  'Gs4.mp3'
];

/** `bass-electric` 的 17 个 mp3（A#1–C#5）。 */
export const BASS_SAMPLE_FILES: readonly string[] = [
  'As1.mp3',
  'As2.mp3',
  'As3.mp3',
  'As4.mp3',
  'Cs1.mp3',
  'Cs2.mp3',
  'Cs3.mp3',
  'Cs4.mp3',
  'Cs5.mp3',
  'E1.mp3',
  'E2.mp3',
  'E3.mp3',
  'E4.mp3',
  'G1.mp3',
  'G2.mp3',
  'G3.mp3',
  'G4.mp3'
];

/** 鼓组一次性采样名 -> 本地文件名（GM 打击乐 key 到 Kit 件的映射在 drumVoices）。 */
export const DRUM_SAMPLE_FILES: Record<string, string> = {
  kick: 'kick.mp3',
  snare: 'snare.mp3',
  hihat: 'hihat.mp3',
  tom1: 'tom1.mp3',
  tom2: 'tom2.mp3',
  floor: 'tom3.mp3',
  ride: 'ride.mp3',
  crash: 'crash.mp3'
};

export const DRUM_BASE_URL = '/samples/drums/';

/** 采样集文件名（`As2.mp3`）转成 Tone 音名（`A#2`）。 */
export function toneNoteOf(file: string): string {
  return file.replace(/\.mp3$/i, '').replace(/s(?=\d)/g, '#');
}

/** Tone `Sampler` 的 `urls`：音名 -> 文件名。 */
export function instrumentSamplerUrls(files: readonly string[]): Record<string, string> {
  return Object.fromEntries(files.map(file => [toneNoteOf(file), file]));
}

/** Tone `Players` 的 `urls`：鼓件名 -> 本地文件名。 */
export function drumPlayerUrls(): Record<string, string> {
  return { ...DRUM_SAMPLE_FILES };
}
