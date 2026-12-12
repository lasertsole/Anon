/**
 * 浏览器端「另存为文件」：Blob + 临时 `<a download>`。
 *
 * 为什么不用 Tauri 的文件对话框：本项目刻意不加 Rust 侧插件，浏览器 API 已经够用，
 * 而且在 `nuxt dev` / 浏览器里跑同一套代码。桌面版（Tauri 的 WebView）同样支持
 * `Blob` + `download`，由系统弹出「保存到」对话框。
 *
 * 只在客户端调用；SSR / `nuxt generate` 阶段没有 `document`，此时返回 false 而不是崩。
 */

/** 下载二进制内容（MIDI / 音频等）为文件；成功返回 true。 */
export function downloadBinaryFile(bytes: Uint8Array, fileName: string, mime = 'audio/midi'): boolean {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
  // Blob 需要普通 ArrayBuffer：用 slice 复制一份，避开 Uint8Array 的 SharedArrayBuffer 视图类型限制。
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const blob = new Blob([buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** 下载一段文本为文件；成功返回 true。 */
export function downloadTextFile(text: string, fileName: string, mime = 'application/json'): boolean {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 立刻 revoke 会让部分浏览器取不到数据，给它一秒。
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
