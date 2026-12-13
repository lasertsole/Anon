/**
 * 谱面排版引擎：把 Score 变成可以直接画的一堆坐标。
 *
 * 与旧渲染层最关键的区别是**横向位置按节奏而非数组下标**：
 *  - 小节宽度按「该小节的实际时值」分配（弱起小节自然更窄）；
 *  - 小节内每个事件的 x 由 offset / 小节长度决定（附点、三连音、休止都各占其位），
 *    再叠加一个「最小间距」防止过密的小节糊成一团；
 *  - 纵向位置由**该音符实际生效的谱号** + 调号拼写算出的全音阶步进决定，
 *    并给出所需的加线位置；
 *  - 小节中途换谱号（`\clef`）会产出一个谱号图形锚点，它之后的音符按新谱号定位；
 *  - 相邻的八分/十六分音符按拍分组连成符杠（beaming），组内不再画符尾。
 *
 * 纯函数、无 Vue 依赖（渲染组件只负责把数字画成 SVG），可被 Node 测试。
 */
import {
  fracToNumber,
  noteSymbol,
  type BandScore,
  type BandShowMode,
  type BarlineKind,
  type Clef,
  type ClefLike,
  type ClefSpec,
  type InstrumentSpec,
  type Measure,
  type NoteEvent,
  type Part,
  type Score,
  type TimeSignature
} from '../scoreModel.ts';
import { displayMidiOf, partStaffClef, partStaffCount } from '../band/bandScore.ts';
import { percussionPositionOfMidi, type PercussionHead } from '../drum/drumNotation.ts';
import {
  clefSpecEquals,
  clefSpecKey,
  effectiveClefAt,
  glyphKindOf,
  measureClefChanges,
  startClefOf,
  stepOf,
  toClefSpec
} from './clefMapping.ts';

/** 排版参数（单位皆为 SVG 用户单位）。 */
export interface LayoutOptions {
  /** 系统（一行大谱表）宽度。 */
  systemWidth: number;
  /** 五线谱线间距。 */
  lineGap: number;
  /** 两行谱表之间的额外留白。 */
  staffGap: number;
  /** 每个系统放几个小节。 */
  measuresPerSystem: number;
  /** 行首竖线（大括号左侧）的 x：五线谱从这条线开始画。 */
  headerWidth: number;
  /**
   * 行首竖线之后、**第一个小节**之前的宽度（谱号 + 调号 + 拍号真实占掉的宽度）。
   *
   * 为什么单独拿出来：`headerWidth` 只是竖线的 x，而谱号 / 调号 / 拍号是画在竖线
   * **右侧**的。以前第一个小节直接从 `headerWidth` 开始排，于是弱起小节的第一个音
   * 正好落在谱号底下（行首谱号放大后更明显）。把「行首内容宽度」显式化之后，
   * 小节统一从 `headerWidth + headerPadding` 开始，谱号就不会压住第一个音符。
   */
  headerPadding?: number;
  /** 小节左右内边距。 */
  measurePadding: number;
  /** 事件之间的最小水平间距。 */
  minEventSpacing: number;
}

/**
 * 默认排版参数。
 *
 * `measuresPerSystem` 取 4：与 Mutopia 原版（pathetique-3-let.pdf）每行 4 小节一致，
 * 这样行首小节号才会出现 4 / 8 / 12 的口径。行宽随之从 1000 提到 1200，保证最密的
 * 小节（上声部 m200 有 19 个事件）在 `minEventSpacing` 下也放得开；`headerWidth`
 * 78 让「谱号 + 3 个降号 + 拍号」整体落在行首区域内，不再压到第一小节的音符。
 */
export const DEFAULT_LAYOUT: LayoutOptions = {
  systemWidth: 1200,
  lineGap: 9,
  /**
   * 两谱表之间的净间距。原谱（pathetique-3-a4.pdf）上谱表底线到下谱表顶线约
   * 8 个线间距；这里取 7 个，既保证力度文字（约 1.5 个线间距高）能画在上谱表
   * 下方、遇到音符头还能继续下移避让，又不至于比原谱更松散。
   * 原来的 26（≈2.9 个线间距）放不下文字，dolce 之类的记号会被下谱表音符头盖住。
   */
  staffGap: 63,
  measuresPerSystem: 4,
  headerWidth: 78,
  /**
   * 行首内容宽度（谱号 + 3 个降号 + 拍号）≈ 8.9 个线间距 = 80。
   *
   * 明细（lineGap=9）：谱号墨迹 0.75..3.68（2.93 宽）→ 调号 4.2..7.1 → 拍号 8.1..9.2。
   * 取 80 之后，第一小节的内容从 78+80+10=168 开始，谱号（墨迹 84.75..111.15）、
   * 调号、拍号都在它左边，互不重叠。
   */
  headerPadding: 80,
  measurePadding: 10,
  minEventSpacing: 13
};

/** 一个谱号图形（行首之外的小节内换谱号）。 */
export interface ClefGlyph {
  /** 图形左边缘 x（相对系统左边缘）。 */
  x: number;
  /** 换在第几 tick（用于决定它之后的音符要不要右移）。 */
  tick: number;
  /** 谱号字形种类（`clefUrl` / `clefGeometry` 用）。 */
  clef: Clef;
  /** 完整谱号（含八度偏移，决定要不要在旁边补一个小 8）。 */
  clefSpec: ClefSpec;
}

/** 一组连起来的符杠。 */
export interface BeamPlacement {
  id: string;
  voice: number;
  staff: number;
  /** 符干方向（beam 组统一）。 */
  direction: 'up' | 'down';
  /** beam（符杠）本身所在的谱表步进：up 时是最高音之上，down 时是最低音之下。 */
  step: number;
  /** 组内最多的符尾数（1 = 八分，2 = 十六分，决定画几根杠）。 */
  flags: number;
  /** 组内事件（按 x 升序）。 */
  events: Array<{ eventId: string; x: number; flags: number }>;
}

/** 一个事件在谱面上的位置。 */
export interface EventPlacement {
  event: NoteEvent;
  /** 事件中心 x（相对系统左边缘）。 */
  x: number;
  /** 每个音高在谱表里的纵向位置与加线。 */
  pitches: Array<{
    midi: number;
    /** 全音阶步进（0 = 该谱表最下面一条线）。 */
    step: number;
    /** 需要的加线步进（-2,-4... 或 10,12...）。 */
    ledgers: number[];
    accidental?: string;
    tieToNext: boolean;
  }>;
  /** 声部序号（决定多声部处的符干朝向）。 */
  voice: number;
  /** 谱表序号（0 = 上方，1 = 下方）。 */
  staff: number;
  /**
   * 符干朝向。单声部小节按音高自动判定（中线以上朝下），多声部小节沿用
   * LilyPond 的 voiceOne/voiceTwo 约定（voice 0 朝上、其余朝下）。
   */
  stem: 'up' | 'down';
  /**
   * 本事件生效的谱号字形种类。
   *
   * 保留「种类」而不是只给 `clefSpec`：旧调用方（模板、测试）比较的是
   * `placement.clef === 'bass'`，而需要八度偏移的地方（拖动反算、装饰音定位）
   * 读 {@link EventPlacement.clefSpec}。
   */
  clef: Clef;
  /** 本事件生效的完整谱号（含 8va/8vb 的八度偏移）。 */
  clefSpec: ClefSpec;
}

