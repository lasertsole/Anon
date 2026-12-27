/**
 * 乐队总谱的**力度层**：让总谱不再是「所有乐器、所有音都一个响度」。
 *
 * 两件事分开做：
 *  1. **每个音自己的力度**（`shapePartDynamics`）：AI 扒谱 / 分轨转谱出来的 MIDI
 *     常常整轨恒定 velocity（127），听起来就是一堵墙。本模块按**拍位重音 + 乐句弧线
 *     + 音高走向 + 时值**推出一条确定性的力度曲线；已经有真实力度分布的声部（例如
 *     手工编辑过的吉他、鼓）原样保留，不覆盖作者写的力度。
 *  2. **乐器之间的主次**（`BAND_DEFAULT_MIX` + `mixGainOf`）：同一时刻所有乐器等响
 *     就会「一样大声、没有主次」。这里给一份默认配比（人声旋律最前，钢琴/电子琴/
 *     吉他在后，鼓与贝斯稳底盘），页面可以再按乐器微调。
 *
 * 纯 TS、无 Vue / Nuxt 依赖，可被 Node（type stripping）直接 import；
 * 模块内相互引用一律写显式 `.ts` 后缀。
 */
import type { BandScore, Measure, NoteEvent, Part } from '../scoreModel.ts';

/** 各声部的基础力度（0-127）：人声最亮，伴奏在后面。 */
export const BAND_BASE_VELOCITY: Record<string, number> = {
  vocal: 90,
  piano: 84,
  keyboard: 80,
  guitar: 82,
  bass: 84,
  drum: 92
};

/**
 * 默认主次配比（1 = 满，0 = 静音）。
 *
 * 这是「听起来有层次」的默认值，不是音色音量表：人声是旋律，必须压得住伴奏；
 * 钢琴/电子琴/吉他铺和声，压到 0.75 上下；贝斯与鼓是底盘，给到 0.85 左右。
 */
export const BAND_DEFAULT_MIX: Record<string, number> = {
  vocal: 1,
  piano: 0.78,
  keyboard: 0.7,
  guitar: 0.76,
  bass: 0.86,
  drum: 0.84
};

/** 配比上下限（页面滑块的边界）。 */
export const MIX_MIN = 0;
export const MIX_MAX = 1.4;

/**
 * 按「这份总谱里到底有哪些乐器」给出一套默认主次。
 *
 * 有人的时候人声是旋律；没有人声时，最上面那件有音高的乐器（钢琴 → 电子琴 → 吉他）
 * 顶上旋律位置，其余按伴奏处理 —— 否则没有主旋律的总谱又会变成一片平铺。
 */
export function bandDefaultMix(partIds: string[]): Record<string, number> {
  const lead = partIds.includes('vocal')
    ? 'vocal'
    : partIds.find(id => id === 'piano' || id === 'keyboard' || id === 'guitar');
  const mix: Record<string, number> = {};
  for (const id of partIds) {
    let gain = defaultMixOf(id);
    if (id === lead) gain = 1;
    // 钢琴在前时电子琴让位（两件键盘同时顶旋律会打架）
    if (lead === 'piano' && id === 'keyboard') gain = Math.min(gain, 0.7);
    mix[id] = gain;
  }
  return mix;
}

/** 力度上下限（避免推进到听不见或爆音）。 */
export const VELOCITY_MIN = 36;
export const VELOCITY_MAX = 120;

/** 段落混音默认按多少小节切一段：8 小节 ≈ 两三个乐句，够区分主歌/副歌又不至于太碎。 */
export const MIX_SECTION_MEASURES = 8;

/**
 * 一个时间段的乐器配比覆盖。
 *
 * `from` / `to` 是 0-based 小节号、**两端都含**。同一小节只允许一段覆盖
 * （页面按段落切分，天然不重叠）；找不到覆盖时回落到全曲配比。
 */
export interface BandMixRange {
  from: number;
  to: number;
  mix: Record<string, number>;
}

/** 段落列表：把整曲按 `size` 小节切段（最后一段可能短）。 */
export function mixSections(measureCount: number, size = MIX_SECTION_MEASURES): Array<{ from: number; to: number }> {
  const count = Math.max(0, Math.floor(measureCount));
  const step = Math.max(1, Math.floor(size));
  const sections: Array<{ from: number; to: number }> = [];
  for (let from = 0; from < count; from += step) {
    sections.push({ from, to: Math.min(count, from + step) - 1 });
  }
  return sections;
}

/** 某小节生效的配比：段落覆盖优先，其次全曲配比。 */
export function mixAt(
  global: Record<string, number>,
  ranges: BandMixRange[],
  partId: string,
  measureIndex: number
): number {
  const range = ranges.find(item => measureIndex >= item.from && measureIndex <= item.to);
  const gain = range?.mix[partId] ?? global[partId];
  return clampMix(gain ?? defaultMixOf(partId));
}

