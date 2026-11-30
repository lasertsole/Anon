/**
 * 乐谱播放调度：把 Score 变成「绝对时间轴的音符表」，再用 AudioContext 的
 * 前瞻调度（look-ahead scheduling）逐个排程。
 *
 * 为什么不用 setTimeout 递归：
 *  - setTimeout 的每次回调都有几毫秒误差，2375 个音会累加成秒级漂移；
 *  - 后台标签页会把 setTimeout 节流到 1s，音乐直接断掉；
 *  - 单声部链式调度根本发不出和弦。
 * 现在的做法是：所有音符的时间都在「数学上」由 tick + tempo map 一次算好，
 * 再以 `AudioContext.currentTime` 为唯一时钟提前 100ms 排程。误差不累积
 * （每个音都落在绝对时刻上），和弦天然同时发声（同一 startSec 一起排）。
 *
 * 本模块不依赖 Vue、不直接创建 AudioContext（时钟与发声由调用方注入），
 * 因此可以在 Node 里用假时钟做逐音对时的单元测试。
 */
import type { Score } from '../scoreModel.ts';
import { fracToNumber, type Articulation } from '../scoreModel.ts';
import { tickToSeconds } from '../scoreTimeline.ts';
import { pianoEnvelopePeak, type PianoNoteSpec } from './pianoVoice.ts';

/** 播放表里的一个音（已合并延音线，已换算成秒）。 */
export interface PlaybackNote {
  /** 所属记谱事件 id。 */
  id: string;
  /** 谱面事件 id（用于高亮；和弦的每个音指向同一事件）。 */
  eventId: string;
  midi: number;
  /** 绝对开始时间（秒，相对曲首）。 */
  startSec: number;
  /** 发声时长（秒）。 */
  durationSec: number;
  /** 力度 0-127。 */
  velocity: number;
  /** 声部（左手 / 右手）。 */
  part: 'up' | 'down';
  /** 所在小节（0-based）。 */
  measureIndex: number;
  staccato?: boolean;
  fermata?: boolean;
  /** 该音是被延音线延续出来的（不再击弦）。 */
  tied?: boolean;
  /** 连奏乐句（与后一个音首尾相接且不是断奏）。 */
  legato?: boolean;
  /** 延音踏板时长（秒）：制音器抬起，音延续到时值末尾之后再这么久。 */
  sustainSec?: number;
}

/** 播放计划。 */
export interface PlaybackPlan {
  /** 按 startSec 升序排列的全部发声。 */
  notes: PlaybackNote[];
  /** 全曲时长（秒）。 */
  durationSec: number;
  /** 音符总数（= notes.length）。 */
  noteCount: number;
}

/** 力度提供器：给定（小节, 小节内 tick, 声部），返回 velocity。 */
export type VelocityResolver = (measureIndex: number, offsetTicks: number, part: 'up' | 'down') => number | undefined;

/** 生成播放计划的选项。 */
export interface PlaybackPlanOptions {
  /** 力度层（来自谱面记号）；省略时使用事件自带的 velocity，再退回 96。 */
  velocityAt?: VelocityResolver;
  /** 覆盖速度（BPM）。省略时按谱面 tempo map（本曲 ♩=216）。 */
  bpm?: number;
  /** 只排这一段的起止小节（0-based，含端点）。 */
  measureRange?: { from: number; to: number };
  /** 断奏缩短比例（默认 0.5）。 */
  staccatoRatio?: number;
  /** 延长记号的时长倍数（默认 1.5）。 */
  fermataRatio?: number;
  /** 装饰音占用的时间（秒/个，默认 0.07）。 */
  graceSec?: number;
  /**
   * 延音踏板。默认开启：连奏乐句（下一音正好接在本音末尾、且本音不是断奏）
   * 的音在时值末尾之后继续延音 `min(maxSustainSec, durationSec × sustainRatio)`。
   * 传 `{ enabled: false }` 得到完全干的声音（用于对比测试）。
   */
  pedal?: { enabled?: boolean; sustainRatio?: number; maxSustainSec?: number };
}