/** 一个小节的位置。 */
export interface MeasurePlacement {
  index: number;
  /** 小节左边缘 x。 */
  x: number;
  /** 小节宽度。 */
  width: number;
  /** 右小节线 x。 */
  barlineX: number;
  /** 小节内的事件。 */
  events: EventPlacement[];
  /** 小节号文本锚点。 */
  numberX: number;
  barlineRight: Measure['barlineRight'];
  /** 本小节起始处的谱号（字形种类，向后兼容）。 */
  clefAtStart: Clef;
  /** 本小节起始处的完整谱号（含八度偏移）。 */
  clefSpecAtStart: ClefSpec;
  /** 本小节内要画的谱号图形（行首除外）。 */
  clefGlyphs: ClefGlyph[];
  /** 本小节内的符杠组。 */
  beams: BeamPlacement[];
}

/** 一个系统（一行大谱表）。 */
export interface SystemPlacement {
  index: number;
  /** 系统顶部 y。 */
  y: number;
  /** 上 / 下谱表 5 条线的 y。 */
  staffLines: { upper: number[]; lower: number[] };
  measures: MeasurePlacement[];
  /** 是否是该行的第一个系统。 */
  showsHeader: boolean;
  /** 每个系统开头都重画谱号与调号（真实乐谱的做法）。 */
  showsClef: boolean;
  /**
   * 是否在本系统行首画拍号。
   *
   * 原谱只在第一行写一次 2/2，后续各行行首只有调号（♭♭♭）—— 这也是和 PDF
   * 对齐的关键细节；换拍号时才在换的那一行重画。
   */
  showsTimeSignature: boolean;
  /** 本系统的拍号（换拍号时逐系统不同）。 */
  timeSignature: TimeSignature;
  /** 本系统的调号（五度圈位置）。 */
  keySignature: number;
  /**
   * 本声部本系统行首的谱号。
   *
   * `layoutPart` 只排一个声部，所以两个字段是同值（都是**这个声部**的谱号）；
   * 合并成一行大谱表时由 `mergeGrandStaffSystems` 各取一个声部填 `upper` / `lower`。
   */
  clefs: { upper: Clef; lower: Clef };
  /**
   * 本系统行首的完整谱号（含八度偏移）。
   *
   * `clefs` 是字形种类（模板的 `clefUrl` / 调号位置表用），`clefSpecs` 是完整信息
   * （小 8 标记用）。两者由同一份 `layoutPart` 结果派生，不会互相漂移。
   */
  clefSpecs: { upper: ClefSpec; lower: ClefSpec };
}

/**
 * MIDI 音高 -> 该谱表内的全音阶步进（0 = 最下面一条线，8 = 最上面一条线）。
 * 步进为偶数时落在线上，奇数为间。
 *
 * **薄包装**：真正的换算与四谱号底线表都在 `clefMapping.stepOf()`。保留这个名字是
 * 因为它是渲染层的公开契约（大量测试与 ScorePage 直接 import 它），但常量与算法
 * 只有一份，`editorScoreBridge.staffStepToMidi()` 反过来也走同一份表。
 *
 * @param clef 谱号（裸字符串 = 常规谱号；`{ kind, octaveShift }` = 八度谱号）
 */
export function staffStep(
  midi: number,
  clef: ClefLike,
  fifths: number,
  spelling?: { letter: number; alter: number; octave?: number }
): number {
  return stepOf(midi, clef, fifths, spelling);
}

/**
 * 某个步进需要的加线（返回加线所在的步进）。
 * 五线谱内是 0..8；超出范围时每两条加一条加线（-2,-4... / 10,12...）。
 */
export function ledgerSteps(step: number): number[] {
  const out: number[] = [];
  for (let value = -2; value >= step; value -= 2) out.push(value);
  for (let value = 10; value <= step; value += 2) out.push(value);
  return out;
}

/** 小节的实际时值（tick）；弱起小节天然更短。 */
export function measureTicks(measure: Measure): number {
  return measure.lengthTicks;
}

/** 事件在谱表里的平均步进（用于符干方向）。 */
export function eventStep(event: NoteEvent, clef: ClefLike, fifths: number): number {
  if (event.pitches.length === 0) return 4;
  const steps = event.pitches.map(pitch => staffStep(pitch.midi, clef, fifths));
  return steps.reduce((a, b) => a + b, 0) / steps.length;
}

/**
 * 某个 tick 处实际生效的谱号（**只到字形种类**，为了兼容旧调用方）。
 *
 * 需要八度偏移（8va/8vb）的调用方用 {@link clefSpecAtTick}，或直接用
 * `clefMapping.effectiveClefAt()`。
 */
export function clefAtTick(measure: Measure, tick: number, fallback: ClefLike): Clef {
  return glyphKindOf(clefSpecAtTick(measure, tick, fallback));
}

/** 某个 tick 处实际生效的谱号（含八度偏移）。 */
export function clefSpecAtTick(measure: Measure, tick: number, fallback: ClefLike): ClefSpec {
  return effectiveClefAt(measure, tick, fallback);
}

/** 该小节某条谱表上是否同时存在多个声部的音符（决定符干按声部固定还是按音高自动）。 */
export function hasMultipleVoices(measure: Measure, staff: number): boolean {
  const voices = new Set<number>();
  for (const events of measure.events) {
    for (const event of events) {
      if (event.kind !== 'note' || event.grace || event.staff !== staff) continue;
      voices.add(event.voice);
      if (voices.size > 1) return true;
    }
  }
  return false;
}

/**
 * 按音高自动判定符干方向（LilyPond 的默认规则）：中线（step 4）以上朝下、
 * 以下朝上；和弦取离中线最远的音，正好骑中线时朝上。
 */
export function autoStemDirection(steps: number[]): 'up' | 'down' {
  if (steps.length === 0) return 'up';
  return Math.max(...steps) + Math.min(...steps) > 8 ? 'down' : 'up';
}

/**
 * 符干朝向：多声部小节沿用 voiceOne（朝上）/ voiceTwo（朝下）的固定约定，
 * 单声部小节按音高自动判定——原谱绝大多数小节是单声部，符干随音高翻转。
 */
export function stemDirectionFor(steps: number[], voice: number, polyphonic: boolean): 'up' | 'down' {
  return polyphonic ? (voice > 0 ? 'down' : 'up') : autoStemDirection(steps);
}

