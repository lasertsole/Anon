/**
 * 开始一次乐器分轨：收上传的音频 + 模型名，落到磁盘后交给 demucs 后台跑。
 *
 * 请求：multipart（`file`、可选 `model`，默认 htdemucs_6s）。
 * 响应：`GET /api/stems` 同构的状态，前端直接接着轮询即可。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { isStemModel, pruneStems, separateAudio, stemStatus } from '../../utils/stem-engine';

const MAX_AUDIO_BYTES = 200 * 1024 * 1024;
const DEFAULT_MODEL = 'htdemucs_6s';

export default defineEventHandler(async event => {
  const parts = await readMultipartFormData(event);
  if (!parts?.length) throw createError({ statusCode: 400, statusMessage: 'audio file is required' });

  const audio = parts.find(part => part.name === 'file' && part.filename);
  if (!audio) throw createError({ statusCode: 400, statusMessage: 'audio file is required' });
  if (audio.data.length > MAX_AUDIO_BYTES) {
    throw createError({ statusCode: 413, statusMessage: 'audio file is too large' });
  }

  const modelField = parts.find(part => part.name === 'model' && part.data.length);
  const model = modelField ? modelField.data.toString('utf8').trim() : DEFAULT_MODEL;
  if (!isStemModel(model)) {
    throw createError({ statusCode: 400, statusMessage: `unknown stem model: ${model}` });
  }

  // 上传先落临时盘：demucs 只吃路径，且要能读完整段音频。
  const staging = join(tmpdir(), 'anon-stems');
  await mkdir(staging, { recursive: true });
  const path = join(staging, `${Date.now().toString(36)}-${audio.filename ?? 'audio.wav'}`);
  await writeFile(path, audio.data);

  await separateAudio({ path, name: audio.filename ?? 'audio.wav' }, model);
  await pruneStems(6, homedir());
  return stemStatus();
});
