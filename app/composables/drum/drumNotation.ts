/**
 * 鼓谱记法：鼓件 → （五线谱位置, 符头形状）。
 *
 * 这份表是**通用鼓谱约定**的落地（Weinberg《Guide to Standardized Drumset
 * Notation》/ GM percussion map 的通行画法），不是本项目自创的排布：
 *
 * | 鼓件            | 位置（step）              | 符头 |
 * | --------------- | ------------------------- | ---- |
 * | kick 大鼓       | 最低间（下加一间，F 间）  | 实心 |
 * | floor 落地嗵    | 第二间（A 间）            | 实心 |
 * | snare 军鼓      | 第三间（C 间）            | 实心 |
 * | tom2 中嗵       | 第四线（D 线）             | 实心 |
 * | tom1 高嗵       | 第四间（E 间）            | 实心 |
 * | hihat 踩镲      | 第五线（F 线，最上线）    | ×    |
 * | ride 吊镲       | 上加一间（G 间）          | ×    |
 * | crash 强音镲    | 上加一线（A 线）          | ×    |
 *
 * step 的口径与 `scoreLayout.staffStep()` 完全一致：**0 = 最下面一条线**、8 = 最上面
 * 一条线，偶数在线、奇数在间；负数 / 大于 8 需要加线。所以“最低间”= 1、“第三间”
 * = 5、“第五线”= 8、“上加一间”= 9、「上加一线」= 10。
 *
 * 为什么 kick 画在“最低间”：标准鼓谱把大鼓写在谱表最下面那个间（F 间）里，
 * 而不是下加线上；这是与“snare 在第三间、hihat 在最上线”同一套固定位置约定。
 *
 * 纯数据 + 纯函数，无 Vue 依赖，可被 Node 直接 import。
 */
import { DRUM_MIDI, type DrumKind } from './drumModel.ts';

/** 符头形状：鼓用实心符头，镲用 ×。 */
export type PercussionHead = 'normal' | 'x';

/** 一件鼓在五线谱上的固定位置。 */
export interface PercussionPosition {
  /** 全音阶步进（0 = 最下面一条线，8 = 最上面一条线）。 */
  step: number;
  /** 符头形状。 */
  head: PercussionHead;
  /** 鼓件名的 i18n key（渲染层用 `t()` 解析，模块级常量不写死文案）。 */
  label: string;
}

/** 鼓件 → 谱面位置（通用鼓谱约定，见文件头表格）。 */
export const PERCUSSION_POSITIONS: Record<DrumKind, PercussionPosition> = {
  kick: { step: 1, head: 'normal', label: 'band.drum.kick' },
  floor: { step: 3, head: 'normal', label: 'band.drum.floor' },
  snare: { step: 5, head: 'normal', label: 'band.drum.snare' },
  tom2: { step: 6, head: 'normal', label: 'band.drum.tom2' },
  tom1: { step: 7, head: 'normal', label: 'band.drum.tom1' },
  hihat: { step: 8, head: 'x', label: 'band.drum.hihat' },
  ride: { step: 9, head: 'x', label: 'band.drum.ride' },
  crash: { step: 10, head: 'x', label: 'band.drum.crash' }
};

/**
 * GM 打击乐 key → 鼓件。
 *
 * 倒查表由 `DRUM_MIDI` 生成（唯一真值仍是 `drumModel.DRUM_MIDI`），这样“播放用的
 * key”与“谱面位置”不会各写一份编号。
 */
export const DRUM_KIND_BY_MIDI: Readonly<Record<number, DrumKind>> = Object.fromEntries(
  (Object.entries(DRUM_MIDI) as Array<[DrumKind, number]>).map(([kind, midi]) => [midi, kind])
);

/**
 * GM 打击乐 key → 谱面位置。
 *
 * 未知 key 退回第三间（snare 的位置）并给实心符头：渲染层宁可画一个位置普通、
 * 形状普通的符头，也不要把整个谱面算成 NaN。
 */
export function percussionPositionOfMidi(midi: number): PercussionPosition {
  const kind = DRUM_KIND_BY_MIDI[midi];
  if (kind) return PERCUSSION_POSITIONS[kind];
  return PERCUSSION_POSITIONS.snare;
}

/** 鼓件 → 谱面位置（直接按鼓件查表；未知名退回 snare）。 */
export function percussionPositionOfKind(kind: DrumKind): PercussionPosition {
  return PERCUSSION_POSITIONS[kind] ?? PERCUSSION_POSITIONS.snare;
}
