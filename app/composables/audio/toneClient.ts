/**
 * Tone.js 的懒加载入口。
 *
 * 为什么不在文件顶部 `import * as Tone from 'tone'`：
 *  - Tone 在模块求值阶段会碰 `window` / `AudioContext`，SSR 预渲染或 Node 测试里
 *    直接 import 会炸；动态 import 保证只有真正要发声时才加载。
 *  - 让 Vite 把 Tone 拆成独立 chunk，编辑器首屏不必等音频库下载。
 *
 * 注意：这里缓存的是 **模块**，不是 AudioContext。Tone 自己管理全局上下文，
 * 浏览器要求「用户手势之后才能出声」由调用方 `await Tone.start()` 负责。
 */

/** Tone 模块的类型（仅类型，构建时擦除）。 */
export type ToneModule = typeof import('tone');

let tonePromise: Promise<ToneModule> | null = null;

/** 懒加载 Tone（只加载一次）。 */
export function loadTone(): Promise<ToneModule> {
  if (!tonePromise) tonePromise = import('tone');
  return tonePromise;
}

/** Tone 是否已经加载完成（诊断用，不触发加载）。 */
export function isToneLoaded(): boolean {
  return tonePromise !== null;
}
