/**
 * 吉他视图的预览事件桥（纯状态，不碰 UI / Tone）。
 *
 * 编辑器页（`index.vue`）持有 `viewMode` / `tabScore`，播放条（`PlayerBar.vue`）
 * 是另一个组件、只关心「现在该播什么」。两边不直接传 props，而是通过这一份
 * 模块级状态对齐：
 *  - 编辑器页同步 `setTabPreviewEvents()`：吉他视图 = `tabToPreviewEvents(tabScore)`，
 *    空谱 = `[]`，钢琴视图 = `null`；
 *  - 播放条读到非 null 就走 `playPreviewEvents()`，null 才回落到钢琴 `notes`。
 *
 * `null` 与 `[]` 的区别是刻意的：吉他视图即使还没有音符，也不能偷偷去弹钢琴谱。
 */
import { readonly, ref, type Ref } from 'vue';
import type { PreviewEvent } from '../audio/previewTimeline.ts';

/** 当前吉他视图的预览事件；null = 不在吉他视图。 */
const tabPreviewEvents = ref<PreviewEvent[] | null>(null);

/** 编辑器页同步当前吉他视图的播放数据（null 表示回到钢琴视图）。 */
export function setTabPreviewEvents(events: PreviewEvent[] | null): void {
  tabPreviewEvents.value = events;
}

/** 只读句柄（播放条用）。 */
export function useTabPreviewBridge(): { tabPreviewEvents: Readonly<Ref<PreviewEvent[] | null>> } {
  return { tabPreviewEvents: readonly(tabPreviewEvents) };
}
