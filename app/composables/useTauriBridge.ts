/**
 * Tauri 桌面桥：只在 Tauri webview 里生效，浏览器下所有操作都是 no-op。
 *
 * 抽这一层的原因：CloseConfirmModal 需要在浏览器里也能安全渲染（开发 / 单测），
 * 直接 `import('@tauri-apps/api/...')` 在非 Tauri 环境会失败；这里统一检测并吞掉异常。
 */

/** 是否运行在 Tauri 桌面 webview 中（浏览器里为 false）。 */
export function isTauri(): boolean {
  if (!import.meta.client) return false;
  return '__TAURI_INTERNALS__' in window;
}

type CloseAction = 'minimize' | 'exit' | 'cancel';

/** 把用户在 modal 里的选择回传给 Rust 侧执行。 */
export async function answerClose(action: CloseAction, remember: boolean): Promise<void> {
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('close_answer', { action, remember });
  } catch (error) {
    console.warn('[useTauriBridge] close_answer failed', error);
  }
}

/** 监听 Rust 发来的关闭询问事件，返回取消监听的函数。 */
export async function onCloseRequested(handler: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  try {
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen('close-requested', () => handler());
    return unlisten;
  } catch (error) {
    console.warn('[useTauriBridge] listen close-requested failed', error);
    return () => {};
  }
}