/** 这一小节是不是被单独调过（UI 打「已单独设定」标记用）。 */
export function rangeOfMeasure(ranges: BandMixRange[], measureIndex: number): BandMixRange | undefined {
  return ranges.find(item => measureIndex >= item.from && measureIndex <= item.to);
}

/** 每 4 小节一条乐句弧线（起、渐强、最强、收）。 */
const PHRASE_ARC = [0, 3, 7, 2] as const;

/** 恒定力度判定的容差：distinct ≤ 2 且音符够多，就当作「没有真实力度」。 */
const FLAT_DISTINCT_LIMIT = 2;
const FLAT_NOTE_LIMIT = 8;

/** 某声部的默认基础力度（未知乐器按 88 算）。 */
export function baseVelocityOf(partId: string): number {
  return BAND_BASE_VELOCITY[partId] ?? 88;
}

/** 某声部的默认配比（未知乐器按伴奏 0.8 算）。 */
export function defaultMixOf(partId: string): number {
  return BAND_DEFAULT_MIX[partId] ?? 0.8;
}

/**
 * 拍位重音：第 1 拍最强，第 3 拍次之，其余正拍一般，反拍最弱。
 *
 * 返回相对基础力度的偏移量（-8 ~ +10），用于让同一轨里的音**彼此不同**。
 */
export function metricAccent(offset: number, ticksPerQuarter: number): number {
  if (!(ticksPerQuarter > 0) || !(offset >= 0)) return 0;
  const beat = offset / ticksPerQuarter;
  const index = Math.floor(beat + 1e-9);
  const frac = beat - index;
  if (frac > 1e-6) return frac > 0.9 ? 6 : -8; // 反拍弱，贴近下一拍的十六分略抬
  if (index === 0) return 10;
  if (index % 2 === 0) return 6; // 4/4 的第 3 拍；3/4 的第 3 拍会略强，可接受
  return 3;
}

/** 时值偏移：长音稍微沉一点，短促音稍微跳一点。 */
function durationAccent(event: NoteEvent): number {
  if (event.kind !== 'note') return 0;
  const beats = (event.duration.num * 4) / Math.max(1, event.duration.den);
  if (beats >= 4) return 3;
  if (beats >= 2) return 2;
  if (beats < 0.6) return -3;
  return 0;
}

/** 音高偏移：同一轨里高音略亮、低音略沉（相对本轨中位音高，±8 封顶）。 */
function pitchAccent(event: NoteEvent, referenceMidi: number | undefined): number {
  if (referenceMidi === undefined || event.kind !== 'note' || event.pitches.length === 0) return 0;
  const midi = event.pitches[0]!.midi;
  const diff = Math.max(-12, Math.min(12, midi - referenceMidi));
  return diff * 0.6;
}

/** 取本声部的中位音高（鼓的 midi 是打击 key，不参与）。 */
function medianMidiOf(part: Part): number | undefined {
  if (part.id === 'drum') return undefined;
  const values: number[] = [];
  for (const measure of part.measures) {
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind !== 'note') continue;
        for (const pitch of event.pitches) values.push(pitch.midi);
      }
    }
  }
  if (values.length === 0) return undefined;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

/** 统计一个声部里出现过的不同 velocity 数量（含 undefined）。 */
function distinctVelocityCount(part: Part): number {
  const seen = new Set<string>();
  for (const measure of part.measures) {
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind !== 'note') continue;
        seen.add(event.velocity === undefined ? 'undefined' : String(Math.round(event.velocity)));
      }
    }
  }
  return seen.size;
}

/** 统计一个声部里有多少个音根本没写力度。 */
function hasNoVelocity(part: Part): boolean {
  for (const measure of part.measures) {
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind === 'note' && event.velocity !== undefined) return false;
      }
    }
  }
  return true;
}

/** 统计一个声部里的音符数。 */
function noteCountOf(part: Part): number {
  let count = 0;
  for (const measure of part.measures) {
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind === 'note') count += 1;
      }
    }
  }
  return count;
}

/** 力度钳制并取整。 */
export function clampVelocity(velocity: number): number {
  if (!Number.isFinite(velocity)) return baseVelocityOf('piano');
  return Math.max(VELOCITY_MIN, Math.min(VELOCITY_MAX, Math.round(velocity)));
}

export interface ShapeDynamicsOptions {
  /** 基础力度覆盖（默认按乐器角色取 `BAND_BASE_VELOCITY`）。 */
  baseVelocity?: number;
  /** 强制重塑（即使已有力度分布；页面「按小节重算力度」用）。 */
  force?: boolean;
  /** 每四分音符 tick 数（小节里没有 lengthTicks 时的兜底）。 */
  ticksPerQuarter?: number;
}

/**
 * 给一个声部补/重塑力度。
 *
 * - **没有任何力度**：整轨按公式生成（贝斯、电子琴、人声最常见）；
 * - **力度恒定**（AI 扒谱 127 铺满）：同样生成，否则整轨还是一堵墙；
 * - **已有真实分布**：原样返回，尊重作者写下的力度。
 */
