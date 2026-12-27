/**
 * 下载某个分轨模型的权重（demucs 的 HF 仓库）。
 *
 * 请求：JSON `{ "model": "htdemucs_6s" }`，默认 htdemucs_6s。
 * 响应：`GET /api/stems` 同构的状态 —— 里面带 `download`（bytes / total / state），
 * 前端就是靠它画进度条；下载在后台跑，接口立刻返回。
 */
import { isStemModel, downloadStemWeights, stemStatus } from '../../utils/stem-engine';

export default defineEventHandler(async event => {
  const body = await readBody<{ model?: string }>(event).catch(() => ({}) as { model?: string });
  const model = (body?.model ?? 'htdemucs_6s').trim();
  if (!isStemModel(model)) throw createError({ statusCode: 400, statusMessage: `unknown stem model: ${model}` });

  const result = await downloadStemWeights(model);
  if (!result.ok) throw createError({ statusCode: 409, statusMessage: result.error });
  return stemStatus();
});
