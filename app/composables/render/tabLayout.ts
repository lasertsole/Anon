/**
 * 六线谱布局引擎：把 TabScore 变成可以直接画的一堆坐标。
 *
 * 与钢琴的 `scoreLayout.ts` 是**两套并列的纯函数**，刻意不共享内部实现：
 *  - 钢琴按「谱号 + 调号 -> 全音阶步进」定位，TAB 没有谱号，纵向位置就是弦号；
 *  - 品位数字的宽度随位数变化（1 位 vs 2 位），最小间距必须按实际墨迹宽度算，
 *    不能沿用五线谱的固定 `minEventSpacing`；
 *  - 横向位置仍然按节奏（offset / 小节长度）算，这一点与钢琴谱同构。
 *
 * 纯函数、无 Vue 依赖（渲染组件只负责把数字画成 SVG），可被 Node 测试。
 */
import { mainTabStaff, type TabMeasure, type TabNote, type TabScore, type TabStaff } from '../tab/tabModel.ts';

/** TAB 排版参数（单位皆为 SVG 用户单位）。 */
export interface TabLayoutOptions {
  /** 系统（一行六线谱）宽度。 */
  systemWidth: number;
  /** 相邻弦线间距（TAB 比五线谱略宽，因为数字要塞进线间）。 */
  lineGap: number;
  /** 两行六线谱之间的额外留白。 */
  systemGap: number;
  /** 每行放几个小节。 */
  measuresPerSystem: number;
  /** 行首竖线的 x。 */
  headerWidth: number;
  /** 行首竖线之后、第一个小节之前的宽度（TAB 字样 + 拍号）。 */
  headerPadding: number;
  /** 小节左右内边距。 */
  measurePadding: number;
  /** 相邻两个品位数字之间的最小视觉间隙。 */
  minFretGap: number;
  /** 单个数字的宽度 = lineGap * digitWidthRatio（等宽字体近似）。 */
  digitWidthRatio: number;
  /** 数字左右白底的内边距合计 = lineGap * digitPaddingRatio。 */
  digitPaddingRatio: number;
}

/**
 * 默认 TAB 排版参数。
 *
 * `lineGap` 取 10（钢琴谱是 9）：品位数字高约 1 个线间距，线间距太小数字会压线。
 * `headerPadding` 取 72：TAB 字样（3.4 个线间距）+ 拍号（2.2）+ 间隙（1.5），
 * 比钢琴谱的 80 略窄——六线谱没有调号。
 */
export const DEFAULT_TAB_LAYOUT: TabLayoutOptions = {
  systemWidth: 1200,
  lineGap: 10,
  systemGap: 70,
  measuresPerSystem: 4,
  headerWidth: 78,
  headerPadding: 72,
  measurePadding: 10,
  minFretGap: 9,
  digitWidthRatio: 0.62,
  digitPaddingRatio: 0.24
};

/** 六线谱弦数。 */
export const TAB_STRINGS = 6;

/** 弦线 y：1 弦（高音 e）在最上，6 弦（低音 E）在最下。 */
export function stringLineY(top: number, lineGap: number, string: number): number {
  return top + (string - 1) * lineGap;
}

/** 品位数字的位数（0 / 7 -> 1，12 / 24 -> 2）。 */
export function fretDigits(fret: number): number {
  return String(Math.max(0, Math.round(fret))).length;
}

/** 单个数字的墨迹宽度（不含白底内边距）。 */
export function fretDigitWidth(fret: number, options: TabLayoutOptions = DEFAULT_TAB_LAYOUT): number {
  return options.lineGap * options.digitWidthRatio * fretDigits(fret);
}

/** 数字白底框宽度（含左右内边距）。 */
export function fretBoxWidth(fret: number, options: TabLayoutOptions = DEFAULT_TAB_LAYOUT): number {
  return fretDigitWidth(fret, options) + options.lineGap * options.digitPaddingRatio;
}

/**
 * 一个事件占的横向宽度：取和弦里最宽的数字（纵向排列不累加宽度）。
 * 休止没有数字，按 `lineGap * 1.2` 预留。
 */
export function tabEventWidth(note: TabNote, options: TabLayoutOptions = DEFAULT_TAB_LAYOUT): number {
  if (note.frets.length === 0) return options.lineGap * 1.2;
  return Math.max(...note.frets.map(fret => fretBoxWidth(fret.fret, options)));
}