export function shapePartDynamics(part: Part, options: ShapeDynamicsOptions = {}): Part {
  const notes = noteCountOf(part);
  if (notes === 0) return part;
  const distinct = distinctVelocityCount(part);
  // 整轨一个力度都没写 = 什么都没表达，直接补；恒定力度要够长（≥8 音）才认定「不是手写的」
  const empty = distinct === 1 && hasNoVelocity(part);
  const flat = distinct <= FLAT_DISTINCT_LIMIT && notes >= FLAT_NOTE_LIMIT;
  if (!options.force && !empty && !flat) return part;

  const base = options.baseVelocity ?? baseVelocityOf(part.id);
  const referenceMidi = medianMidiOf(part);
  const fallbackTpq = options.ticksPerQuarter ?? 384;

  const measures: Measure[] = part.measures.map((measure, measureIndex) => {
    const tpq =
      measure.lengthTicks > 0
        ? Math.max(1, Math.round(measure.lengthTicks / timeSignatureBeats(measure)))
        : fallbackTpq;
    const arc = PHRASE_ARC[measureIndex % PHRASE_ARC.length] ?? 0;
    const events = measure.events.map(voice =>
      voice.map(event => {
        if (event.kind !== 'note') return event;
        const velocity = clampVelocity(
          base + metricAccent(event.offset, tpq) + arc + durationAccent(event) + pitchAccent(event, referenceMidi)
        );
        return { ...event, velocity };
      })
    );
    return { ...measure, events };
  });

  return { ...part, measures };
}

/**
 * 给一整份总谱补力度（读谱库里的 `.anon.json` 时用：文件里存的可能是恒定/缺失力度）。
 *
 * 只对「没写力度」或「恒定力度」的声部动手，已有分布原样保留。
 */
export function shapeBandScoreDynamics(score: BandScore, options: ShapeDynamicsOptions = {}): BandScore {
  const parts = score.parts.map(part =>
    shapePartDynamics(part, { ...options, ticksPerQuarter: options.ticksPerQuarter ?? score.ticksPerQuarter })
  );
  const changed = parts.some((part, index) => part !== score.parts[index]);
  return changed ? { ...score, parts } : score;
}

/** 小节里有多少拍（用于把 lengthTicks 换算成每四分音符 tick）。 */
function timeSignatureBeats(measure: Measure): number {
  const num = measure.timeSignature?.num ?? 4;
  const den = measure.timeSignature?.den ?? 4;
  return Math.max(1, (num * 4) / Math.max(1, den));
}

/** 一个声部的平均力度（没有音符时按默认基础力度）；给了小节范围就只算这段。 */
export function partAverageVelocity(part: Part, from?: number, to?: number): number {
  const low = from ?? -Infinity;
  const high = to ?? Infinity;
  let sum = 0;
  let count = 0;
  for (const [index, measure] of part.measures.entries()) {
    if (index < low || index > high) continue;
    for (const voice of measure.events) {
      for (const event of voice) {
        if (event.kind !== 'note') continue;
        sum += event.velocity ?? baseVelocityOf(part.id);
        count += 1;
      }
    }
  }
  if (count === 0) return baseVelocityOf(part.id);
  return Math.round(sum / count);
}

/** 力度 -> 档位字母（与 `dynamics.ts` 的档位表对齐，用于面板/谱面显示）。 */
export function velocityToLevel(velocity: number): string {
  if (velocity <= 34) return 'pp';
  if (velocity <= 58) return 'p';
  if (velocity <= 70) return 'mp';
  if (velocity <= 88) return 'mf';
  if (velocity <= 104) return 'f';
  return 'ff';
}

/** 把页面上的配比钳制到合法区间。 */
export function clampMix(gain: number): number {
  if (!Number.isFinite(gain)) return 1;
  return Math.max(MIX_MIN, Math.min(MIX_MAX, gain));
}

/**
 * 把「力度 × 配比」折成 Tone 的 0..1 增益。
 *
 * 力度负责**同一个乐器内部的起伏**（每个音不同），配比负责**乐器之间的主次**
 * （整轨不同）；曲线与 `playbackPlan.velocityToGain()` 一致（指数 1.1），
 * 免得总谱和钢琴/吉他单轨听到的力度不一样。
 */
export function bandEventGain(velocity: number, mixGain = 1): number {
  if (mixGain <= 0) return 0; // 滑块拉到 0 = 静音，不留余音
  const normalized = Math.max(0, Math.min(1, velocity / 127));
  const gain = Math.pow(normalized, 1.1) * clampMix(mixGain);
  return Math.max(0.02, Math.min(1, gain));
}

/** 按「小节 → 段落覆盖 → 全曲配比」解析后的发声增益（播放循环直接用这个）。 */
export function bandGainAt(
  velocity: number,
  partId: string,
  measureIndex: number,
  mixState: { global: Record<string, number>; ranges: BandMixRange[] }
): number {
  return bandEventGain(velocity, mixAt(mixState.global, mixState.ranges, partId, measureIndex));
}
