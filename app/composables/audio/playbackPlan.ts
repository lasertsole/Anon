/**
 * 播放计划（纯计算）：把 Score 变成「绝对时间轴的音符表」。
 *
 * P1 起本模块是**数据层**，不含任何音频 API：
 *  - 时间由 tick + tempo map 一次算好（不依赖回调准时性，误差不累积）；
 *  - 延音线合并、断奏缩短、延长记号、装饰音抢占、连奏踏板都在这里定性；
 *  - 产物 `PlaybackNote[]` 直接喂给 Tone.js 的 `Part`（见 `useTonePlayback.ts`）。
 *
 * 旧版 `scoreScheduler.ts` 里的 `ScoreScheduler`（前瞻调度类）已被 Tone
 * `Transport`+`Part` 取代并删除；这里只留下纯函数，因此仍然可以在 Node 里
 * 用假数据做逐音对时的单元测试（`tests/audioScheduler.test.mjs`）。
 *
 * 本模块不依赖 Vue、不创建 AudioContext。
 */
import type { Score } from '../scoreModel.ts';
import { fracToNumber, type Articulation } from '../scoreModel.ts';
import { tickToSeconds } from '../scoreTimeline.ts';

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
  pedal: { sustainRatio?: number; maxSustainSec?: number } = {}
): number {
  const ratio = pedal.sustainRatio ?? 0.5;
  const cap = pedal.maxSustainSec ?? 0.3;
  return Math.max(0, Math.min(cap, durationSec * ratio));
}

/**
 * 力度 -> 归一化增益（0..1，指数 1.1）。
 *
 * 与旧 `pianoVoice.pianoEnvelopePeak()` 同一曲线，只是不再乘 0.5 的绝对幅度：
 * Tone 的 `velocity` 是 0..1 的比例，绝对幅度交给乐器的 volume / 母带音量。
 * p 档约为 ff 档的一半——这是本曲听感的基础，改动前先看测试。
 */
export function velocityToGain(velocity: number): number {
  const normalized = Math.min(1, Math.max(0, velocity / 127));
  return Math.pow(normalized, 1.1);
}

/**
 * 发声时长（秒，相对音符起点）：Tone 触发音的 duration。
 *
 * - 普通音：时值末尾落制音器；
 * - 断奏：一半处落（更干，配合计划里已缩短的 durationSec）；
 * - 踏板（sustainSec）：制音器被抬起，音延续到踏板释放点 = 时值末尾 + sustainSec；
 * - 延长记号：本来就不落制音器（自然衰减），踏板不改变它。
 *
 * 对应旧 `pianoVoice.pianoDamperTime()` / `pianoSamples.play()` 的制音逻辑。
 */
export function playbackDamperSec(note: PlaybackNote): number {
  const sustain = Math.max(0, note.sustainSec ?? 0);
  if (note.staccato) return note.durationSec * 0.5;
  if (note.fermata) return note.durationSec;
  return note.durationSec + sustain;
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
        const velocity = velocityAt?.(measure.index, event.offset, part.id) ?? event.velocity ?? 96;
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
            grace: event.grace?.pitches.map(item => item.midi)
          });
        }
      }
    }

    raw.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);

    // 起音点集合：判断「下一个音是否正好接在本音末尾」（连奏）
    const startTicks = new Set(raw.map(item => Math.round(item.startTick)));

    // 合并延音线：同音高、下一段起点等于当前段终点、且当前段带 tie 标记。
    // 用 Map<midi, RawVoiceNote> 保存「每个音高最近的一段」：O(1) 查找，行为与
    // 原先「反向扫描 merged 找同音高」完全一致（原实现是 O(n²)）。
    const merged: RawVoiceNote[] = [];
    const lastByMidi = new Map<number, RawVoiceNote>();
    for (const item of raw) {
      const last = lastByMidi.get(item.midi);
      if (last && last.tieToNext && Math.abs(last.endTick - item.startTick) < 1) {
        last.endTick = item.endTick;
        last.tieToNext = item.tieToNext;
        continue;
      }
      const copy = { ...item };
      merged.push(copy);
      lastByMidi.set(item.midi, copy);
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
        sustainSec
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
            staccato: true
          });
        }
      }
    }
  }

  notes.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);
  // 片段播放时，时长取到该片段最后一小节的末端
  const endTick = measureRange ? (measureStart.get(to + 1) ?? score.totalTicks) : score.totalTicks;
  const endSec = timeOf(endTick) - offsetSec;

  return {
    notes,
    durationSec: Math.max(
      endSec,
      notes.reduce((max, note) => Math.max(max, note.startSec + note.durationSec), 0)
    ),
    noteCount: notes.length
  };
}