/** 一个品位数字的绘制信息。 */
export interface TabFretPlacement {
  /** 弦号 1..6。 */
  string: number;
  /** 品位。 */
  fret: number;
  /** 要画的文本（`0` / `7` / `12`）。 */
  text: string;
  /** 数字中心 x（与所在事件共用）。 */
  x: number;
  /** 弦线 y。 */
  y: number;
  /** 文本基线 y（显式偏移，避免 `dominant-baseline` 的浏览器差异）。 */
  baselineY: number;
  /** 遮住弦线的白底矩形。 */
  box: { x: number; y: number; width: number; height: number };
  tieToNext: boolean;
}

/** 一个事件（单音 / 和弦 / 休止）在谱面上的位置。 */
export interface TabEventPlacement {
  note: TabNote;
  /** 事件中心 x。 */
  x: number;
  /** 事件占的横向宽度。 */
  width: number;
  /** 各弦上的数字（按弦号 6 -> 1 排列，便于从下往上画白底）。 */
  frets: TabFretPlacement[];
}

/** 一个小节的位置。 */
export interface TabMeasurePlacement {
  index: number;
  /** 小节左边缘 x。 */
  x: number;
  width: number;
  /** 右小节线 x。 */
  barlineX: number;
  events: TabEventPlacement[];
  /** 小节号文本锚点。 */
  numberX: number;
  barlineRight: TabMeasure['barlineRight'];
}

/** 一个系统（一行六线谱）。 */
export interface TabSystemPlacement {
  index: number;
  /** 系统顶部 y（第 1 弦线的 y）。 */
  y: number;
  /** 6 条弦线的 y（从 1 弦到 6 弦）。 */
  stringLines: number[];
  measures: TabMeasurePlacement[];
  showsHeader: boolean;
  showsTimeSignature: boolean;
  timeSignature: TabMeasure['timeSignature'];
}

/** 一份六线谱的完整排版结果。 */
export interface TabLayout {
  systems: TabSystemPlacement[];
  /** 一个系统（含行间距）的总高度。 */
  systemHeight: number;
  /** 谱面宽度（= systemWidth）。 */
  width: number;
  lineGap: number;
  headerWidth: number;
  headerPadding: number;
  /** 弦数（固定 6，导出给渲染层画线）。 */
  stringCount: number;
}

/** 把一个小节里的事件排成 x 坐标（按节奏定位 + 按数字宽度避让）。 */
function placeMeasureEvents(
  measure: TabMeasure,
  x: number,
  width: number,
  top: number,
  options: TabLayoutOptions
): TabEventPlacement[] {
  const lineGap = options.lineGap;
  const usable = Math.max(1, width - options.measurePadding * 2);
  const length = Math.max(1, measure.lengthTicks);
  const startX = x + options.measurePadding;
  const rightLimit = x + width - options.measurePadding;
  const out: TabEventPlacement[] = [];

  for (let voice = 0; voice < measure.events.length; voice += 1) {
    const notes = measure.events[voice]!;
    let lastX = Number.NEGATIVE_INFINITY;
    let lastWidth = 0;
    for (const note of notes) {
      const ratio = note.offset / length;
      const noteWidth = tabEventWidth(note, options);
      const rhythmic = startX + ratio * usable;
      // 避让：数字的墨迹之间至少留 minFretGap（固定间距会让两个 2 位数字糊在一起）
      const avoided =
        lastX === Number.NEGATIVE_INFINITY ? rhythmic : lastX + lastWidth / 2 + options.minFretGap + noteWidth / 2;
      let eventX = Math.max(rhythmic, avoided);
      eventX = Math.min(rightLimit - noteWidth / 2, eventX);
      lastX = eventX;
      lastWidth = noteWidth;
      out.push({
        note,
        x: eventX,
        width: noteWidth,
        frets: note.frets
          // 从 6 弦（下）到 1 弦（上）排列，白底按这个顺序画
          .slice()
          .sort((a, b) => b.string - a.string)
          .map(fret => {
            const y = stringLineY(top, lineGap, fret.string);
            const boxWidth = fretBoxWidth(fret.fret, options);
            const boxHeight = lineGap * 1.0;
            return {
              string: fret.string,
              fret: fret.fret,
              text: String(fret.fret),
              x: eventX,
              y,
              baselineY: y + lineGap * 0.38,
              box: {
                x: eventX - boxWidth / 2,
                y: y - boxHeight / 2,
                width: boxWidth,
                height: boxHeight
              },
              tieToNext: fret.tieToNext ?? false
            };
          })
      });
    }
  }

  // 溢出压缩：若最后一个数字的右边缘超出小节，把所有事件按比例压回可用区间。
  // 压回后可能小于 minFretGap，渲染仍然可读（数字有白底），总比压到下一小节好。
  const last = out[out.length - 1];
  if (last) {
    const overflow = last.x + last.width / 2 - rightLimit;
    if (overflow > 0) {
      const span = last.x - startX;
      if (span > 0) {
        const scale = Math.max(0.1, (span - overflow) / span);
        for (const event of out) {
          const nextX = startX + (event.x - startX) * scale;
          const delta = nextX - event.x;
          event.x = nextX;
          for (const fret of event.frets) {
            fret.x = nextX;
            fret.box.x += delta;
          }
        }
      }
    }
  }

  out.sort((a, b) => a.x - b.x);
  return out;
}

