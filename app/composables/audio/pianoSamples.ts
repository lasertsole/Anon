/**
 * 采样音源（Salamander Grand Piano，CC-BY 3.0）。
 *
 * 为什么需要：`pianoVoice.ts` 的振荡器合成能区分力度/断奏/延音，但钢琴的
 * 「击弦 + 共鸣」不是几个正弦波能还原的。这里用真实采样的 mp3 做 AudioBuffer
 * 播放，取「最近的一个采样点 + 变速」覆盖全音域（22 个采样点，1.8 MB）。
 *
 * 采样来自 Tone.js 的公开示例集（Salamander Grand Piano V3 by Alexander Holm），
 * 源地址 https://tonejs.github.io/audio/salamander/ ，授权 CC-BY 3.0，
 * 本地副本在 `public/samples/piano/`。**署名要求见 SOURCES.md。**
 *
 * 设计约束：
 *  - 采样加载失败 / 尚未就绪时**不抛错**：调用方继续用合成音色（绝不静音）；
 *  - 只做「单层采样 + 变速」，不做 round-robin / 多层力度（采样集只有一层）；
 *  - 纯逻辑（最近采样点、播放速率）是不依赖 Web Audio 的函数，Node 可测。
 */

/** 一个采样点。 */
export interface PianoSamplePoint {
  /** 该采样对应的 MIDI 音高。 */
  midi: number;
  /** 运行期 URL（public/ 下的静态文件）。 */
  url: string;
}

/**
 * 22 个采样点（A0 … C6，每 3 个半音一个）。
 * 覆盖本曲 F1(29)–F6(89)：两端各靠变速延伸几个半音。
 */
export const PIANO_SAMPLES: PianoSamplePoint[] = [
  { midi: 21, url: '/samples/piano/A0.mp3' },
  { midi: 24, url: '/samples/piano/C1.mp3' },
  { midi: 27, url: '/samples/piano/Ds1.mp3' },
  { midi: 30, url: '/samples/piano/Fs1.mp3' },
  { midi: 33, url: '/samples/piano/A1.mp3' },
  { midi: 36, url: '/samples/piano/C2.mp3' },
  { midi: 39, url: '/samples/piano/Ds2.mp3' },
  { midi: 42, url: '/samples/piano/Fs2.mp3' },
  { midi: 45, url: '/samples/piano/A2.mp3' },
  { midi: 48, url: '/samples/piano/C3.mp3' },
  { midi: 51, url: '/samples/piano/Ds3.mp3' },
  { midi: 54, url: '/samples/piano/Fs3.mp3' },
  { midi: 57, url: '/samples/piano/A3.mp3' },
  { midi: 60, url: '/samples/piano/C4.mp3' },
  { midi: 63, url: '/samples/piano/Ds4.mp3' },
  { midi: 66, url: '/samples/piano/Fs4.mp3' },
  { midi: 69, url: '/samples/piano/A4.mp3' },
  { midi: 72, url: '/samples/piano/C5.mp3' },
  { midi: 75, url: '/samples/piano/Ds5.mp3' },
  { midi: 78, url: '/samples/piano/Fs5.mp3' },
  { midi: 81, url: '/samples/piano/A5.mp3' },
  { midi: 84, url: '/samples/piano/C6.mp3' },
];

/** 找最近的采样点（半音距离）。纯函数。 */
export function nearestSample(midi: number, points: PianoSamplePoint[] = PIANO_SAMPLES): PianoSamplePoint {
  let best = points[0]!;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const distance = Math.abs(point.midi - midi);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return best;
}

/** 变速播放率：比采样点高 n 个半音就快 2^(n/12)。纯函数。 */
export function samplePlaybackRate(midi: number, sampleMidi: number): number {
  return Math.pow(2, (midi - sampleMidi) / 12);
}

/** 采样器的运行期接口。 */
export interface PianoSampler {
  /** 全部采样解码完成（未完成时调用方用合成音色）。 */
  readonly ready: boolean;
  /** 已成功解码的采样数（诊断 / 测试用）。 */
  readonly loadedCount: number;
  /** 播一个音；返回 true 表示这次由采样发声。 */
  play(
    midi: number,
    whenSec: number,
    durationSec: number,
    velocity: number,
    destination: AudioNode,
    options?: { sustainSec?: number; staccato?: boolean },
  ): boolean;
  /** 释放全部 buffer。 */
  dispose(): void;
}

/** 采样增益：与合成音色的力度曲线保持一致（0..0.5）。 */
function peakOf(velocity: number): number {
  const normalized = Math.min(1, Math.max(0, velocity / 127));
  return 0.5 * Math.pow(normalized, 1.1);
}

/**
 * 创建采样器：并发 fetch + decodeAudioData，任何一个失败都不影响其它。
 *
 * 返回的 sampler 在 `ready` 为 false 时 `play()` 直接返回 false，
 * 调用方据此退回合成音色。
 */
export async function createPianoSampler(
  ctx: BaseAudioContext,
  options: { fetchImpl?: typeof fetch; concurrency?: number } = {},
): Promise<PianoSampler> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch?.bind(globalThis);
  const buffers = new Map<number, AudioBuffer>();
  let disposed = false;

  if (fetchImpl) {
    const loadOne = async (point: PianoSamplePoint): Promise<void> => {
      try {
        const response = await fetchImpl(point.url);
        if (!response.ok) return;
        const bytes = await response.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes);
        if (!disposed) buffers.set(point.midi, buffer);
      } catch {
        // 单个采样失败就跳过：还有合成音色兜底
      }
    };
    await Promise.all(PIANO_SAMPLES.map((point) => loadOne(point)));
  }

  return {
    get ready(): boolean {
      return buffers.size > 0;
    },
    get loadedCount(): number {
      return buffers.size;
    },
    play(midi, whenSec, durationSec, velocity, destination, playOptions = {}): boolean {
      const point = nearestSample(midi);
      const buffer = buffers.get(point.midi);
      if (!buffer) return false;
      if (disposed) return false;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      // 钢弦采样是「一段时间」的录音，变速会同时改变音色亮度，这是单层采样的固有妥协
      source.playbackRate.value = samplePlaybackRate(midi, point.midi);

      const gain = ctx.createGain();
      const peak = Math.max(0.0001, peakOf(velocity));
      const sustain = Math.max(0, playOptions.sustainSec ?? 0);
      const damperAt = playOptions.staccato ? whenSec + durationSec * 0.5 : whenSec + durationSec + sustain;

      gain.gain.setValueAtTime(0.0001, whenSec);
      gain.gain.linearRampToValueAtTime(peak, whenSec + 0.004);
      gain.gain.setTargetAtTime(Math.max(peak * 0.55, 0.0002), whenSec + 0.02, 0.35);
      gain.gain.setTargetAtTime(0.0001, Math.max(whenSec + 0.05, damperAt), 0.28);

      source.connect(gain);
      gain.connect(destination);
      source.start(whenSec);
      const stopAt = Math.max(whenSec + 0.2, damperAt + 1.6);
      try {
        source.stop(stopAt);
      } catch {
        // 已停止时忽略
      }
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
      };
      return true;
    },
    dispose(): void {
      disposed = true;
      buffers.clear();
    },
  };
}
