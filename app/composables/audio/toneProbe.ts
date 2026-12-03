/**
 * Tone.js 在 webview 里的可用性探针（P1 只记录，不修）。
 *
 * 为什么需要它：`BitCrusher` / `Freeverb` / `PitchShift` / `FeedbackCombFilter`
 * 这些 Tone 效果跑在 **AudioWorklet**（JS 逐样本）上。AudioWorklet 在一般浏览器
 * 里可用，但 Tauri 的 webview（Windows: WebView2/Chromium，Linux: WebKitGTK，
 * macOS: WKWebView）版本差异大，`SharedArrayBuffer` 还需要 COOP/COEP 头。
 * P5 要做效果器，得先知道这块地基哪几块砖是实的。
 *
 * 本模块只做「构造 + 接线 + 触发 + 观察异常」的烟测，不判断音质。
 * 结果通过 `runToneProbe()` 返回，页面上以 JSON 呈现（`/tone-probe`）。
 */

import type { ToneAudioNode } from 'tone';
import { loadTone, type ToneModule } from './toneClient';

/** 单条能力的探测结果。 */
export interface ProbeItem {
  name: string;
  ok: boolean;
  /** 失败原因 / 备注。 */
  detail: string;
  /** 耗时（毫秒）。 */
  ms: number;
}

/**
 * `window.__ANON_TONE_PLAYBACK__()` 返回的播放诊断快照。
 *
 * 字段全部可选：探针只读它关心的几个，且该全局钩子由 `useTonePlayback`
 * 提供，形状可能随版本变化——缺字段时按「未提供」处理，不抛错。
 */
export interface PlaybackDiagnostics {
  isPlaying?: boolean;
  positionSec?: number;
  triggeredNotes?: number;
  [key: string]: unknown;
}

/** 真实播放链路烟测的结果（`ToneProbeReport.playback`）。 */
export interface PlaybackProbeResult {
  /** 3 秒内位置推进且触发了音符。 */
  ok: boolean;
  /** 第 1–8 小节的播放计划摘要。 */
  plan?: { notes: number; durationSec: number; measures: number };
  /** 播放 3 秒后的诊断快照（钩子不存在时为 null）。 */
  diag?: PlaybackDiagnostics | null;
  /** 可选的全曲覆盖模式（`?full=1` / `?fast=1`）。 */
  full?: {
    ok: boolean;
    measures: number;
    planNotes: number;
    planDurationSec: number;
    triggeredNotes: number;
    lastPositionSec: number;
    elapsedMs: number;
    scale: number;
    realtime: boolean;
  };
  /** 播放链路抛错时的原因。 */
  error?: string;
}

/** 整份探针报告。 */
export interface ToneProbeReport {
  /** 运行环境（UA / 引擎）。 */
  ua: string;
  /** 生成时间（ISO）。 */
  at: string;
  /** 基础能力。 */
  capabilities: Record<string, string | number | boolean>;
  /** 每项探测。 */
  items: ProbeItem[];
  /** 期间捕获的异步错误（unhandledrejection / error）。 */
  errors: string[];
  /** 首响相关的实测（毫秒）。 */
  latency: Record<string, number>;
  /** 真实播放链路烟测（导入 MIDI → buildPlaybackPlan → useTonePlayback）。 */
  playback: PlaybackProbeResult;
}

/**
 * 效果器的最小可用面（探针只关心这几个方法）。
 *
 * 直接复用 Tone 自己的 `ToneAudioNode` 作为类型：探针用到的
 * `connect()` / `toDestination()` / `dispose()` 三个方法都是它的成员，
 * 所以 `synth.connect(fx)` 完全在类型系统内，不需要 `as never` 关掉校验。
 * `connect` 的入参就是 Tone 的 `InputNode`（= `ToneAudioNode | AudioNode |
 * Param | AudioParam`），与 `ToneAudioNode.connect(destination: InputNode)` 一致。
 */
type ProbeEffect = ToneAudioNode;