/** 把事件上的演奏法转成查询用的集合。 */
function hasArticulation(articulations: Articulation[] | undefined, name: Articulation): boolean {
  return articulations?.includes(name) ?? false;
}

/**
 * 连奏踏板的延音量（秒）。
 *
 * 不是「踏板全程踩下」（那会让整首曲子糊成一片），而是只给连奏乐句一点尾音：
 * 取 `durationSec × sustainRatio`，上限 `maxSustainSec`（默认 0.5 / 0.3s）。
 */
export function pedalSustainSec(
  durationSec: number,
  pedal: { sustainRatio?: number; maxSustainSec?: number } = {},
): number {
  const ratio = pedal.sustainRatio ?? 0.5;
  const cap = pedal.maxSustainSec ?? 0.3;
  return Math.max(0, Math.min(cap, durationSec * ratio));
}

/**
 * 生成播放计划。
 *
 * 延音线（tie）在模型里是「两个同音高事件首尾相接」，播放时应该只击弦一次。
 * 这里按（声部, 音高）合并成一条链，产出单个 PlaybackNote。
 */
export function buildPlaybackPlan(score: Score, options: PlaybackPlanOptions = {}): PlaybackPlan {
  const { bpm, measureRange, velocityAt } = options;
  const tpq = score.ticksPerQuarter;
  const staccatoRatio = options.staccatoRatio ?? 0.5;
  const fermataRatio = options.fermataRatio ?? 1.5;
  const graceSec = options.graceSec ?? 0.07;
  const pedal = options.pedal ?? {};
  const pedalEnabled = pedal.enabled ?? true;

  /** tick -> 秒：有 bpm 覆盖时按恒定速度，否则走 tempo map。 */
  const timeOf = (tick: number): number =>
    bpm === undefined ? tickToSeconds(score.tempoMap, tick, tpq) : (tick / tpq) * (60 / bpm);

  /** 每个声部的小节起点 tick。 */
  const measureStart = new Map<number, number>();
  {
    let tick = 0;
    for (const measure of score.parts[0]?.measures ?? []) {
      measureStart.set(measure.index, tick);
      tick += measure.lengthTicks;
    }
  }

  const from = measureRange?.from ?? 0;
  const to = measureRange?.to ?? Number.POSITIVE_INFINITY;
  const offsetSec = timeOf(measureStart.get(from) ?? 0);

  const notes: PlaybackNote[] = [];

  for (const part of score.parts) {
    // 收集该声部的全部（音高, 起止）三元组，用于合并延音线
    interface RawVoiceNote {
      eventId: string;
      midi: number;
      startTick: number;
      endTick: number;
      velocity: number;
      measureIndex: number;
      articulations?: Articulation[];
      tieToNext: boolean;
      grace?: number[];
    }
    const raw: RawVoiceNote[] = [];
    for (const measure of part.measures) {
      if (measure.index < from || measure.index > to) continue;
      const base = measureStart.get(measure.index) ?? 0;
      for (const event of measure.events.flat()) {
        if (event.kind !== 'note') continue;
        const velocity =
          velocityAt?.(measure.index, event.offset, part.id) ?? event.velocity ?? 96;
        const startTick = base + event.offset;
        const ticks = fracToNumber(event.duration) * tpq;
        for (const pitch of event.pitches) {
          raw.push({
            eventId: event.id,
            midi: pitch.midi,
            startTick,
            endTick: startTick + ticks,
            velocity,
            measureIndex: measure.index,
            articulations: event.articulations,
            tieToNext: pitch.tieToNext ?? false,
            grace: event.grace?.pitches.map((item) => item.midi),
          });
        }
      }
    }

    raw.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);

    // 起音点集合：判断「下一个音是否正好接在本音末尾」（连奏）
    const startTicks = new Set(raw.map((item) => Math.round(item.startTick)));

    // 合并延音线：同音高、下一段起点等于当前段终点、且当前段带 tie 标记
    const merged: RawVoiceNote[] = [];
    for (const item of raw) {
      const last = [...merged].reverse().find((candidate) => candidate.midi === item.midi);
      if (last && last.tieToNext && Math.abs(last.endTick - item.startTick) < 1) {
        last.endTick = item.endTick;
        last.tieToNext = item.tieToNext;
        continue;
      }
      merged.push({ ...item });
    }

    for (const item of merged) {
      const startSec = timeOf(item.startTick);
      let durationSec = timeOf(item.endTick) - startSec;
      const staccato = hasArticulation(item.articulations, 'staccato');
      const fermata = hasArticulation(item.articulations, 'fermata');
      if (staccato) durationSec = Math.max(0.06, durationSec * staccatoRatio);
      if (fermata) durationSec *= fermataRatio;

      // 连奏：同声部下一个音正好接在本音末尾（且本音不是断奏）→ 踩踏板
      const legato = !staccato && startTicks.has(Math.round(item.endTick));
      const sustainSec = pedalEnabled && legato ? pedalSustainSec(durationSec, pedal) : 0;

      notes.push({
        id: `${item.eventId}-${item.midi}`,
        eventId: item.eventId,
        midi: item.midi,
        startSec: startSec - offsetSec,
        durationSec,
        velocity: item.velocity,
        part: part.id,
        measureIndex: item.measureIndex,
        staccato,
        fermata,
        legato,
        sustainSec,
      });

      // 装饰音：抢占主音之前的时间，逐个提前，不改变主音时值
      if (item.grace && item.grace.length > 0) {
        const ordered = item.grace.slice().reverse();
        for (let i = 0; i < ordered.length; i += 1) {
          notes.push({
            id: `${item.eventId}-grace-${i}`,
            eventId: item.eventId,
            midi: ordered[i]!,
            startSec: Math.max(0, startSec - offsetSec - graceSec * (i + 1)),
            durationSec: graceSec,
            velocity: Math.round(item.velocity * 0.85),
            part: part.id,
            measureIndex: item.measureIndex,
            staccato: true,
          });
        }
      }
    }
  }

  notes.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);
  // 片段播放时，时长取到该片段最后一小节的末端
  const endTick = measureRange
    ? (measureStart.get(to + 1) ?? score.totalTicks)
    : score.totalTicks;
  const endSec = timeOf(endTick) - offsetSec;

  return {
    notes,
    durationSec: Math.max(endSec, notes.reduce((max, note) => Math.max(max, note.startSec + note.durationSec), 0)),
    noteCount: notes.length,
  };
}