/** 给一个小节里的事件排 x 坐标（按**逐事件生效的谱号**算纵向位置）。 */
function placeMeasureEvents(
  measure: Measure,
  x: number,
  width: number,
  fallbackClef: ClefLike,
  fifths: number,
  options: LayoutOptions,
  glyphs: ClefGlyph[],
  glyphWidth: number
): EventPlacement[] {
  const usable = Math.max(1, width - options.measurePadding * 2);
  const length = Math.max(1, measure.lengthTicks);
  const out: EventPlacement[] = [];
  const startClef = startClefOf(measure, fallbackClef);
  const polyphonic = new Map<number, boolean>();
  for (const staff of new Set(measure.events.flat().map(event => event.staff))) {
    polyphonic.set(staff, hasMultipleVoices(measure, staff));
  }

  for (let voice = 0; voice < measure.events.length; voice += 1) {
    const events = measure.events[voice]!;
    let lastX = Number.NEGATIVE_INFINITY;
    for (const event of events) {
      const ratio = event.offset / length;
      // 谱号图形占位：它之后的音符整体右移，避免符头和谱号重叠
      const shift = glyphs.filter(glyph => glyph.tick <= event.offset).length * glyphWidth;
      let eventX = x + options.measurePadding + ratio * usable + shift;
      // 最小间距：同声部相邻事件至少拉开 minEventSpacing。
      // 带临时记号的音符还要多留出一个记号的宽度：ScorePage 把 ♯/♭/♮ 画在
      // note.x - 1.5*lineGap，若只按 minEventSpacing（约 1.44*lineGap）排，
      // 记号会正好压在前一个音符的符头上（悲怆第三章里有 69 处）。
      const accidentalGap = event.pitches.some(pitch => pitch.accidental) ? options.lineGap * 1.5 : 0;
      eventX = Math.max(eventX, lastX + options.minEventSpacing + accidentalGap);
      lastX = eventX;
      // 有效谱号（含 8va/8vb）：同一小节里换谱号后，后面的音按新谱号定位
      const clefSpec = effectiveClefAt(measure, event.offset, startClef);
      const pitches = event.pitches.map(pitch => {
        const step = staffStep(pitch.midi, clefSpec, fifths, pitch.spelling);
        return {
          midi: pitch.midi,
          step,
          ledgers: ledgerSteps(step),
          accidental: pitch.accidental,
          tieToNext: pitch.tieToNext ?? false
        };
      });
      out.push({
        event,
        x: Math.min(x + width - options.measurePadding, eventX),
        pitches,
        voice,
        staff: event.staff,
        stem: stemDirectionFor(
          pitches.map(pitch => pitch.step),
          voice,
          polyphonic.get(event.staff) ?? false
        ),
        clef: clefSpec.kind,
        clefSpec
      });
    }
  }

  out.sort((a, b) => a.x - b.x || a.voice - b.voice);
  return out;
}

/**
 * 按拍把相邻的八分/十六分音符连成符杠。
 *
 * 规则：
 *  - 只连 `flags >= 1`（八分及更短）的音符，休止符与装饰音不参与（会断开）；
 *  - 同一个谱号体系内才连：分组键是 `voice:staff:clefSpec`，所以小节中途换谱号
 *    （含 8va/8vb）会把符杠切开——两个谱号体系下的 step 不在一套坐标里，
 *    连在一起会让符杠斜到谱表外面；
 *  - 同一拍内才连：2/2 拍的「一拍」是二分音符（768 tick），所以四个八分音连成一组；
 *  - 十六分音符按四分音符分组（第二根杠的层级），三连音按四分音符分组（3 个一组）；
 *  - 时值首尾相接（中间没有空隙）才连；组内至少 2 个音。
 */