/** 等待若干毫秒（让 worklet 线程有机会抛错）。 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** 探测一个 Tone 效果：构造 + 接合成器 + 触发一个音 + 释放。 */
async function probeEffect(
  name: string,
  create: (tone: ToneModule) => ProbeEffect,
  Tone: ToneModule
): Promise<ProbeItem> {
  const started = performance.now();
  let synth: InstanceType<typeof Tone.Synth> | null = null;
  let fx: ProbeEffect | null = null;
  try {
    fx = create(Tone);
    synth = new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.05, sustain: 0, release: 0.05 }
    });
    synth.connect(fx);
    fx.toDestination();
    await sleep(30);
    synth.triggerAttackRelease('C4', 0.05);
    await sleep(120);
    return { name, ok: true, detail: 'construct/connect/trigger OK', ms: Math.round(performance.now() - started) };
  } catch (error) {
    return {
      name,
      ok: false,
      detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      ms: Math.round(performance.now() - started)
    };
  } finally {
    try {
      synth?.dispose();
      fx?.dispose();
    } catch {
      // 清理失败不影响结论
    }
  }
}

/** 跑完整个探针。 */
export async function runToneProbe(): Promise<ToneProbeReport> {
  const errors: string[] = [];
  const onRejection = (event: PromiseRejectionEvent) => {
    errors.push(`unhandledrejection: ${String(event.reason)}`);
  };
  const onError = (event: ErrorEvent) => {
    errors.push(`error: ${event.message}`);
  };
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('error', onError);

  const capabilities: Record<string, string | number | boolean> = {
    audioContext: typeof AudioContext !== 'undefined',
    audioWorklet: typeof AudioWorkletNode !== 'undefined' && typeof AudioContext !== 'undefined',
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    crossOriginIsolated: typeof window.crossOriginIsolated === 'boolean' ? window.crossOriginIsolated : false,
    isSecureContext: window.isSecureContext,
    sampleRate: 0,
    baseLatency: -1,
    outputLatency: -1
  };
  const items: ProbeItem[] = [];
  const latency: Record<string, number> = {};
  const playback: PlaybackProbeResult = { ok: false };

  try {
    // 1) 原生 AudioWorklet.addModule（绕过 Tone，确认地基）
    const workletAt = performance.now();
    if (capabilities.audioWorklet) {
      let ctx: AudioContext | null = null;
      try {
        ctx = new AudioContext();
        capabilities.sampleRate = ctx.sampleRate;
        if (typeof ctx.baseLatency === 'number') capabilities.baseLatency = ctx.baseLatency;
        if (typeof ctx.outputLatency === 'number') capabilities.outputLatency = ctx.outputLatency;
        const source =
          'class AnonProbeProcessor extends AudioWorkletProcessor { process() { return true; } }\n' +
          'registerProcessor("anon-probe", AnonProbeProcessor);';
        const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
        await ctx.audioWorklet.addModule(url);
        const node = new AudioWorkletNode(ctx, 'anon-probe');
        node.connect(ctx.destination);
        node.disconnect();
        URL.revokeObjectURL(url);
        items.push({
          name: 'AudioWorklet.addModule(blob)',
          ok: true,
          detail: 'native worklet module loaded',
          ms: Math.round(performance.now() - workletAt)
        });
      } catch (error) {
        items.push({
          name: 'AudioWorklet.addModule(blob)',
          ok: false,
          detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          ms: Math.round(performance.now() - workletAt)
        });
      } finally {
        try {
          await ctx?.close();
        } catch {
          // 忽略
        }
      }
    } else {
      items.push({
        name: 'AudioWorklet.addModule(blob)',
        ok: false,
        detail: 'AudioWorklet unavailable in this engine',
        ms: 0
      });
    }

    // 2) Tone 本体 + 音频上下文启动耗时
    const importAt = performance.now();
    const Tone = await loadTone();
    latency.toneImportMs = Math.round(performance.now() - importAt);
    const startAt = performance.now();
    await Tone.start();
    latency.contextStartMs = Math.round(performance.now() - startAt);

    // 3) Sampler 加载耗时（首响准备时间的主体）
    const samplerAt = performance.now();
    const samplerLoaded = await new Promise<boolean>(resolve => {
      // 只结算一次：onload / onerror / 8s 超时谁先到谁说了算，
      // 后到的回调（尤其是超时之后才 load 完的）不能再 resolve 一次，
      // 也不能把已经 dispose 的 Sampler 留在内存里。
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const sampler = new Tone.Sampler({
        urls: { C4: 'C4.mp3' },
        baseUrl: '/samples/piano/',
        onload: () => finish(true),
        onerror: () => finish(false)
      });
      function finish(value: boolean): void {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        try {
          sampler.dispose();
        } catch {
          // 清理失败不影响结论
        }
        resolve(value);
      }
      timer = setTimeout(() => finish(false), 8000);
      // 极端情况下 onload 在定时器赋值前就同步触发过：别把 8s 定时器留在那里
      if (settled && timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    });
    latency.samplerOneNoteLoadMs = Math.round(performance.now() - samplerAt);
    items.push({
      name: 'Tone.Sampler loads 1 sample',
      ok: samplerLoaded,
      detail: samplerLoaded ? 'C4.mp3 decoded' : 'not loaded within 8s',
      ms: latency.samplerOneNoteLoadMs
    });

    // 4) 走 worklet / 原生节点的效果器逐个烟测（给 P5 的清单）
    const effectProbes: Array<[string, (tone: ToneModule) => ProbeEffect]> = [
      ['Tone.BitCrusher', T => new T.BitCrusher({ bits: 4 })],
      ['Tone.Freeverb', T => new T.Freeverb({ roomSize: 0.5 })],
      ['Tone.PitchShift', T => new T.PitchShift({ pitch: 2 })],
      ['Tone.FeedbackCombFilter', T => new T.FeedbackCombFilter({ delayTime: 0.1 })],
      ['Tone.Chebyshev', T => new T.Chebyshev({ order: 2 })],
      ['Tone.Chorus', T => new T.Chorus({ frequency: 1, delayTime: 3 })],
      ['Tone.Distortion', T => new T.Distortion({ distortion: 0.4 })],
      ['Tone.Compressor', T => new T.Compressor({ threshold: -12 })],
      ['Tone.Reverb', T => new T.Reverb({ decay: 0.4, preDelay: 0.01 })]
    ];
    for (const [name, factory] of effectProbes) {
      items.push(await probeEffect(name, factory, Tone));
    }

    // 5) 排程精度：Tone Part 在 Transport 上触发的时间与当前上下文时间的差
    const offsets: number[] = [];
    const transport = Tone.getTransport();
    const synth = new Tone.Synth().toDestination();
    await new Promise<void>(resolve => {
      const part = new Tone.Part<{ time: number }>(
        time => {
          offsets.push((time as number) - Tone.getContext().currentTime);
          synth.triggerAttackRelease('C4', 0.02, time);
        },
        [{ time: 0.2 }]
      );
      part.start(0);
      transport.stop();
      transport.start();
      setTimeout(() => {
        part.dispose();
        synth.dispose();
        resolve();
      }, 600);
    });
    latency.partTriggerOffsetMs = offsets.length
      ? Math.round((offsets.reduce((sum, value) => sum + value, 0) / offsets.length) * 1000)
      : -1;

    // 6) 真实播放链路：导入第三乐章第 1–8 小节 → buildPlaybackPlan → useTonePlayback
    //    这是 P1 出口标准里「/score 在 Tone 链路上能放」的最小可自动化验证。
    try {
      const [importer, planModule, playbackModule] = await Promise.all([
        import('../import/midiImporter'),
        import('./playbackPlan'),
        import('./useTonePlayback')
      ]);
      const response = await fetch('/scores/pathetique-3.mid');
      const bytes = new Uint8Array(await response.arrayBuffer());
      const { score } = importer.importMidi(bytes);
      const plan = planModule.buildPlaybackPlan(score, { measureRange: { from: 1, to: 8 } });
      const player = playbackModule.useTonePlayback();
      const playStarted = performance.now();
      await player.play(plan, 0);
      await sleep(3000);
      const diag = readPlaybackDiagnostics();
      playback.plan = { notes: plan.noteCount, durationSec: plan.durationSec, measures: 8 };
      playback.diag = diag;
      playback.ok = Boolean(diag && Number(diag.triggeredNotes) > 0 && Number(diag.positionSec) > 1);
      latency.playbackFirst3sMs = Math.round(performance.now() - playStarted);
      player.stop();

      // 7) 全曲覆盖（210 小节）是**可选模式**，避免把合成的极端压力场景当成产品回归：
      //    `?full=1` → 原速完整 233 秒（真实连续播放，出口标准用；两引擎实测 2358/2358）
      //    `?fast=1` → 20× 时间压缩覆盖（仅调试；headless Chromium 在这种密度下会时钟停滞，
      //                这是合成压力伪影，不作为失败项）。
      //    压缩只改时间，不改音高/力度/演奏法——目的是「覆盖」，不是听感。
      const params = new URLSearchParams(window.location.search);
      const realtime = params.get('full') === '1';
      const compressed = params.get('fast') === '1';
      if (realtime || compressed) {
        const fullPlan = planModule.buildPlaybackPlan(score);
        const scale = realtime ? 1 : 20;
        const fastPlan = {
          notes: fullPlan.notes.map(note => ({
            ...note,
            startSec: note.startSec / scale,
            durationSec: Math.max(0.02, note.durationSec / scale)
          })),
          durationSec: fullPlan.durationSec / scale,
          noteCount: fullPlan.noteCount
        };
        const fullStarted = performance.now();
        await player.play(fastPlan, 0);
        const expectedNotes = fullPlan.noteCount;
        const deadline = Date.now() + Math.ceil(fastPlan.durationSec * 1000) + (realtime ? 15000 : 4000);
        let fullDiag: PlaybackDiagnostics | null = null;
        while (Date.now() < deadline) {
          await sleep(250);
          fullDiag = readPlaybackDiagnostics();
          if (fullDiag && !fullDiag.isPlaying) break;
        }
        const full: NonNullable<PlaybackProbeResult['full']> = {
          ok: Boolean(fullDiag && Number(fullDiag.triggeredNotes) >= expectedNotes * 0.98),
          measures: score.parts[0]?.measures.length ?? 0,
          planNotes: expectedNotes,
          planDurationSec: fullPlan.durationSec,
          triggeredNotes: fullDiag ? Number(fullDiag.triggeredNotes) : -1,
          lastPositionSec: fullDiag ? Number(fullDiag.positionSec) : -1,
          elapsedMs: Math.round(performance.now() - fullStarted),
          scale,
          realtime
        };
        playback.full = full;
        player.stop();
        items.push({
          name: realtime ? 'full 210-bar real-time playback' : 'full 210-bar coverage (20x, debug only)',
          ok: full.ok,
          detail: `${full.triggeredNotes}/${expectedNotes} notes triggered`,
          ms: full.elapsedMs
        });
      }
    } catch (error) {
      playback.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
    items.push({
      name: 'Tone playback: 3rd mvt bars 1-8',
      ok: Boolean(playback.ok),
      detail: playback.ok
        ? 'position advanced and notes triggered within 3s'
        : String(playback.error ?? 'position did not advance'),
      ms: Number(latency.playbackFirst3sMs ?? 0)
    });
  } finally {
    window.removeEventListener('unhandledrejection', onRejection);
    window.removeEventListener('error', onError);
    // 给 worklet 线程一点时间把异步错误抛出来
    await sleep(250);
  }

  return {
    ua: navigator.userAgent,
    at: new Date().toISOString(),
    capabilities,
    items,
    errors,
    latency,
    playback
  };
}

/** 读取 `window.__ANON_TONE_PLAYBACK__()` 的诊断快照（钩子不存在时为 null）。 */
function readPlaybackDiagnostics(): PlaybackDiagnostics | null {
  const hook = (window as unknown as { __ANON_TONE_PLAYBACK__?: () => PlaybackDiagnostics | null })
    .__ANON_TONE_PLAYBACK__;
  return hook?.() ?? null;
}