/** 调度器依赖的时钟与发声回调（注入以便测试）。 */
export interface SchedulerDeps {
  /** 当前音频时钟（秒），生产环境传 `() => ctx.currentTime`。 */
  now: () => number;
  /** 排一个音：whenSec 是绝对 AudioContext 时间。 */
  scheduleNote: (note: PlaybackNote, whenSec: number) => void;
  /** 进度回调（用于高亮当前小节/音符）。 */
  onProgress?: (note: PlaybackNote | null, positionSec: number) => void;
  /** 播放到结尾。 */
  onEnd?: () => void;
  /** 指针移动频率（毫秒）。 */
  tickMs?: number;
  /** 前瞻窗口（秒）。 */
  lookAheadSec?: number;
  /** 手动驱动（测试用）：不自己开 setInterval，由调用方调用 tick()。 */
  manual?: boolean;
}

/**
 * 前瞻调度器：每 tickMs 醒一次，把「未来 lookAheadSec 内要响的音」全部排程到
 * 绝对时刻。所有时刻都由 `now()` 推导，不依赖回调的准时性——回调晚到 50ms
 * 也只是排程晚一点（仍在窗口内），不会让音符滞后。
 */
export class ScoreScheduler {
  private readonly plan: PlaybackPlan;
  private readonly deps: SchedulerDeps;
  private timer: ReturnType<typeof setInterval> | null = null;
  private cursor = 0;
  /** 音频时钟起点（= now() at start）。 */
  private startedAt = 0;
  /** 计划里的起始偏移（从第几秒开始播）。 */
  private offsetSec = 0;
  private lastProgressIndex = -1;

