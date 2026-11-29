/**
 * 面向组件的新播放引擎（AudioContext 前瞻调度 + 合成钢琴音色）。
 *
 * 与旧的 usePianoPlayer 并存：旧的继续服务编辑器里的示例旋律（ScoreNote[]），
 * 新的服务导入的真实乐谱（Score + 播放计划）。
 *
 * 停止播放的做法：所有音都接到本次播放专属的 master GainNode 上，
 * 停止时把它的增益在 40ms 内拉到 0 再断开——比逐个 stop() 振荡器更干净，
 * 也不会有「咔」的爆音。
 */
import { playPianoNote } from './pianoVoice';
import { ScoreScheduler, toPianoSpec, type PlaybackPlan } from './scoreScheduler';

/** 模块级单例状态。 */
const isPlaying = ref(false);
const positionSec = ref(0);
const currentEventId = ref<string | null>(null);
const activeMeasure = ref<number | null>(null);

let context: AudioContext | null = null;
let master: GainNode | null = null;
let scheduler: ScoreScheduler | null = null;

/** 取（或创建）AudioContext。 */
function getContext(): AudioContext {
  if (!context) context = new AudioContext();
  return context;
}

/** 停止播放并静音。 */
function stop(): void {
  scheduler?.stop();
  scheduler = null;
  const ctx = context;
  const gain = master;
  master = null;
  if (ctx && gain) {
    const now = ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + 0.04);
      setTimeout(() => gain.disconnect(), 120);
    } catch {
      // context 已关闭时忽略
    }
  }
  isPlaying.value = false;
  currentEventId.value = null;
  activeMeasure.value = null;
}

/**
 * 播放一个已构建好的播放计划。
 *
 * @param plan buildPlaybackPlan 的产物
 * @param fromSec 从第几秒开始（默认 0）
 */
function play(plan: PlaybackPlan, fromSec = 0): void {
  stop();
  if (plan.notes.length === 0) return;

  const ctx = getContext();
  void ctx.resume();

  master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);

  isPlaying.value = true;
  positionSec.value = fromSec;

  scheduler = new ScoreScheduler(plan, {
    now: () => ctx.currentTime,
    lookAheadSec: 0.1,
    tickMs: 25,
    scheduleNote: (note, when) => {
      if (!master) return;
      playPianoNote(ctx, toPianoSpec(note, when), master);
    },
    onProgress: (note, position) => {
      positionSec.value = position;
      currentEventId.value = note?.eventId ?? null;
      activeMeasure.value = note?.measureIndex ?? null;
    },
    onEnd: () => stop(),
  });
  scheduler.start(fromSec);
}

/** 组件用的播放状态与操作。 */
export function useScorePlayback() {
  return {
    isPlaying: readonly(isPlaying),
    positionSec: readonly(positionSec),
    currentEventId: readonly(currentEventId),
    activeMeasure: readonly(activeMeasure),
    play,
    stop,
  };
}
