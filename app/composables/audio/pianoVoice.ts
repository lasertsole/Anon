/**
 * 单个钢琴音的合成：击弦噪声 + 多泛音 + 力度驱动包络 + 制音器（note-off）。
 *
 * 仍然是全合成（不引入 SoundFont 采样），但比原型的三振荡器多了四件事：
 *  1) 力度（velocity）真正驱动包络峰值与泛音亮度，而不是写死 0.28；
 *  2) 击弦瞬间有噪声成分（hammer noise），不是纯正弦起音；
 *  3) 泛音带轻微非谐性（钢琴弦的固有特性），高音区衰减更快；
 *  4) 断奏（staccato）在时值一半处落制音器，延音线（tied）不受制音影响。
 *
 * 纯函数 + 标准 Web Audio API，Node 侧只需 `pianoEnvelopePeak` / `pianoDamperTime` 即可测试。
 * 传入 `PianoSampler`（Salamander 采样）时优先用采样发声，加载失败自动退回本合成器。
 */

import type { PianoSampler } from './pianoSamples';

/** 一个待发声的钢琴音。 */
export interface PianoNoteSpec {
  /** MIDI 音高。 */
  midi: number;
  /** 力度 0-127。 */
  velocity: number;
  /** 绝对开始时间（AudioContext 时间轴，秒）。 */
  startTime: number;
  /** 发声时长（秒）。 */
  durationSec: number;
  /** 断奏：在 durationSec 的一半处就落制音器。 */
  staccato?: boolean;
  /** 延长记号：尾部不制音，自然衰减。 */
  fermata?: boolean;
  /** 已被延音线合并的音（不再击弦，只延长）。 */
  tied?: boolean;
  /**
   * 延音踏板：制音器被抬起的额外时长（秒）。
   * 0 / 省略 = 不踩踏板。见 `pianoDamperTime()`。
   */
  sustainSec?: number;
}

/** 力度 -> 包络峰值（0..0.5）。 */
export function pianoEnvelopePeak(velocity: number): number {
  const normalized = Math.min(1, Math.max(0, velocity / 127));
  // 指数 1.1 让 p 段的峰值约为 ff 段的一半（听感上的力度差）
  return 0.5 * Math.pow(normalized, 1.1);
}

/** 力度 -> 泛音亮度（力度越大，高次泛音越强）。 */
function brightness(velocity: number): number {
  return 0.25 + 0.75 * Math.min(1, Math.max(0, velocity / 127));
}

/** 音高 -> 自然衰减时间常数（低音更长）。 */
function decayConstant(midi: number): number {
  const seconds = 3.2 * Math.pow(2, -(midi - 48) / 36);
  return Math.min(4.5, Math.max(0.45, seconds));
}

/**
 * 制音（mute）时刻。
 *
 * - 普通音：时值末尾落制音器；
 * - 断奏：时值一半处落（更早、更干）；
 * - 踏板（sustainSec）：制音器被抬起，音延续到踏板释放点 = 时值末尾 + sustainSec；
 * - 延长记号：本来就不落制音器（自然衰减），踏板不改变它。
 */
export function pianoDamperTime(spec: PianoNoteSpec): number {
  const end = spec.staccato ? spec.startTime + spec.durationSec * 0.5 : spec.startTime + spec.durationSec;
  const sustain = Math.max(0, spec.sustainSec ?? 0);
  if (spec.fermata || sustain === 0) return end;
  return end + sustain;
}

/** 踏板音的释放时间常数（比干音长，制音器落下是渐进的）。 */
export function pianoReleaseSec(spec: PianoNoteSpec): number {
  if ((spec.sustainSec ?? 0) > 0) return 0.32;
  return spec.staccato ? 0.09 : 0.22;
}

/** 生成一段白噪声缓冲（击弦噪声用）。 */
function noiseBuffer(ctx: AudioContext, seconds = 0.02): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/**
 * 调度一个钢琴音。
 *
 * @returns 该音用到的所有 AudioNode（调用方可在停止时统一断连）
 */
export function playPianoNote(
  ctx: AudioContext,
  spec: PianoNoteSpec,
  destination: AudioNode = ctx.destination,
  sampler?: PianoSampler,
): AudioNode[] {
  const { midi, velocity, startTime, durationSec } = spec;
  const peak = pianoEnvelopePeak(velocity);
  if (peak <= 0) return [];

  // 采样优先：真实钢琴录音（AudioBuffer），加载失败则继续走下面的合成器
  if (sampler && sampler.ready) {
    const played = sampler.play(midi, startTime, durationSec, velocity, destination, {
      sustainSec: spec.sustainSec,
      staccato: spec.staccato,
    });
    if (played) return [];
  }

  const frequency = 440 * Math.pow(2, (midi - 69) / 12);
  /** 制音时刻：断奏提前落制音，普通音在时值末尾，踩踏板则延后到踏板释放点。 */
  const damperAt = pianoDamperTime(spec);
  const releaseSec = pianoReleaseSec(spec);

  const master = ctx.createGain();
  master.connect(destination);

  // 包络：4ms 起音 -> 击弦后快速回落 -> 自然指数衰减
  const attackLevel = Math.max(peak, 0.0001);
  master.gain.setValueAtTime(0.0001, startTime);
  master.gain.linearRampToValueAtTime(attackLevel, startTime + 0.004);
  master.gain.exponentialRampToValueAtTime(
    Math.max(attackLevel * 0.45, 0.0002),
    startTime + 0.12,
  );
  const tau = decayConstant(midi);
  master.gain.setTargetAtTime(0.0001, startTime + 0.12, tau);
  if (!spec.fermata) {
    if (damperAt > startTime + 0.12) {
      master.gain.setTargetAtTime(0.0001, damperAt, releaseSec);
    }
  }

  const nodes: AudioNode[] = [master];
  const stopAt = Math.max(
    damperAt + (spec.fermata ? Math.min(3, tau * 2) : releaseSec * 6),
    startTime + durationSec + 0.2,
  );

  // 泛音列：1..5 次，带轻微非谐性；高次泛音按力度衰减
  const bright = brightness(velocity);
  const partials = [
    { order: 1, level: 1, type: 'triangle' as OscillatorType },
    { order: 2, level: 0.45 * bright, type: 'sine' as OscillatorType },
    { order: 3, level: 0.22 * bright, type: 'sine' as OscillatorType },
    { order: 4, level: 0.12 * bright, type: 'sine' as OscillatorType },
    { order: 5, level: 0.06 * bright, type: 'sine' as OscillatorType },
  ];

  for (const partial of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = partial.type;
    // 非谐性：真实钢琴弦的第 n 次泛音略高于 n 倍基频
    osc.frequency.value = frequency * partial.order * (1 + 0.0004 * partial.order * partial.order);
    gain.gain.value = partial.level / partials.length;
    osc.connect(gain);
    gain.connect(master);
    osc.start(startTime);
    osc.stop(stopAt);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    nodes.push(osc, gain);
  }

  // 击弦噪声：8ms 白噪声 + 带通，力度越大越明显
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuffer(ctx, 0.02);
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = Math.min(8000, frequency * 3);
  noiseFilter.Q.value = 0.8;
  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(Math.max(0.0001, 0.05 * (velocity / 127)), startTime);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.02);
  noise.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(master);
  noise.start(startTime);
  noise.stop(startTime + 0.03);
  noise.onended = () => {
    noise.disconnect();
    noiseFilter.disconnect();
    noiseGain.disconnect();
  };
  nodes.push(noise, noiseFilter, noiseGain);

  return nodes;
}