export function computeBeams(placements: EventPlacement[], measure: Measure, ticksPerQuarter: number): BeamPlacement[] {
  const time = measure.timeSignature;
  const beatTicks = Math.max(1, Math.round((4 * ticksPerQuarter) / Math.max(1, time.den)));
  const groups = new Map<string, EventPlacement[]>();
  for (const placement of placements) {
    if (placement.event.kind !== 'note') continue;
    if (placement.event.grace) continue;
    const symbol = noteSymbol(placement.event.duration, placement.event.tuplet);
    if (symbol.flags < 1) continue;
    // 手动符杠组与自动组分开装桶：同组（同 clef 体系内）强制连杠，覆盖按拍自动分组。
    const manualGroup = placement.event.beamGroup?.trim();
    const key = `${placement.voice}:${placement.staff}:${clefSpecKey(placement.clefSpec)}:${
      manualGroup ? `g:${manualGroup}` : 'auto'
    }`;
    const list = groups.get(key) ?? [];
    list.push(placement);
    groups.set(key, list);
  }

  const out: BeamPlacement[] = [];
  const polyphonic = new Map<number, boolean>();
  for (const staff of new Set(placements.map(placement => placement.staff))) {
    polyphonic.set(staff, hasMultipleVoices(measure, staff));
  }
  for (const [key, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sorted = [...list].sort((a, b) => a.x - b.x);
    // 手动组：同一组内即使跨拍 / flags 不同也连成一条杠（"覆盖自动分组"的语义）。
    const manual = sorted.some(item => !!item.event.beamGroup?.trim());
    let run: EventPlacement[] = [];
    let prevEndTick = Number.NaN;
    let prevBucket = Number.NaN;
    let prevFlags = 0;
    const [voiceText, staffText] = key.split(':');
    const voice = Number(voiceText);
    const staff = Number(staffText);

    const flush = (): void => {
      if (run.length >= 2) {
        const flags = Math.max(...run.map(item => noteSymbol(item.event.duration, item.event.tuplet).flags));
        const steps = run.flatMap(item => item.pitches.map(pitch => pitch.step));
        const highest = steps.length ? Math.max(...steps) : 4;
        const lowest = steps.length ? Math.min(...steps) : 4;
        // 符干方向与渲染层的 stemOf 保持一致：单声部按音高自动，多声部按声部固定
        const direction: 'up' | 'down' = stemDirectionFor(steps, voice, polyphonic.get(staff) ?? false);
        const anchor = direction === 'up' ? highest + 4 : lowest - 4;
        out.push({
          id: `beam-${measure.index}-${voice}-${staff}-${out.length}`,
          voice,
          staff,
          direction,
          step: anchor,
          flags,
          events: run.map(item => ({
            eventId: item.event.id,
            x: item.x,
            flags: noteSymbol(item.event.duration, item.event.tuplet).flags
          }))
        });
      }
      run = [];
    };

    for (const placement of sorted) {
      const symbol = noteSymbol(placement.event.duration, placement.event.tuplet);
      const tick = placement.event.offset;
      const durationTicks = Math.max(1, Math.round(fracToNumber(placement.event.duration) * ticksPerQuarter));
      const bucketTicks = placement.event.tuplet ? ticksPerQuarter : symbol.flags >= 2 ? ticksPerQuarter : beatTicks;
      const bucket = Math.floor(tick / bucketTicks);
      const contiguous =
        run.length === 0 ||
        (manual
          ? Math.abs(tick - prevEndTick) <= 1
          : Math.abs(tick - prevEndTick) <= 1 && bucket === prevBucket && symbol.flags === prevFlags);
      if (!contiguous) flush();
      run.push(placement);
      prevEndTick = tick + durationTicks;
      prevBucket = bucket;
      prevFlags = symbol.flags;
    }
    flush();
  }
  return out;
}

/**
 * 把一个声部的小节切成系统（每系统 measuresPerSystem 个小节）。
 * 小节宽度按时值比例分配，但保证每个小节至少有一个最小宽度。
 */
export function layoutPart(
  measures: Measure[],
  clef: ClefLike,
  fifths: number,
  options: LayoutOptions = DEFAULT_LAYOUT,
  ticksPerQuarter = 384
): SystemPlacement[] {
  const perSystem = Math.max(1, options.measuresPerSystem);
  const systems: SystemPlacement[] = [];
  const staffHeight = options.lineGap * 4;
  const lineGap = options.lineGap;
  /**
   * 行与行之间的额外间距。按用户要求与高低音谱表间距（staffGap）保持一致，
   * 这样相邻大行之间的空白和两谱表之间的空白视觉上等宽。
   * 该值（7 个线间距）仍远大于高音谱号墨迹高出第五线的 1.96 个线间距，
   * 不会出现下一行谱号顶到上一行谱表底线的情况。
   */
  const systemGap = options.staffGap;
  const systemHeight = staffHeight * 2 + options.staffGap + systemGap;
  /**
   * 小节中途换谱号图形的占位宽度：必须是**谱号墨迹宽度**再加上一点空隙。
   * 高音谱号墨迹宽 = 盒高 7.8 个 lineGap × (384/1024) ≈ 2.93 个 lineGap，
   * 取 3.4 保证换谱号之后的音符不会被谱号盖住。
   */
  const glyphWidth = lineGap * 3.4;
  /** 跨系统延续的谱号状态（含八度偏移；行首谱号与它不同才在本系统补画）。 */
  let runningClef: ClefSpec = toClefSpec(clef);
  /** 上一行行首的拍号（用于判断本行要不要重画拍号）。 */
  let previousSystemTime: TimeSignature | undefined;

  for (let start = 0; start < measures.length; start += perSystem) {
    const slice = measures.slice(start, start + perSystem);
    const y = systems.length * systemHeight;
    const headerPadding = options.headerPadding ?? 0;
    const contentWidth = options.systemWidth - options.headerWidth - headerPadding;

    const staffTop = y + lineGap;
    const upper = [0, 1, 2, 3, 4].map(index => staffTop + index * lineGap);
    const lowerTop = staffTop + staffHeight + options.staffGap;
    const lower = [0, 1, 2, 3, 4].map(index => lowerTop + index * lineGap);

    let cursor = options.headerWidth + headerPadding;
    const placed: MeasurePlacement[] = [];
    // 小节宽度：主项是「每小节等宽」，只按时值做轻微修正（弱起小节略窄）。
    // 完全按时值比例会让 1.5 拍的弱起小节只占满小节的 3/8，视觉上很不像谱。
    const maxTicks = Math.max(...slice.map(measure => measureTicks(measure)), 1);
    const weights = slice.map(measure => 0.8 + 0.2 * (measureTicks(measure) / maxTicks));
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const widthPerWeight = contentWidth / weightSum;

    for (let i = 0; i < slice.length; i += 1) {
      const measure = slice[i]!;
      const width = Math.max(options.lineGap * 8, weights[i]! * widthPerWeight);
      const startClef = startClefOf(measure, runningClef);
      const usable = Math.max(1, width - options.measurePadding * 2);
      const length = Math.max(1, measure.lengthTicks);

      const glyphs: ClefGlyph[] = [];
      // 行首的谱号画在 header 里；小节中途（或与上小节不同）才在这里补一个
      if (i > 0 && !clefSpecEquals(startClef, runningClef)) {
        glyphs.push({ x: cursor + 2, tick: 0, clef: startClef.kind, clefSpec: startClef });
      }
      // 一小节可以换多次谱号：`clefChange`（旧）与 `clefChanges`（新）由
      // clefMapping.measureClefChanges 按 offset 合并、排序后统一处理。
      for (const change of measureClefChanges(measure)) {
        const ratio = change.offset / length;
        const shift = glyphs.length * glyphWidth;
        const spec = toClefSpec(change.clef, runningClef.kind);
        glyphs.push({
          x: cursor + options.measurePadding + ratio * usable + shift,
          tick: change.offset,
          clef: spec.kind,
          clefSpec: spec
        });
      }

      const events = placeMeasureEvents(measure, cursor, width, runningClef, fifths, options, glyphs, glyphWidth);
      placed.push({
        index: measure.index,
        x: cursor,
        width,
        barlineX: cursor + width,
        events,
        numberX: cursor + 3,
        barlineRight: measure.barlineRight,
        clefAtStart: startClef.kind,
        clefSpecAtStart: startClef,
        clefGlyphs: glyphs,
        beams: computeBeams(events, measure, ticksPerQuarter)
      });
      // 小节结束后的谱号状态 = 最后一次换谱号（没有就沿用起始谱号）
      const changes = measureClefChanges(measure);
      runningClef = changes.length > 0 ? toClefSpec(changes[changes.length - 1]!.clef, startClef.kind) : startClef;
      cursor += width;
    }

    systems.push({
      index: systems.length,
      y,
      staffLines: { upper, lower },
      measures: placed,
      showsHeader: systems.length === 0,
      showsClef: true,
      showsTimeSignature:
        systems.length === 0 ||
        !previousSystemTime ||
        previousSystemTime.num !== (slice[0]?.timeSignature.num ?? 4) ||
        previousSystemTime.den !== (slice[0]?.timeSignature.den ?? 4),
      timeSignature: slice[0]?.timeSignature ?? { num: 4, den: 4 },
      keySignature: fifths,
      clefs: {
        upper: slice[0] ? startClefOf(slice[0], clef).kind : toClefSpec(clef).kind,
        lower: slice[0] ? startClefOf(slice[0], clef).kind : toClefSpec(clef).kind
      },
      clefSpecs: {
        upper: slice[0] ? startClefOf(slice[0], clef) : toClefSpec(clef),
        lower: slice[0] ? startClefOf(slice[0], clef) : toClefSpec(clef)
      }
    });
    previousSystemTime = slice[0]?.timeSignature ?? { num: 4, den: 4 };
  }

  return systems;
}

/** 一段文字在小节里的纵向占位（用于避让）。 */
export interface TextObstacle {
  top: number;
  bottom: number;
}

/**
 * 在两行谱表之间给一段文字找基线：从上谱表下方开始向下扫描，优先选第一个
 * 与所有障碍（音符头）都不重叠的位置；实在挤不下就选重叠最少的位置。
 */
export function placeBetweenStavesText(options: {
  preferredY: number;
  maxY: number;
  lineGap: number;
  textHeight: number;
  obstacles: TextObstacle[];
}): number {
  const { preferredY, maxY, lineGap, textHeight, obstacles } = options;
  const step = Math.max(1, lineGap / 4);
  let bestY = preferredY;
  let bestOverlap = Number.POSITIVE_INFINITY;
  for (let y = preferredY; y <= maxY + 1e-9; y += step) {
    const top = y - textHeight;
    const bottom = y + lineGap * 0.15;
    let overlap = 0;
    for (const obstacle of obstacles) {
      const covered = Math.min(bottom, obstacle.bottom) - Math.max(top, obstacle.top);
      if (covered > 0) overlap += covered;
    }
    if (overlap <= 0) return y;
    if (overlap < bestOverlap - 1e-9) {
      bestOverlap = overlap;
      bestY = y;
    }
  }
  return bestY;
}

/**
 * 上声部力度文字的基线 y：贴着上谱表下方，若与附近音符头（上下谱表都算）
 * 相撞则继续向下挪，始终留在两行谱表之间。
 */
export function betweenStavesDynamicY(
  measure: { events: EventPlacement[] },
  system: Pick<SystemPlacement, 'staffLines'>,
  x: number,
  text: string,
  lineGap: number
): number {
  const upperBottom = system.staffLines.upper[4]!;
  const lowerTop = system.staffLines.lower[0]!;
  const halfWidth = Math.max(1, text.length) * lineGap * 0.5;
  const obstacles: TextObstacle[] = [];
  for (const placement of measure.events) {
    if (Math.abs(placement.x - x) > halfWidth + lineGap * 0.5) continue;
    const lines = system.staffLines[placement.staff === 0 ? 'upper' : 'lower'];
    for (const pitch of placement.pitches) {
      const center = lines[0]! + (8 - pitch.step) * (lineGap / 2);
      obstacles.push({ top: center - lineGap * 0.5, bottom: center + lineGap * 0.5 });
    }
  }
  return placeBetweenStavesText({
    preferredY: upperBottom + lineGap * 1.5,
    maxY: lowerTop - lineGap * 0.5,
    lineGap,
    textHeight: lineGap * 1.2,
    obstacles
  });
}

/** 大谱表里的小节：几何来自上声部，事件 / 符杠来自两个声部，谱号图形带谱表号。 */
export interface GrandStaffMeasure extends Omit<MeasurePlacement, 'clefGlyphs'> {
  clefGlyphs: Array<ClefGlyph & { staff: number }>;
}

/**
 * 一行大谱表（合并后）。
 *
 * `clefs` 的语义在这里才完整：`upper` 取上声部本系统行首谱号，`lower` 取下声部
 * 本系统行首谱号 —— 两者**可以不同**（下声部整段写成高音谱号、或换谱号后上声部
 * 是低音谱号都真实存在）。`layoutPart` 只排一个声部，所以它给出的 `clefs` 两个
 * 字段是同值；合并时必须由 `mergeGrandStaffSystems` 各取一个声部，否则下谱表会
 * 被画成上声部的谱号（并连带把调号按上声部的线/间排位）。
 */
export interface GrandStaffSystem extends Omit<SystemPlacement, 'measures'> {
  measures: GrandStaffMeasure[];
}

/** 一份乐谱的整体排版。 */
export interface ScoreLayout {
  systems: Record<'up' | 'down', SystemPlacement[]>;
  /** 单个系统的总高度。 */
  systemHeight: number;
  /** 每个声部的谱号字形种类（行首初始谱号）。 */
  clefs: Record<'up' | 'down', Clef>;
  /** 每个声部的完整谱号（含八度偏移）。 */
  clefSpecs: Record<'up' | 'down', ClefSpec>;
}

/** 整谱排版：上下两个声部各自切系统，行数一致。 */
export function layoutScore(score: Score, options: LayoutOptions = DEFAULT_LAYOUT): ScoreLayout {
  const upper = score.parts.find(part => part.id === 'up') ?? score.parts[0]!;
  const lower = score.parts.find(part => part.id === 'down') ?? score.parts[1] ?? upper;
  const upperSystems = layoutPart(upper.measures, upper.clef, fifthsOf(upper.measures), options, score.ticksPerQuarter);
  const lowerSystems = layoutPart(lower.measures, lower.clef, fifthsOf(lower.measures), options, score.ticksPerQuarter);

  return {
    systems: { up: upperSystems, down: lowerSystems },
    systemHeight: options.lineGap * 4 * 2 + options.staffGap * 2,
    clefs: { up: glyphKindOf(upper.clef), down: glyphKindOf(lower.clef) },
    clefSpecs: { up: toClefSpec(upper.clef), down: toClefSpec(lower.clef) }
  };
}

/** 取某小节集合的调号（本曲全曲一致）。 */
export function fifthsOf(measures: Measure[]): number {
  return measures[0]?.keySignature ?? 0;
}

/**
 * 把上下两个声部各自的系统合并成「一行大谱表」。
 *
 * 几何（谱表线的 y、小节宽度、小节线 x）取上声部那一份——两个声部由同一批小节
 * 长度算出，几何本来就一致；事件 / 符杠 / 小节内换谱号图形来自两个声部，为避免
 * 互相覆盖，谱号图形补上 `staff`（0 = 上谱表，1 = 下谱表）。
 *
 * 行首谱号必须**逐个声部**取：`upper` 用上声部本系统的谱号，`lower` 用下声部本
 * 系统的谱号。两个声部的谱号可以不同，混用会让下谱表画成上谱表的谱号，并连带把
 * 下谱表的调号排到上谱表的线/间上（`ScorePage.vue` 的 `keySignatureGlyphs` 是按
 * `system.clefs.<staff>` 选位置表的）。
 */
export function mergeGrandStaffSystems(upper: SystemPlacement[], lower: SystemPlacement[]): GrandStaffSystem[] {
  return upper.map((system, systemIndex) => {
    const counterpart = lower[systemIndex];
    return {
      ...system,
      clefs: {
        upper: system.clefs.upper,
        lower: counterpart ? counterpart.clefs.lower : system.clefs.lower
      },
      clefSpecs: {
        upper: system.clefSpecs.upper,
        lower: counterpart ? counterpart.clefSpecs.lower : system.clefSpecs.lower
      },
      measures: system.measures.map((measure, measureIndex) => {
        const below = counterpart?.measures[measureIndex];
        return {
          ...measure,
          events: [...measure.events, ...(below?.events ?? [])],
          clefGlyphs: [
            ...measure.clefGlyphs.map(glyph => ({ ...glyph, staff: 0 })),
            ...(below?.clefGlyphs ?? []).map(glyph => ({ ...glyph, staff: 1 }))
          ],
          beams: [...measure.beams, ...(below?.beams ?? [])]
        };
      })
    };
  });
}

/* -------------------------------------------------------------------------- */
/* 乐队总谱（conductor score）：N 谱表系统                                       */
/* -------------------------------------------------------------------------- */

/**
 * 总谱排版参数。
 *
 * 在钢琴大谱表的参数之上多两个**分组间距**：
 *  - `braceGap`：同一件乐器内部两行谱表之间（钢琴上下两只手）的净间距；
 *  - `groupGap`：相邻乐器之间（方括号分组之间）的净间距，同时也是系统与系统之间
 *    的间距 —— 与钢琴谱「行间距 = 谱表间距」的旧约定保持同一种视觉节奏。
 */
export interface BandLayoutOptions extends LayoutOptions {
  braceGap: number;
  groupGap: number;
  /** 显示模式：concert（实际音高，指挥用）/ transposed（记谱音高，演奏员读）。 */
  mode: BandShowMode;
}

/**
 * 总谱默认参数。
 *
 * `measuresPerSystem = 2`：四件乐器的总谱一行要放 5 行谱表（钢琴 2 + 3），每行谱表
 * 再塞 4 个小节会让音符挤成一片；真实乐队总谱一行通常也只有 1–4 小节，取 2 是
 * 「四件乐器 + 常见密度」下的稳妥值。
 */
export const DEFAULT_BAND_LAYOUT: BandLayoutOptions = {
  ...DEFAULT_LAYOUT,
  measuresPerSystem: 2,
  braceGap: 46,
  groupGap: 54,
  mode: 'concert'
};

/** 系统里的一行谱表。 */
export interface BandStaffPlacement {
  /** 所属声部 id（piano / guitar / bass / drum）。 */
  partId: string;
  /** 声部内的谱表号（piano：0 = 上、1 = 下；单谱表乐器恒为 0）。 */
  staff: number;
  /** 系统内的全局谱表号（自上而下 0..n-1）。 */
  globalStaff: number;
  /** 5 条线的 y（自上而下）。 */
  lines: number[];
}

/** 一件乐器在系统里的谱表分组（决定画不画花括号）。 */
export interface BandSystemGroup {
  partId: string;
  instrument: InstrumentSpec;
  /** 分组的第一行（全局谱表号）。 */
  firstStaff: number;
  /** 分组的最后一行（全局谱表号；`firstStaff === lastStaff` 表示单谱表）。 */
  lastStaff: number;
  /**
   * 是否画花括号：键盘类（两谱表以上）用 `{` 连起来，单谱表乐器不画。
   * 这是键盘记谱惯例，也是「Guitar / Bass / Drum 各单谱表、无花括号」的规范。
   */
  brace: boolean;
}

/** 总谱里一个音高的位置（`EventPlacement.pitches` + 符头形状）。 */
export interface BandPitchPlacement {
  midi: number;
  /** 全音阶步进（0 = 该谱表最下面一条线）。打击谱里由鼓件查表得到。 */
  step: number;
  ledgers: number[];
  accidental?: string;
  tieToNext: boolean;
  /** 符头形状：鼓实心 / 镲 ×（同一和弦里可以混，例如 kick + hihat）。 */
  head: PercussionHead;
}

/** 总谱里一个事件的位置（在 `EventPlacement` 上补声部 id 与符头形状）。 */
export interface BandEventPlacement extends Omit<EventPlacement, 'staff' | 'pitches'> {
  /** 全局谱表号。 */
  staff: number;
  /** 所属声部 id。 */
  partId: string;
  /** 逐音高位置（含符头形状）。 */
  pitches: BandPitchPlacement[];
  /** 第一个音高的符头形状（单个音的常见情况，省得调用方再取一次下标）。 */
  head: PercussionHead;
}

/** 一张谱表在一个小节里要画的东西。 */
export interface BandStaffMeasure {
  events: BandEventPlacement[];
  beams: BeamPlacement[];
}

/** 总谱里一个小节的位置（各谱表共享同一个宽度 = 纵向小节线对齐）。 */
export interface BandMeasurePlacement {
  index: number;
  /** 小节左边缘 x。 */
  x: number;
  /** 小节宽度（本小节所有乐器共用）。 */
  width: number;
  /** 右小节线 x。 */
  barlineX: number;
  /** 小节号文本锚点。 */
  numberX: number;
  barlineRight?: BarlineKind;
  /** 下标 = 全局谱表号。 */
  staves: BandStaffMeasure[];
  /** 本小节中途的换谱号图形（带全局谱表号）。 */
  clefGlyphs: Array<ClefGlyph & { staff: number }>;
  /**
   * 本小节**整小节无声**的谱表（全局谱表号）：渲染层在这些谱表上画全休止符。
   * 这是总谱的硬规则——对齐之后每件乐器每小节都要占位，没内容的画全休止。
   */
  restStaves: number[];
  timeSignature: TimeSignature;
}

/** 一个总谱系统（一行 N 行谱表）。 */
export interface BandSystemPlacement {
  index: number;
  /** 系统顶部 y。 */
  y: number;
  /**
   * 每张谱表的 5 条线（下标 = 全局谱表号）。
   *
   * 这就是「把 `staffLines = {upper, lower}` 泛化成 N 行」的落点：钢琴大谱表只是
   * `staves.length === 2` 的特例，`staves[0]` / `staves[1]` 与原 `upper` / `lower`
   * 一一对应，旧渲染路径因此不需要改。
   */
  staves: number[][];
  staffInfo: BandStaffPlacement[];
  groups: BandSystemGroup[];
  measures: BandMeasurePlacement[];
  showsHeader: boolean;
  showsClef: boolean;
  /** 总谱惯例：每行谱表都在系统行首画拍号。 */
  showsTimeSignature: boolean;
  timeSignature: TimeSignature;
  keySignature: number;
  /** 每张谱表行首的谱号（下标 = 全局谱表号）。 */
  clefs: ClefSpec[];
}

/** 一份总谱的整体排版。 */
export interface BandLayout {
  systems: BandSystemPlacement[];
  /** 单个系统的高度（含系统间距）。 */
  systemHeight: number;
  /** 谱表总数（N）。 */
  staffCount: number;
  width: number;
  mode: BandShowMode;
}

/** 声部某张谱表在**小节起点**的谱号（`staffClefs` → `clef` → 乐器默认谱号）。 */
function bandStartClef(part: Part, measure: Measure | undefined, staff: number): ClefSpec {
  const explicit = measure?.staffClefs?.[staff];
  if (explicit) return toClefSpec(explicit, part.instrument?.clef[staff] ?? 'treble');
  if (staff === 0) return startClefOf(measure, partStaffClef(part, measure, 0));
  return toClefSpec(partStaffClef(part, measure, staff), part.instrument?.clef[0] ?? 'treble');
}

/**
 * 某张谱表在某个 tick 处生效的谱号。
 *
 * 与 `clefMapping.effectiveClefAt()` 的差别只有「换谱号带不带谱表号」：带
 * `staff` 的换谱号只影响那一行，没带的按旧语义影响整个声部（单谱表声部即唯一一行）。
 */
function bandClefAt(part: Part, measure: Measure, staff: number, tick: number): ClefSpec {
  let current = bandStartClef(part, measure, staff);
  for (const change of measureClefChanges(measure)) {
    if (change.staff !== undefined && change.staff !== staff) continue;
    if (tick >= change.offset) current = toClefSpec(change.clef, current.kind);
  }
  return current;
}

/** 声部里某张谱表在小节内的事件（按声部号组织，保持原顺序）。 */
function eventsOnStaff(measure: Measure, staff: number): NoteEvent[][] {
  return measure.events.map(voice => voice.filter(event => (event.staff ?? 0) === staff));
}

/** 该谱表在小节里是否多声部（决定符干固定朝向）。 */
function staffHasMultipleVoices(measure: Measure, staff: number): boolean {
  const voices = new Set<number>();
  for (const voice of eventsOnStaff(measure, staff)) {
    for (const event of voice) {
      if (event.kind !== 'note' || event.grace) continue;
      voices.add(event.voice);
      if (voices.size > 1) return true;
    }
  }
  return false;
}

/** 排一个小节里某件乐器的全部事件（按谱表分）。 */
function placeBandMeasureEvents(options: {
  part: Part;
  measure: Measure;
  x: number;
  width: number;
  baseStaff: number;
  layout: BandLayoutOptions;
  fifths: number;
  glyphs: Array<ClefGlyph & { staff: number }>;
  glyphWidth: number;
}): BandEventPlacement[] {
  const { part, measure, x, width, baseStaff, layout, fifths, glyphs, glyphWidth } = options;
  const staves = partStaffCount(part);
  const percussion = part.instrument?.notation === 'percussion';
  const usable = Math.max(1, width - layout.measurePadding * 2);
  const length = Math.max(1, measure.lengthTicks);
  const out: BandEventPlacement[] = [];

  for (let localStaff = 0; localStaff < staves; localStaff += 1) {
    const globalStaff = baseStaff + localStaff;
    const polyphonic = staffHasMultipleVoices(measure, localStaff);
    const staffGlyphs = glyphs.filter(glyph => glyph.staff === globalStaff);
    for (const voice of eventsOnStaff(measure, localStaff)) {
      let lastX = Number.NEGATIVE_INFINITY;
      for (const event of voice) {
        const ratio = event.offset / length;
        const shift = staffGlyphs.filter(glyph => glyph.tick <= event.offset).length * glyphWidth;
        let eventX = x + layout.measurePadding + ratio * usable + shift;
        eventX = Math.max(eventX, lastX + layout.minEventSpacing);
        lastX = eventX;
        const clefSpec = bandClefAt(part, measure, localStaff, event.offset);
        const pitches: BandPitchPlacement[] = event.pitches.map(pitch => {
          if (percussion) {
            // 鼓件不是音高：位置与符头形状按通用鼓谱约定查表（零音高换算）
            const position = percussionPositionOfMidi(pitch.midi);
            return {
              midi: pitch.midi,
              step: position.step,
              ledgers: ledgerSteps(position.step),
              accidental: undefined,
              tieToNext: pitch.tieToNext ?? false,
              head: position.head
            };
          }
          const displayMidi = displayMidiOf(part, pitch.midi, layout.mode);
          // 移调只动八度时（±12）拼写字母不变，可以继续用覆盖数据的 spelling；
          // 一旦发生非八度移调，spelling 会指到错误的音级，此时一律按调号重拼。
          const spelling = displayMidi === pitch.midi ? pitch.spelling : undefined;
          const step = staffStep(displayMidi, clefSpec, fifths, spelling);
          return {
            midi: pitch.midi,
            step,
            ledgers: ledgerSteps(step),
            accidental: pitch.accidental,
            tieToNext: pitch.tieToNext ?? false,
            head: 'normal' as PercussionHead
          };
        });
        const head: PercussionHead = pitches[0]?.head ?? 'normal';
        out.push({
          event,
          x: Math.min(x + width - layout.measurePadding, eventX),
          pitches,
          voice: event.voice ?? 0,
          staff: globalStaff,
          partId: part.id,
          head,
          stem: stemDirectionFor(
            pitches.map(pitch => pitch.step),
            event.voice ?? 0,
            polyphonic
          ),
          clef: clefSpec.kind,
          clefSpec
        });
      }
    }
  }
  return out.sort((a, b) => a.x - b.x || a.staff - b.staff);
}

/** 一个小节里这张谱表的内容量（事件数，用于定宽）。 */
function measureEventCount(measure: Measure | undefined, staff: number): number {
  if (!measure) return 0;
  let count = 0;
  for (const voice of measure.events) for (const event of voice) if ((event.staff ?? 0) === staff) count += 1;
  return count;
}

/**
 * 总谱排版。
 *
 * 与 `layoutPart` + `mergeGrandStaffSystems` 的关系：
 *  - 钢琴路径仍走原来那两个函数（两谱表专用，几何被 PDF 对位锁死，不动）；
 *  - 总谱走这一条：N 行谱表一个系统，**小节宽度按“本小节所有乐器里内容最多/最长者”
 *    统一算一次**，所有乐器共用同一个 `width` / `barlineX` —— 纵向小节线因此天然对齐，
 *    这就是总谱排版的核心规则（不是把每件乐器各自排一遍再硬对齐）。
 */
export function layoutBandScore(score: BandScore, options: BandLayoutOptions = DEFAULT_BAND_LAYOUT): BandLayout {
  const lineGap = options.lineGap;
  const staffHeight = lineGap * 4;
  const measureCount = score.parts.reduce((max, part) => Math.max(max, part.measures.length), 0);
  const perSystem = Math.max(1, options.measuresPerSystem);

  // 全局谱表号：各声部按顺序接着排（piano 占 0/1，guitar 2，bass 3，drum 4）
  const groups: Array<{ part: Part; baseStaff: number; staves: number }> = [];
  let staffCount = 0;
  for (const part of score.parts) {
    const staves = partStaffCount(part);
    groups.push({ part, baseStaff: staffCount, staves });
    staffCount += staves;
  }
  if (staffCount === 0) staffCount = 1;

  /** 系统内一行谱表的垂直位置（自上而下）：组内用 braceGap，组间用 groupGap。 */
  const staffTops: number[] = [];
  let cursor = lineGap;
  let index = 0;
  for (const group of groups) {
    for (let localStaff = 0; localStaff < group.staves; localStaff += 1) {
      if (localStaff > 0) cursor += options.braceGap;
      else if (index > 0) cursor += options.groupGap;
      staffTops.push(cursor);
      cursor += staffHeight;
      index += 1;
    }
  }
  const contentHeight = cursor;
  const systemHeight = contentHeight + options.groupGap;

  const headerPadding = options.headerPadding ?? 0;
  const contentWidth = options.systemWidth - options.headerWidth - headerPadding;
  const glyphWidth = lineGap * 3.4;

  const systems: BandSystemPlacement[] = [];
  /**
   * 跨系统延续的谱号状态（每个全局谱表一份）。
   *
   * 初值必须是**各谱表第一小节的实际谱号**（钢琴下谱表是 bass、鼓是 percussion）：
   * 若统一按 treble 起，第一小节就会误判「换了谱号」而在行首之外再补一个谱号图形。
   */
  const runningClefs: ClefSpec[] = [];
  for (const group of groups) {
    for (let localStaff = 0; localStaff < group.staves; localStaff += 1) {
      runningClefs.push(bandStartClef(group.part, group.part.measures[0], localStaff));
    }
  }
  while (runningClefs.length < staffCount) runningClefs.push({ kind: 'treble', octaveShift: 0 });

  for (let start = 0; start < measureCount; start += perSystem) {
    const length = Math.min(perSystem, measureCount - start);
    const indices: number[] = [];
    for (let i = 0; i < length; i += 1) indices.push(start + i);

    const y = systems.length * systemHeight;
    const staffLines = staffTops.map(top => [0, 1, 2, 3, 4].map(step => y + top + step * lineGap));

    // 小节宽度：本小节所有乐器中「最长 / 内容最多」的那个说了算
    const ticks = indices.map(i => {
      let max = 1;
      for (const group of groups) max = Math.max(max, group.part.measures[i]?.lengthTicks ?? 0);
      return Math.max(1, max);
    });
    const densities = indices.map(i => {
      let max = 1;
      for (const group of groups) {
        for (let localStaff = 0; localStaff < group.staves; localStaff += 1) {
          max = Math.max(max, measureEventCount(group.part.measures[i], localStaff));
        }
      }
      return max;
    });
    const maxTicks = Math.max(...ticks, 1);
    const maxDensity = Math.max(...densities, 1);
    const weights = indices.map((_, i) => 0.6 + 0.2 * (ticks[i]! / maxTicks) + 0.2 * (densities[i]! / maxDensity));
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const minimums = densities.map(count => count * options.minEventSpacing + options.measurePadding * 2);
    const minimumSum = minimums.reduce((sum, value) => sum + value, 0);
    const rawWidths = weights.map(weight => (weight / weightSum) * contentWidth);
    const widths =
      minimumSum >= contentWidth
        ? minimums.map(value => (contentWidth * value) / minimumSum)
        : rawWidths.map((raw, i) => {
            const extra = contentWidth - minimumSum;
            return minimums[i]! + extra * (raw / weightSum);
          });
    const widthTotal = widths.reduce((sum, value) => sum + value, 0) || 1;
    const scale = contentWidth / widthTotal;

    let measureX = options.headerWidth + headerPadding;
    const placed: BandMeasurePlacement[] = [];
    for (let i = 0; i < indices.length; i += 1) {
      const measureIndex = indices[i]!;
      const width = Math.max(lineGap * 8, widths[i]! * scale);
      const glyphs: Array<ClefGlyph & { staff: number }> = [];
      const staves: BandStaffMeasure[] = [];
      const restStaves: number[] = [];
      const reference = groups[0]?.part.measures[measureIndex];

      for (const group of groups) {
        const measure = group.part.measures[measureIndex];
        for (let localStaff = 0; localStaff < group.staves; localStaff += 1) {
          const globalStaff = group.baseStaff + localStaff;
          if (!measure) continue;
          // 行首谱号画在 header 里；小节中途换了谱号才在谱面里补画
          const startClef = bandStartClef(group.part, measure, localStaff);
          if (!clefSpecEquals(startClef, runningClefs[globalStaff]!)) {
            glyphs.push({ x: measureX + 2, tick: 0, clef: startClef.kind, clefSpec: startClef, staff: globalStaff });
          }
          const usable = Math.max(1, width - options.measurePadding * 2);
          for (const change of measureClefChanges(measure)) {
            if (change.staff !== undefined && change.staff !== localStaff) continue;
            const shift = glyphs.filter(glyph => glyph.staff === globalStaff).length * glyphWidth;
            glyphs.push({
              x:
                measureX + options.measurePadding + (change.offset / Math.max(1, measure.lengthTicks)) * usable + shift,
              tick: change.offset,
              clef: toClefSpec(change.clef, startClef.kind).kind,
              clefSpec: toClefSpec(change.clef, startClef.kind),
              staff: globalStaff
            });
          }
        }
      }

      const allEvents: BandEventPlacement[] = [];
      for (const group of groups) {
        const measure = group.part.measures[measureIndex];
        if (!measure) {
          for (let localStaff = 0; localStaff < group.staves; localStaff += 1)
            restStaves.push(group.baseStaff + localStaff);
          continue;
        }
        for (let localStaff = 0; localStaff < group.staves; localStaff += 1) {
          const globalStaff = group.baseStaff + localStaff;
          if (eventsOnStaff(measure, localStaff).every(voice => voice.length === 0)) restStaves.push(globalStaff);
        }
        allEvents.push(
          ...placeBandMeasureEvents({
            part: group.part,
            measure,
            x: measureX,
            width,
            baseStaff: group.baseStaff,
            layout: options,
            fifths: measure.keySignature,
            glyphs,
            glyphWidth
          })
        );
      }

      for (let staff = 0; staff < staffCount; staff += 1) {
        const staffEvents = allEvents.filter(item => item.staff === staff);
        const owner = groups.find(group => staff >= group.baseStaff && staff < group.baseStaff + group.staves);
        const measure = owner?.part.measures[measureIndex];
        if (!measure) {
          staves.push({ events: [], beams: [] });
          continue;
        }
        const localStaff = staff - owner!.baseStaff;
        // `computeBeams` 的 polyphonic 判定读的是 measure 里的 staff 号，所以用声部内的
        // 局部谱表号喂它，算完再把符杠的 staff 换回全局谱表号。
        const local = staffEvents.map(item => ({ ...item, staff: localStaff }));
        const beams = computeBeams(local, measure, score.ticksPerQuarter).map(beam => ({
          ...beam,
          id: `${beam.id}-${staff}`,
          staff
        }));
        staves.push({ events: staffEvents, beams });
      }

      placed.push({
        index: measureIndex,
        x: measureX,
        width,
        barlineX: measureX + width,
        numberX: measureX + 3,
        barlineRight: reference?.barlineRight,
        staves,
        clefGlyphs: glyphs,
        restStaves,
        timeSignature: reference?.timeSignature ?? { num: 4, den: 4 }
      });

      measureX += width;
    }

    // 谱号状态推进到本系统结束（供下一系统判断「行首是否要补画」）
    for (const group of groups) {
      const lastMeasure = group.part.measures[indices[indices.length - 1]!];
      for (let localStaff = 0; localStaff < group.staves; localStaff += 1) {
        const globalStaff = group.baseStaff + localStaff;
        if (!lastMeasure) continue;
        let current = bandStartClef(group.part, lastMeasure, localStaff);
        for (const change of measureClefChanges(lastMeasure)) {
          if (change.staff !== undefined && change.staff !== localStaff) continue;
          current = toClefSpec(change.clef, current.kind);
        }
        runningClefs[globalStaff] = current;
      }
    }

    const firstMeasure = groups[0]?.part.measures[indices[0]!];
    const systemGroups: BandSystemGroup[] = groups.map(group => ({
      partId: group.part.id,
      instrument: group.part.instrument ?? {
        id: group.part.id,
        name: 'band.instrument.unknown',
        staves: group.staves,
        clef: Array.from({ length: group.staves }, () => 'treble' as Clef),
        transposition: 0,
        notation: 'pitched'
      },
      firstStaff: group.baseStaff,
      lastStaff: group.baseStaff + group.staves - 1,
      brace: group.staves > 1
    }));

    systems.push({
      index: systems.length,
      y,
      staves: staffLines,
      staffInfo: groups.flatMap(group =>
        Array.from({ length: group.staves }, (_, localStaff) => ({
          partId: group.part.id,
          staff: localStaff,
          globalStaff: group.baseStaff + localStaff,
          lines: staffLines[group.baseStaff + localStaff]!
        }))
      ),
      groups: systemGroups,
      measures: placed,
      showsHeader: systems.length === 0,
      showsClef: true,
      showsTimeSignature: true,
      timeSignature: firstMeasure?.timeSignature ?? { num: 4, den: 4 },
      keySignature: firstMeasure?.keySignature ?? 0,
      clefs: staffLines.map((_, staff) => {
        const owner = groups.find(group => staff >= group.baseStaff && staff < group.baseStaff + group.staves);
        if (!owner) return { kind: 'treble', octaveShift: 0 } as ClefSpec;
        const measure = owner.part.measures[indices[0]!];
        return bandStartClef(owner.part, measure, staff - owner.baseStaff);
      })
    });
  }

  return { systems, systemHeight, staffCount, width: options.systemWidth, mode: options.mode };
}

/** 系统里某件乐器的谱表行（按全局谱表号升序）。 */
export function bandGroupStaves(system: BandSystemPlacement, partId: string): BandStaffPlacement[] {
  return system.staffInfo.filter(info => info.partId === partId);
}

/** 总谱里最底下一行谱表的 y（用来放力度 / 鼓谱图例）。 */
export function bandBottomStaffY(system: BandSystemPlacement): number {
  return system.staves[system.staves.length - 1]?.[4] ?? system.y;
}
