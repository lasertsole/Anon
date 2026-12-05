/**
 * 符头几何：所有尺寸以 lineGap（相邻五线谱线的间距）为单位。
 *
 * 目标来自原谱 pathetique-3-let.pdf 第 2 页（300dpi）：线间距 21px，
 * 实心符头包围盒 25×21px → 宽 1.19×lineGap、高 1.00×lineGap。
 * 旋转 -12° 后，带描边的椭圆包围盒会同时受 rx/ry 与 stroke 影响，
 * 所以这里统一给出比例常量与包围盒计算，模板和测试共用同一套数字。
 */

/** 主符头（实心/空心共用）水平半径比例。 */
export const NOTEHEAD_RX_RATIO = 0.565;
/** 主符头垂直半径比例。 */
export const NOTEHEAD_RY_RATIO = 0.47;
/** 符头倾角（度）。 */
export const NOTEHEAD_TILT_DEG = -12;
/** 实心符头描边 = lineStroke × 该比例（lineStroke = lineGap / 12）。 */
export const SOLID_NOTEHEAD_STROKE_RATIO = 0.7;
/** 空心符头描边 = lineStroke × 该比例（需要更粗的轮廓才读得清）。 */
export const HOLLOW_NOTEHEAD_STROKE_RATIO = 0.95;
/** 装饰音符头按主符头的 0.65 倍缩放，形状比例保持一致。 */
export const GRACE_NOTEHEAD_SCALE = 0.65;
export const GRACE_NOTEHEAD_RX_RATIO = NOTEHEAD_RX_RATIO * GRACE_NOTEHEAD_SCALE;
export const GRACE_NOTEHEAD_RY_RATIO = NOTEHEAD_RY_RATIO * GRACE_NOTEHEAD_SCALE;

export interface NoteheadBox {
  /** 旋转 + 描边后的轴对齐包围盒宽（与 lineGap 同单位）。 */
  width: number;
  /** 旋转 + 描边后的轴对齐包围盒高。 */
  height: number;
}

/** 旋转椭圆按轴对齐包围盒展开：2·√((a·cosθ)² + (b·sinθ)²) 等。 */
export function noteheadBox(options: {
  rx: number;
  ry: number;
  /** 描边宽度（不是半径）；无描边的装饰音传 0。 */
  stroke: number;
  tiltDeg?: number;
}): NoteheadBox {
  const theta = Math.abs(((options.tiltDeg ?? NOTEHEAD_TILT_DEG) * Math.PI) / 180);
  const a = options.rx + options.stroke / 2;
  const b = options.ry + options.stroke / 2;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    width: 2 * Math.hypot(a * cos, b * sin),
    height: 2 * Math.hypot(a * sin, b * cos)
  };
}