  constructor(plan: PlaybackPlan, deps: SchedulerDeps) {
    this.plan = plan;
    this.deps = deps;
  }

  /** 当前播放位置（秒，相对曲首）。 */
  get positionSec(): number {
    if (this.timer === null) return this.offsetSec;
    return this.offsetSec + (this.deps.now() - this.startedAt);
  }

  get isRunning(): boolean {
    return this.timer !== null;
  }

  /** 从某一秒开始播放。 */
  start(fromSec = 0): void {
    this.stop();
    this.offsetSec = Math.max(0, fromSec);
    this.startedAt = this.deps.now();
    // 跳过已经过去的音
    this.cursor = this.plan.notes.findIndex((note) => note.startSec >= this.offsetSec);
    if (this.cursor < 0) this.cursor = this.plan.notes.length;
    this.lastProgressIndex = this.cursor - 1;
    this.pump();
    if (!this.deps.manual) {
      this.timer = setInterval(() => this.pump(), this.deps.tickMs ?? 25);
    } else {
      // 手动模式下用哨兵值表示「正在运行」，避免 positionSec 退回起点
      this.timer = -1 as unknown as ReturnType<typeof setInterval>;
    }
  }

  /** 手动推进一次（仅 manual 模式使用；生产环境由 setInterval 调用）。 */
  tick(): void {
    if (this.timer === null) return;
    this.pump();
  }

  /** 停止调度（已排程的音由调用方负责静音）。 */
  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 一次前瞻排程。 */
  private pump(): void {
    const lookAhead = this.deps.lookAheadSec ?? 0.1;
    const position = this.positionSec;
    const horizon = position + lookAhead;

    while (this.cursor < this.plan.notes.length) {
      const note = this.plan.notes[this.cursor]!;
      if (note.startSec > horizon) break;
      // 绝对时刻 = 时钟起点 + 计划时刻 - 起始偏移
      const when = this.startedAt + (note.startSec - this.offsetSec);
      this.deps.scheduleNote(note, Math.max(when, this.deps.now()));
      this.cursor += 1;
    }

    // 进度回调：报告已经进入播放位置的最后一个音
    if (this.deps.onProgress) {
      let index = this.lastProgressIndex;
      while (index + 1 < this.plan.notes.length && this.plan.notes[index + 1]!.startSec <= position) index += 1;
      if (index !== this.lastProgressIndex) {
        this.lastProgressIndex = index;
        this.deps.onProgress(index >= 0 ? this.plan.notes[index]! : null, position);
      } else {
        this.deps.onProgress(null, position);
      }
    }

    if (position >= this.plan.durationSec && this.cursor >= this.plan.notes.length) {
      this.stop();
      this.deps.onEnd?.();
    }
  }
}

/** 把播放表的一个音转成合成器参数。 */
export function toPianoSpec(note: PlaybackNote, whenSec: number): PianoNoteSpec {
  return {
    midi: note.midi,
    velocity: note.velocity,
    startTime: whenSec,
    durationSec: note.durationSec,
    staccato: note.staccato,
    fermata: note.fermata,
    tied: note.tied,
    sustainSec: note.sustainSec,
  };
}

/** 播放表里力度对应的包络峰值（测试 / 报告用）。 */
export function peakOf(velocity: number): number {
  return pianoEnvelopePeak(velocity);
}
