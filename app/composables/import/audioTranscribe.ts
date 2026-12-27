/**
 * 音频转谱：把一段录音交给本机的 MuScriptor 服务，拿回它「听」出来的 MIDI 字节。
 *
 * 数据流：音频文件 -> `POST /api/transcribe`（Nuxt 同源代理）-> MuScriptor
 * `POST /transcribe/midi`（multipart，返回 `audio/midi` 裸字节）-> 这个模块拿到
 * ArrayBuffer -> 交给既有的 `importMidi` 变成 Score。谱面逻辑一行都不用改。
 *
 * 为什么要有代理：MuScriptor 的 FastAPI 没有装 CORS 中间件，浏览器从
 * `localhost:3000` 直连 `127.0.0.1:8222` 会被拦。走同源代理就绕开了这件事，
 * 而且服务地址只在 Node 侧配置。纯静态壳（Tauri 打包产物没有 Nitro 路由）时
 * 才需要直连，用 `endpoint` 显式指定。
 *
 * 本模块刻意保持「纯」：除了 `fetch`（可被注入）之外不碰任何 DOM 和状态，
 * 方便单测直接跑。
 */

/** 服务默认地址：与 MuScriptor README 演示端口一致。 */
export const DEFAULT_TRANSCRIBE_ENDPOINT = 'http://127.0.0.1:8222';

/** 同源代理路由（Nuxt server/api）。 */
export const TRANSCRIBE_ROUTE = '/api/transcribe';

/** 文件选择框的 accept：先列具体后缀，再兜底 audio/*（部分系统认不全）。 */
export const AUDIO_FILE_ACCEPT = '.wav,.mp3,.flac,.ogg,.oga,.m4a,.aac,.aiff,.opus,audio/*';

/** 转谱可能跑几分钟（整曲 + 慢机器），前端超时给足 12 分钟。 */
export const TRANSCRIBE_TIMEOUT_MS = 12 * 60 * 1000;

/** MuScriptor 的 `detect_tempo` 表单值。 */
export type DetectTempo = 'true' | 'false' | 'best-effort';

/** 只抽某些乐器（MT3 group 名，例如 `voice` / `electric_bass` / `drums`）。空数组 = 全部。 */
export type InstrumentScope = string[];

export interface TranscribeRequestOptions {
  /** 乐器范围，空/省略表示让模型自己判断全部乐器。 */
  instruments?: InstrumentScope;
  /** 节拍检测策略，默认交给服务端（best-effort）。 */
  detectTempo?: DetectTempo;
  /** 直连服务地址；省略时走同源代理。 */
  endpoint?: string;
  signal?: AbortSignal;
  /** 注入用（测试里塞假 fetch）。 */
  fetchImpl?: typeof fetch;
}

/** 失败类型：把 HTTP/网络噪音收敛成前端能翻译的几种。 */
export type TranscribeFailureKind = 'offline' | 'busy' | 'rejected' | 'empty' | 'unknown';

export class TranscribeError extends Error {
  readonly kind: TranscribeFailureKind;
  /** 原始状态码（网络层失败时为 0）。 */
  readonly status: number;
  /** 服务端返回的文字细节，便于排查。 */
  readonly detail: string;

