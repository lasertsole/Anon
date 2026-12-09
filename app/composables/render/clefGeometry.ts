/**
 * 谱号几何：把「谱号锚点必须落在哪条线上」变成可以直接算的规则。
 *
 * 为什么要有这个文件
 * ------------------
 * 谱号的 SVG（`assets/images/treble_clef.svg` / `bass_clef.svg`）都是 1024×1024 的
 * **正方形** viewBox，而图形本身在 viewBox 里既不居中、也不铺满。旧实现用
 *
 *   width  = lineGap * 2.6
 *   height = lineGap * 5.2（高音）/ 3.4（低音）
 *   preserveAspectRatio = "xMidYMid meet"
 *
 * 把图形塞进一个「窄高」的盒子里：`meet` 取 min(宽比, 高比)，正方形图形只会按
 * **宽度**缩放（2.6×线间距），`height` 完全没参与缩放，图形再在盒子里垂直居中。
 * 于是谱号只有 2.5 个线间距高（原谱约 7.5 个），纵向位置也随盒子高度漂移 ——
 * 这正是「谱号像个小记号、位置还不对」的根因。
 *
 * 现在的做法：`preserveAspectRatio="none"` + 正方形宽高（不变形），并用
 * **锚点比例**反推盒子位置：
 *
 *   y = 目标线 y − 锚点比例 × 盒子高度
 *
 * 锚点定义（乐理硬标准，不是经验值）：
 *  - 高音谱号 G(𝄞)：螺旋中心必须圈住**从下往上第二条线**（G 线，g¹）。
 *  - 低音谱号 F(𝄢)：两个圆点圆心连线的中点必须夹住**从下往上第四条线**（F 线，f）。
 *
 * 锚点比例怎么来的（可复现）
 * --------------------------
 * 把两个 SVG 用 `rsvg-convert` 渲染成 1024×1024 PNG，量墨迹与锚点：
 *  - 高音：墨迹 bbox x[304,687]、y[16,1009]；对封闭白区做连通域分析，最大的封闭区
 *    （螺旋内圈）重心 = (462.9, 638.9)。取 anchorY = 638.9。
 *  - 低音：路径里两个圆点是
 *      `M804.864 476.4672 m-50.176 0 a50.176 …` 与 `M804.864 227.6352 m-50.176 0 …`
 *    圆心 y = 476.4672 / 227.6352，中点 = 352.0512（= viewBox 的 34.38%）。
 *    两点圆心距 248.832 = 1 个线间距（两点分别落在 F 线上下两个「间」里）。
 *
 * 尺寸怎么定
 * ----------
 *  - 高音：墨迹高度 = 7.57 个线间距。原谱 `pathetique-3-a4.pdf` 第 1 页 300dpi：
 *    高音谱号墨迹 157px、五线谱线间距 20.75px → 157/20.75 = 7.57。
 *  - 低音：按「两圆点间距 = 1 个线间距」定标（乐理硬标准），即 viewBox 高 = 4.115
 *    个线间距，墨迹高约 3.29 个线间距。
 *
 * 纯函数、无 Vue 依赖，可被 Node 测试直接覆盖。
 */

export type { ClefKind } from '../scoreModel.ts';

/** 谱号字形种类。与 scoreModel 的 `Clef` 同义（这里 re-export，避免第三份定义）。 */
import type { ClefKind } from '../scoreModel.ts';

/** 两个谱号 SVG 的 viewBox 边长（正方形）。 */
export const CLEF_VIEW_BOX = 1024;

/**
 * 高音谱号墨迹高度（单位：线间距），量自原谱 PDF 第一页。
 * `pathetique-3-a4.pdf` 300dpi：谱号墨迹 y 763..919（157px），线间距 20.75px。
 */
const TREBLE_INK_HEIGHT_IN_LINE_GAPS = 7.57;

/** 低音谱号两个圆点的圆心 y（直接取自 bass_clef.svg 的 path）。 */
const BASS_DOT_Y = [227.6352, 476.4672] as const;

/** 低音谱号两圆点圆心距 —— 就是 1 个线间距（圆点分别落在 F 线上下的两个间里）。 */
const BASS_DOT_GAP = BASS_DOT_Y[1] - BASS_DOT_Y[0];

