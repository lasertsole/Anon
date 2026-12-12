/**
 * 架子鼓音色：优先用原声鼓采样（`Tone.Players`），采样不可用时回退到纯合成鼓。
 *
 * 采样来自 Tone.js 官方 `drum-samples/acoustic-kit` 与 Berkeley 镲片，
 * 本地副本在 `public/samples/drums/`，署名见该目录 README.md。
 * 合成兜底保留，避免离线包缺文件或浏览器拒绝解码时静音。
 *
 * 节点编制（合成兜底，共 4 个声部）：
 *  - `membrane`：正弦 + 快速音高下坠，负责 kick / tom1 / tom2 / floor；
 *  - `snare`   ：白噪声 + bandpass，短衰减；
 *  - `hihat`   ：白噪声 + highpass，极短衰减；
 *  - `cymbal`  ：白噪声 + 更高 highpass，长衰减，负责 ride / crash。
 *
 * `drumVoiceFamilyOf()` / `drumNameOfMidi()` 是纯函数，Node 测试可直接断言映射不漂移。
 */
import { DRUM_MIDI, type DrumKind } from '../drum/drumModel.ts';
import { DRUM_BASE_URL, drumPlayerUrls } from './instrumentSamples.ts';
import type { ToneModule } from './toneClient.ts';

/** 鼓声部家族：膜鸣（有音高感）或噪声（无音高）。 */
export type DrumVoiceFamily = 'membrane' | 'noise';

/** 鼓件 -> 声部家族（纯函数，测试可断言映射不漂移）。 */
export function drumVoiceFamilyOf(drum: DrumKind): DrumVoiceFamily {
  return drum === 'kick' || drum === 'tom1' || drum === 'tom2' || drum === 'floor' ? 'membrane' : 'noise';
}

/** GM 打击乐派发 key -> 采样名（纯函数，未登记的 key 返回 null）。 */
export function drumNameOfMidi(midi: number): string | null {
  switch (midi) {
    case DRUM_MIDI.kick:
      return 'kick';
    case DRUM_MIDI.snare:
      return 'snare';
    case DRUM_MIDI.hihat:
      return 'hihat';
    case DRUM_MIDI.tom1:
      return 'tom1';
    case DRUM_MIDI.tom2:
      return 'tom2';
    case DRUM_MIDI.floor:
      return 'floor';
    case DRUM_MIDI.ride:
      return 'ride';
    case DRUM_MIDI.crash:
      return 'crash';
    default:
      return null;
  }
}

/** 一套常驻鼓声部。 */
export interface DrumKit {
  /** 是否成功加载原声采样（false = 合成兜底）。 */
  readonly sampled: boolean;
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
type TonePlayers = InstanceType<ToneModule['Players']>;
type TonePlayer = ReturnType<TonePlayers['player']>;

/** 创建纯合成鼓组（采样不可用时的兜底）。 */
function createSynthDrumKit(Tone: ToneModule): DrumKit {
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
    sampled: false,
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

/** 加载鼓采样；失败时返回 null，让调用方使用合成兜底（绝不静音）。 */
async function loadDrumPlayers(Tone: ToneModule): Promise<TonePlayers | null> {
  let created: TonePlayers | null = null;
  try {
    return await new Promise<TonePlayers>((resolve, reject) => {
      const players: TonePlayers = new Tone.Players(drumPlayerUrls(), {
        baseUrl: DRUM_BASE_URL,
        onload: () => resolve(players),
        onerror: (error: Error) => reject(error)
      });
      created = players;
      // 缓存命中时 onload 可能已经同步触发
      if (players.loaded) resolve(players);
    });
  } catch {
    try {
      created?.dispose();
    } catch {
      // 上下文已关闭时忽略
    }
    return null;
  }
}

/** 创建鼓组（先尝试采样，失败回退合成；调用方负责 `dispose()`）。 */
export async function createDrumKit(Tone: ToneModule): Promise<DrumKit> {
  const fallback = createSynthDrumKit(Tone);
  const players = await loadDrumPlayers(Tone);
  if (!players) return fallback;
  players.toDestination();

  return {
    sampled: true,
    trigger(midi: number, time?: number, velocity = 0.8): void {
      const name = drumNameOfMidi(midi);
      if (!name || !players.has(name)) {
        fallback.trigger(midi, time, velocity);
        return;
      }
      try {
        const player: TonePlayer = players.player(name);
        // Players 的 start 没有 velocity 参数，用 player 自身音量表达力度
        player.volume.value = 20 * Math.log10(Math.max(0.05, Math.min(1, velocity)));
        player.start(time as Parameters<TonePlayer['start']>[0]);
      } catch {
        // 单个采样触发失败不影响整段（例如上下文被系统挂起）
        fallback.trigger(midi, time, velocity);
      }
    },
    releaseAll(): void {
      try {
        players.stop();
      } catch {
        // 上下文已关闭时忽略
      }
      fallback.releaseAll();
    },
    dispose(): void {
      try {
        players.dispose();
      } catch {
        // 上下文已关闭时忽略
      }
      fallback.dispose();
    }
  };
}