  constructor(kind: TranscribeFailureKind, status: number, detail: string) {
    super(`${kind} (${status}): ${detail}`);
    this.name = 'TranscribeError';
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

/** 组装 multipart：`file` + 可重复的 `instruments` + 可选 `detect_tempo`。 */
export function buildTranscribeForm(
  audio: Blob,
  fileName: string,
  options: Pick<TranscribeRequestOptions, 'instruments' | 'detectTempo'> = {}
): FormData {
  const form = new FormData();
  form.append('file', audio, fileName);
  for (const instrument of options.instruments ?? []) {
    if (instrument.trim()) form.append('instruments', instrument.trim());
  }
  if (options.detectTempo) form.append('detect_tempo', options.detectTempo);
  return form;
}

/** 归一化服务地址：去空格、去尾斜杠、空值回落到默认地址。 */
export function resolveTranscribeEndpoint(value?: string | null): string {
  const trimmed = (value ?? '').trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_TRANSCRIBE_ENDPOINT;
}

/** 拼出真正要 POST 的 URL：给了 endpoint 就直连，否则用同源代理。 */
export function transcribeUrl(endpoint?: string | null): string {
  const custom = (endpoint ?? '').trim();
  return custom ? `${resolveTranscribeEndpoint(custom)}/transcribe/midi` : TRANSCRIBE_ROUTE;
}

/** 文件名去掉后缀，当作导入后的谱面标题。 */
export function audioTitle(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim() || fileName;
}

/** HTTP 状态码 -> 失败类型。 */
export function failureKindForStatus(status: number): TranscribeFailureKind {
  if (status === 0) return 'offline';
  // 同源代理在「服务没起 / 端口不对」时就是 502/504：对用户来说同样是连不上。
  if (status === 502 || status === 504) return 'offline';
  if (status === 429 || status === 503) return 'busy';
  if (status >= 400 && status < 500) return 'rejected';
  return 'unknown';
}

/** 判断响应体是不是真 MIDI（MThd 头 + 至少一个完整头块）。 */
export function isMidiBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 14) return false;
  return (
    bytes[0] === 0x4d && // M
    bytes[1] === 0x54 && // T
    bytes[2] === 0x68 && // h
    bytes[3] === 0x64 // d
  );
}

/** 从可能很长的错误响应里抠出一句能给用户看的话。 */
export function errorDetailOf(body: string, status: number): string {
  const text = (body ?? '').trim();
  if (!text) return `HTTP ${status}`;
  try {
    const parsed = JSON.parse(text) as { detail?: unknown; message?: unknown };
    const detail = parsed.detail ?? parsed.message;
    if (typeof detail === 'string' && detail.trim()) return detail.trim();
  } catch {
    /* 不是 JSON，按纯文本处理 */
  }
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * 真正发请求。
 *
 * 返回 `{ bytes, title }`，`title` 已去掉音频后缀，可直接喂给 `importMidi`。
 * 失败一律抛 `TranscribeError`，前端按 `kind` 选词条。
 */
export async function transcribeAudioToMidi(
  file: File,
  options: TranscribeRequestOptions = {}
): Promise<{ bytes: Uint8Array; title: string }> {
  const doFetch = options.fetchImpl ?? fetch;
  const form = buildTranscribeForm(file, file.name || 'audio.wav', options);

  // 超时 + 外部取消合成一个 signal：`AbortSignal.any` 在部分旧内核缺失，手写更稳。
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);
  const outer = options.signal;
  const forwardAbort = () => controller.abort();
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', forwardAbort, { once: true });
  }

  const post = async (url: string): Promise<Response> =>
    doFetch(url, {
      method: 'POST',
      body: form,
      signal: controller.signal,
      headers: { accept: 'audio/midi' }
    });

  let response: Response;
  try {
    const viaProxy = !(options.endpoint ?? '').trim();
    response = await post(transcribeUrl(options.endpoint));
    // 404 说明这一版没有 Nitro 路由（Tauri 静态壳）：退回直连本地服务再试一次。
    if (viaProxy && response.status === 404) {
      response = await post(`${DEFAULT_TRANSCRIBE_ENDPOINT}/transcribe/midi`);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // 服务没起、端口不对、被防火墙拦：都按「连不上」处理，提示语一致。
    throw new TranscribeError('offline', 0, detail);
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener('abort', forwardAbort);
  }

  if (!response.ok) {
    const detail = errorDetailOf(await response.text().catch(() => ''), response.status);
    throw new TranscribeError(failureKindForStatus(response.status), response.status, detail);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!isMidiBytes(bytes)) {
    throw new TranscribeError('empty', response.status, `unexpected payload (${bytes.length} bytes)`);
  }

  return { bytes, title: audioTitle(file.name || 'audio') };
}