/**
 * 给一个六线谱表排版。
 *
 * 小节宽度以「等宽」为基准、按时值轻微修正（弱起小节略窄），与钢琴谱的
 * `weights = 0.8 + 0.2 * (ticks/maxTicks)` 完全同一套口径，翻页时两边的
 * 小节落点一致，切视图不会「跳行」。
 */
export function layoutTabStaff(staff: TabStaff, options: TabLayoutOptions = DEFAULT_TAB_LAYOUT): TabLayout {
  const lineGap = options.lineGap;
  const perSystem = Math.max(1, options.measuresPerSystem);
  const staffHeight = lineGap * (TAB_STRINGS - 1);
  const systemHeight = staffHeight + options.systemGap;
  const contentWidth = options.systemWidth - options.headerWidth - options.headerPadding;
  const measures = staff.measures;
  const systems: TabSystemPlacement[] = [];

  for (let start = 0; start < measures.length; start += perSystem) {
    const slice = measures.slice(start, start + perSystem);
    const systemIndex = systems.length;
    const y = systemIndex * systemHeight;
    const stringLines = Array.from({ length: TAB_STRINGS }, (_, index) => stringLineY(y, lineGap, index + 1));

    const maxTicks = Math.max(...slice.map(measure => measure.lengthTicks), 1);
    const weights = slice.map(measure => 0.8 + 0.2 * (measure.lengthTicks / maxTicks));
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const widthPerWeight = contentWidth / weightSum;

    let cursor = options.headerWidth + options.headerPadding;
    const placed: TabMeasurePlacement[] = [];
    for (let i = 0; i < slice.length; i += 1) {
      const measure = slice[i]!;
      const width = Math.max(lineGap * 8, weights[i]! * widthPerWeight);
      placed.push({
        index: measure.index,
        x: cursor,
        width,
        barlineX: cursor + width,
        events: placeMeasureEvents(measure, cursor, width, y, options),
        numberX: cursor + 3,
        barlineRight: measure.barlineRight
      });
      cursor += width;
    }

    systems.push({
      index: systemIndex,
      y,
      stringLines,
      measures: placed,
      showsHeader: true,
      // 与钢琴谱一致：只在第一行写拍号，换拍号时才重画
      showsTimeSignature:
        systemIndex === 0 ||
        slice[0]!.timeSignature.num !== measures[start - 1]?.timeSignature.num ||
        slice[0]!.timeSignature.den !== measures[start - 1]?.timeSignature.den,
      timeSignature: slice[0]!.timeSignature
    });
  }

  return {
    systems,
    systemHeight,
    width: options.systemWidth,
    lineGap,
    headerWidth: options.headerWidth,
    headerPadding: options.headerPadding,
    stringCount: TAB_STRINGS
  };
}

/** 给一份六线谱排版（只排主谱表；`.staves` 的第一项）。 */
export function layoutTabScore(score: TabScore, options: TabLayoutOptions = DEFAULT_TAB_LAYOUT): TabLayout {
  return layoutTabStaff(mainTabStaff(score), options);
}