export interface ClefGlyphGeometry {
  /** 锚点（螺旋中心 / 两点中点）在 viewBox 坐标系里的 y。 */
  readonly anchorY: number;
  /** 墨迹包围盒（viewBox 坐标系）。 */
  readonly inkTop: number;
  readonly inkBottom: number;
  readonly inkLeft: number;
  readonly inkRight: number;
  /**
   * 盒子（viewBox）高度应为多少个线间距。
   * 盒子保持正方形（宽 = 高），这样 `preserveAspectRatio="none"` 也不会变形。
   */
  readonly heightInLineGaps: number;
}

/** 高音谱号：锚点 = 螺旋内圈重心。 */
const TREBLE: ClefGlyphGeometry = {
  anchorY: 638.9,
  inkTop: 16,
  inkBottom: 1009,
  inkLeft: 304,
  inkRight: 687,
  // 墨迹只占 viewBox 的 97.07%，所以盒子要比「目标墨迹高度」再高一点点。
  heightInLineGaps: TREBLE_INK_HEIGHT_IN_LINE_GAPS / ((1009 - 16 + 1) / CLEF_VIEW_BOX)
};

/** 低音谱号：锚点 = 两个圆点圆心的中点。 */
const BASS: ClefGlyphGeometry = {
  anchorY: (BASS_DOT_Y[0] + BASS_DOT_Y[1]) / 2,
  inkTop: 102,
  inkBottom: 920,
  inkLeft: 169,
  inkRight: 854,
  // 两圆点间距 = 1 个线间距 ⇒ viewBox 高 = 1024 / 248.832 个线间距。
  heightInLineGaps: CLEF_VIEW_BOX / BASS_DOT_GAP
};

/**
 * C 谱号（alto / tenor 共用同一个字形 `c_clef.svg`）。
 *
 * 与高音/低音谱号不同，C 谱号的**字形完全相同、锚点线不同**：中间那对手臂收成的
 * 尖点所在水平线就是 C 线（中央 C）。所以这里是一份几何 + 两个锚点下标：
 *  - alto：C 线 = 第三线（中线，staffLines[2]）；
 *  - tenor：C 线 = 第四线（自下而上第 4 条，staffLines[1]）。
 *
 * 数值来自 `c_clef.svg` 的笔画几何：中心线 x[404,636] y[286,738]，
 * `stroke-width 52` + 圆头 ⇒ 墨迹每边外扩 26（x 378..660、y 260..764），
 * 锚点（中线）y = 512。与原谱同口径：C 谱号墨迹高约 4.6 个线间距。
 */
const C_INK_HEIGHT_IN_LINE_GAPS = 4.6;
const C_CLEF: ClefGlyphGeometry = {
  anchorY: 512,
  inkTop: 260,
  inkBottom: 764,
  inkLeft: 378,
  inkRight: 660,
  heightInLineGaps: C_INK_HEIGHT_IN_LINE_GAPS / ((764 - 260 + 1) / CLEF_VIEW_BOX)
};

export const CLEF_GEOMETRY: Record<ClefKind, ClefGlyphGeometry> = {
  treble: TREBLE,
  bass: BASS,
  alto: C_CLEF,
  tenor: C_CLEF,
  /**
   * 打击谱号（中性谱号）：**没有 SVG 字形**，渲染层用两条实心竖线画（见
   * `BandScorePage.vue` 的 `percussionClefBars`）。这里给的几何只用于让这张表
   * 保持「全 ClefKind 覆盖」，并让 `clefBox()` 之类的通用调用有确定的盒子：
   * 墨迹取竖线的包围盒（高 ≈ 2 个线间距，宽 ≈ 0.75 个线间距），锚点在中线。
   */
  percussion: {
    anchorY: 512,
    inkTop: 256,
    inkBottom: 768,
    inkLeft: 396,
    inkRight: 628,
    // (768 - 256 + 1) / 1024 ≈ 0.5 ⇒ 盒子 4 个线间距时墨迹正好 2 个线间距。
    heightInLineGaps: 4
  }
};

/**
 * 锚线在五线谱 `staffLines`（自上而下 0..4）里的下标。
 *  - 高音 = 从下往上第 2 条 = 3（G 线）；
 *  - 低音 = 从下往上第 4 条 = 1（F 线）；
 *  - alto = 从下往上第 3 条 = 2（中线，C 线）；
 *  - tenor = 从下往上第 4 条 = 1（C 线）。
 *
 * 统一写成 `5 - 从下往上第几条`，四者不再各写一个魔法数字。
 */
