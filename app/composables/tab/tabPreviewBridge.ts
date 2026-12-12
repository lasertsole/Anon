/**
 * 编辑器预览事件桥（纯状态，不碰 UI / Tone）。
 *
 * 编辑器页（`index.vue`）持有 `viewMode` / `tabScore` / `drumScore`，播放条
 * （`PlayerBar.vue`）是另一个组件、只关心「现在该播什么」。两边不直接传 props，
 * 而是通过这一份模块级状态对齐：
 *  - 编辑器页同步 `setTabPreviewEvents()`：吉他 / 贝斯 / 鼓视图喂各自的事件，
 *    钢琴视图喂 `null`；
 *  - 播放条读到非 null 就走 `playPreviewEvents()`，null 才回落到钢琴 `notes`。
 *
 * `null` 与 `[]` 的区别是刻意的：非钢琴视图即使还没有音符，也不能偷偷去弹钢琴谱。
 * `voice` 决定同一条排程用哪种音色（钢琴三角波 / 贝斯锯齿 / 合成鼓组）。
 */
import { readonly, ref, type Ref } from 'vue';
import type { PreviewEvent } from '../audio/previewTimeline.ts';

/** 非钢琴视图的预览音色（与 `useTonePreview.PreviewVoiceName` 同构）。 */
export type EditorPreviewVoice = 'synth' | 'guitar' | 'bass' | 'drum';

/** 当前非钢琴视图的预览事件；null = 钢琴视图。 */
const tabPreviewEvents = ref<PreviewEvent[] | null>(null);
/** 当前非钢琴视图的预览音色。 */
const tabPreviewVoice = ref<EditorPreviewVoice>('synth');

/**
 * 编辑器页同步当前视图的播放数据与音色（null 表示回到钢琴视图）。
 *
 * @param events 预览事件；null = 钢琴视图
 * @param voice  音色，默认钢琴（吉他沿用原行为）
 */
export function setTabPreviewEvents(events: PreviewEvent[] | null, voice: EditorPreviewVoice = 'synth'): void {
  tabPreviewEvents.value = events;
  tabPreviewVoice.value = voice;
}

/** 只读句柄（播放条用）。 */
export function useTabPreviewBridge(): {
  tabPreviewEvents: Readonly<Ref<PreviewEvent[] | null>>;
  tabPreviewVoice: Readonly<Ref<EditorPreviewVoice>>;
} {
  return { tabPreviewEvents: readonly(tabPreviewEvents), tabPreviewVoice: readonly(tabPreviewVoice) };
}
