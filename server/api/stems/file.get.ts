/**
 * 播放 / 下载某一条 stem。
 *
 * 只认任务目录里的文件（`stemFilePath` 校验 id 与文件名），并用 sendStream 支持
 * `<audio>` 的 Range 请求——否则整段 wav 只能从头播。
 */
import { stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { stemFilePath } from '../../utils/stem-engine';

export default defineEventHandler(async event => {
  const query = getQuery(event);
  const id = String(query.id ?? '');
  const name = String(query.name ?? '');
  if (!id || !name) throw createError({ statusCode: 400, statusMessage: 'id and name are required' });

  const path = await stemFilePath(id, name);
  if (!path) throw createError({ statusCode: 404, statusMessage: 'stem not found' });

  const info = await stat(path);
  setResponseHeaders(event, {
    'content-type': name.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav',
    'content-length': String(info.size),
    'cache-control': 'no-store',
    'accept-ranges': 'bytes'
  });
  return sendStream(event, createReadStream(path));
});
