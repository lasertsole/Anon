/**
 * 架子鼓的合成音色（零采样依赖，只用 Tone 的振荡器 / 噪声源现场合成）。
 *
 * 为什么不用采样：鼓采样要么体积大（多力度层），要么版权/来源复杂；MVP 先保证
 * 「点一下能听到对应的鼓」，音色偏电子可接受（取舍见 `TODO/release-blockers.md` 第 9 项）。
 *
 * 节点编制（共 4 个声部，常驻、按需重建，`dispose()` 一次释放）：
 *  - `membrane`：正弦 + 快速音高下坠，负责 kick / tom1 / tom2 / floor（按音高区分桶鼓）；
 *  - `snare`   ：白噪声 + bandpass，短衰减；
 *  - `hihat`   ：白噪声 + highpass，极短衰减；
 *  - `cymbal`  ：白噪声 + 更高 highpass，长衰减，负责 ride / crash。
 *
 * 本模块只被 `useTonePreview` 在浏览器里调用（需要真实 AudioContext）；
 * `drumVoiceFamilyOf()` 是纯函数，Node 测试可以直接断言「哪件鼓走哪个声部」。
 */
import { DRUM_MIDI, type DrumKind } from '../drum/drumModel.ts';
import type { ToneModule } from './toneClient.ts';

/** 鼓声部家族：膜鸣（有音高感）或噪声（无音高）。 */
export type DrumVoiceFamily = 'membrane' | 'noise';

/** 鼓件 -> 声部家族（纯函数，测试可断言映射不漂移）。 */
export function drumVoiceFamilyOf(drum: DrumKind): DrumVoiceFamily {
  return drum === 'kick' || drum === 'tom1' || drum === 'tom2' || drum === 'floor' ? 'membrane' : 'noise';
}

/** 一套常驻鼓声部。 */
export interface DrumKit {
  /** 按通用 MIDI 打击编号触发一次；`time` 省略 = 立即发声。 */
  trigger(midi: number, time?: number, velocity?: number): void;
  /** 释放所有仍在响的声部。 */
  releaseAll(): void;
  /** 释放全部 Tone 节点。 */
  dispose(): void;
}

type ToneMembraneSynth = InstanceType<ToneModule['MembraneSynth']>;
type ToneNoiseSynth = InstanceType<ToneModule['NoiseSynth']>;
type ToneFilter = InstanceType<ToneModule['Filter']>;

/** 创建一个常驻鼓组（调用方负责 `dispose()`）。 */
export function createDrumKit(Tone: ToneModule): DrumKit {
  const membrane: ToneMembraneSynth = new Tone.MembraneSynth({
    pitchDecay: 0.02,
    octaves: 6,
    oscillator: { type: 'sine' },
    envelope: { attack: 0.001, decay: 0.3, sustain: 0, release: 0.08 }
  });
  membrane.volume.value = -7;
  membrane.toDestination();

  /** 造一条「噪声源 -> 滤波 -> 输出」的声部。 */
  function makeNoise(frequency: number, filterType: 'bandpass' | 'highpass', volume: number, decay: number) {
    const noise: ToneNoiseSynth = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay, sustain: 0, release: 0.02 }
    });
    const filter: ToneFilter = new Tone.Filter(frequency, filterType);
    noise.connect(filter);
    filter.toDestination();
    noise.volume.value = volume;
    return { noise, filter };
  }

  const snare = makeNoise(1800, 'bandpass', -10, 0.14);
  const hihat = makeNoise(7000, 'highpass', -18, 0.04);
  const cymbal = makeNoise(5000, 'highpass', -20, 0.9);

  const disposables = [membrane, snare.noise, snare.filter, hihat.noise, hihat.filter, cymbal.noise, cymbal.filter];

  return {
    trigger(midi: number, time?: number, velocity = 0.8): void {
      const at = time as Parameters<ToneMembraneSynth['triggerAttackRelease']>[2];
      switch (midi) {
        case DRUM_MIDI.kick:
          membrane.triggerAttackRelease('C1', 0.35, at, velocity);
          return;
        case DRUM_MIDI.snare:
          snare.noise.triggerAttackRelease(0.14, at, velocity * 0.9);
          return;
        case DRUM_MIDI.hihat:
          hihat.noise.triggerAttackRelease(0.035, at, velocity * 0.6);
          return;
        case DRUM_MIDI.tom1:
          membrane.triggerAttackRelease('A2', 0.22, at, velocity);
          return;
        case DRUM_MIDI.tom2:
          membrane.triggerAttackRelease('E2', 0.24, at, velocity);
          return;
        case DRUM_MIDI.floor:
          membrane.triggerAttackRelease('G1', 0.3, at, velocity);
          return;
        case DRUM_MIDI.ride:
          cymbal.noise.triggerAttackRelease(0.6, at, velocity * 0.5);
          return;
        case DRUM_MIDI.crash:
          cymbal.noise.triggerAttackRelease(0.9, at, velocity * 0.6);
          return;
        default:
          // 未知 key：当作中音桶鼓，保证「有声音」而不是静默
          membrane.triggerAttackRelease('C2', 0.2, at, velocity);
      }
    },
    releaseAll(): void {
      for (const node of [membrane, snare.noise, hihat.noise, cymbal.noise]) {
        try {
          node.triggerRelease();
        } catch {
          // 声部已经自然衰减完时忽略
        }
      }
    },
    dispose(): void {
      for (const node of disposables) {
        try {
          node.dispose();
        } catch {
          // 上下文已关闭时忽略
        }
      }
    }
  };
}