const ANCHOR_LINE_FROM_BOTTOM: Record<ClefKind, number> = { treble: 2, bass: 4, alto: 3, tenor: 4, percussion: 3 };

export function clefAnchorLineIndex(clef: ClefKind): number {
  return 5 - (ANCHOR_LINE_FROM_BOTTOM[clef] ?? 2);
}

/** 锚点在 viewBox 高度里的比例（0..1）。 */
export function clefAnchorRatio(clef: ClefKind): number {
  return CLEF_GEOMETRY[clef].anchorY / CLEF_VIEW_BOX;
}

/** 谱号盒子（= 图形）高度，单位与 `lineGap` 一致。 */
export function clefBoxHeight(clef: ClefKind, lineGap: number): number {
  return CLEF_GEOMETRY[clef].heightInLineGaps * lineGap;
}

/** 墨迹高度（用于测试 / 布局自检）。 */
export function clefInkHeight(clef: ClefKind, lineGap: number): number {
  const geometry = CLEF_GEOMETRY[clef];
  const ratio = (geometry.inkBottom - geometry.inkTop + 1) / CLEF_VIEW_BOX;
  return clefBoxHeight(clef, lineGap) * ratio;
}

/** 墨迹宽度（用于给调号让位）。 */
export function clefInkWidth(clef: ClefKind, lineGap: number): number {
  const geometry = CLEF_GEOMETRY[clef];
  return (clefBoxHeight(clef, lineGap) * (geometry.inkRight - geometry.inkLeft + 1)) / CLEF_VIEW_BOX;
}

/** 一个可以原样喂给 SVG `<image>` 的盒子。 */
export interface ClefBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** 锚点实际落到的 y（按构造等于 `targetLineY`）。 */
  anchorY: number;
  /** 墨迹四边，方便断言「谱号有没有压到调号 / 音符」。 */
  inkLeft: number;
  inkRight: number;
  inkTop: number;
  inkBottom: number;
}

/**
 * 算出谱号图形盒子的位置与尺寸。
 *
 * @param clef        谱号种类
 * @param lineGap     五线谱线间距
 * @param targetLineY 锚点要落在的那条线的 y（高音 = G 线，低音 = F 线）
 * @param inkLeftX    谱号**墨迹**左边缘要放到的 x（不是盒子左边缘：正方形 viewBox
 *                    左右各有约 30% 的空白，直接拿盒子左边当「谱号左边缘」会留出
 *                    一大块空白，谱号看起来偏右）
 */
export function clefBox(clef: ClefKind, lineGap: number, targetLineY: number, inkLeftX: number): ClefBox {
  const geometry = CLEF_GEOMETRY[clef];
  const height = clefBoxHeight(clef, lineGap);
  const width = height;
  const y = targetLineY - clefAnchorRatio(clef) * height;
  const x = inkLeftX - (geometry.inkLeft / CLEF_VIEW_BOX) * width;
  return {
    x,
    y,
    width,
    height,
    anchorY: y + clefAnchorRatio(clef) * height,
    inkLeft: x + (geometry.inkLeft / CLEF_VIEW_BOX) * width,
    inkRight: x + ((geometry.inkRight + 1) / CLEF_VIEW_BOX) * width,
    inkTop: y + (geometry.inkTop / CLEF_VIEW_BOX) * height,
    inkBottom: y + ((geometry.inkBottom + 1) / CLEF_VIEW_BOX) * height
  };
}

/**
 * 谱号盒子沿竖直方向占到的区间（相对系统顶部），用于自检「有没有戳到另一行谱表」。
 * 这里只做纯几何，不涉及渲染。
 */
export function clefVerticalExtent(
  clef: ClefKind,
  lineGap: number,
  targetLineY: number
): { top: number; bottom: number } {
  const box = clefBox(clef, lineGap, targetLineY, 0);
  return { top: box.y, bottom: box.y + box.height };
}

/** 供测试断言：低音谱号两圆点的圆心 y（viewBox 坐标）。 */
export const BASS_DOT_CENTERS_Y: readonly number[] = BASS_DOT_Y;
