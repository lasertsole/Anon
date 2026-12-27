/**
 * 同源代理：浏览器 -> 这个路由 -> 本机 MuScriptor（`POST /transcribe/midi`）。
 *
 * 存在理由有两条：
 *  1) MuScriptor 的 FastAPI 没装 CORS 中间件，浏览器从 `localhost:3000` 直连
 *     `127.0.0.1:8222` 会被同源策略拦掉；
 *  2) 服务地址只在 Node 侧配一次（`MUSCRIPTOR_URL`），前端不必知道端口。
 *
 * 只在有 Nitro 的场景生效（`pnpm dev` / Node 部署）。Tauri 打包出的纯静态壳
 * 没有这个路由，前端要直连服务（见 `app/composables/import/audioTranscribe.ts`
 * 的 `endpoint` 选项）。
 */
const DEFAULT_ENDPOINT = 'http://127.0.0.1:8222';

/** 整曲转写可能跑很久（CPU 上尤其慢），代理不能先超时把长请求掐掉。 */
const UPSTREAM_TIMEOUT_MS = 20 * 60 * 1000;

/** 音频体积上限：本地服务没必要接收超大文件，也顺手挡住误传的视频。 */
const MAX_AUDIO_BYTES = 200 * 1024 * 1024;

export default defineEventHandler(async event => {
  const parts = await readMultipartFormData(event);
  if (!parts?.length) {
    throw createError({ statusCode: 400, statusMessage: 'audio file is required' });
  }

  const audio = parts.find(part => part.name === 'file' && part.filename);
  if (!audio) {
    throw createError({ statusCode: 400, statusMessage: 'audio file is required' });
  }
  if (audio.data.length > MAX_AUDIO_BYTES) {
    throw createError({ statusCode: 413, statusMessage: 'audio file is too large' });
  }

  // 原样转发：文件字段用 Blob（保留文件名与 MIME），普通字段按文本。
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(audio.data)], { type: audio.type || 'application/octet-stream' }),
    audio.filename ?? 'audio'
  );
  for (const part of parts) {
    if (!part.name || part.name === 'file' || !part.data.length) continue;
    form.append(part.name, part.data.toString('utf8'));
  }

  const endpoint = (process.env.MUSCRIPTOR_URL || DEFAULT_ENDPOINT).replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  let upstream: Response;
  try {
    upstream = await fetch(`${endpoint}/transcribe/midi`, {
      method: 'POST',
      body: form,
      signal: controller.signal
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw createError({
      statusCode: 502,
      statusMessage: `cannot reach transcription service at ${endpoint}: ${detail}`
    });
  } finally {
    clearTimeout(timer);
  }

  if (!upstream.ok) {
    const detail = (await upstream.text().catch(() => '')).trim();
    // 把上游状态码原样带出去：前端据此区分「忙」和「这段音频不合格」。
    throw createError({
      statusCode: upstream.status,
      statusMessage: detail ? detail.slice(0, 300) : `transcription service returned ${upstream.status}`
    });
  }

  const bytes = Buffer.from(await upstream.arrayBuffer());
  setResponseHeaders(event, {
    'content-type': 'audio/midi',
    'content-disposition': 'attachment; filename="result.mid"',
    'content-length': String(bytes.length),
    'cache-control': 'no-store'
  });
  return bytes;
});
