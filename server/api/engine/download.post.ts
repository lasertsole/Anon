/** 下载指定规格的模型权重到 HF 缓存（后台跑，进度看 GET /api/engine）。 */
import { downloadModel, isModelSize } from '../../utils/muscriptor-engine';

export default defineEventHandler(async event => {
  const body = await readBody<{ model?: string }>(event).catch(() => ({}));
  if (!isModelSize(body?.model)) {
    throw createError({ statusCode: 400, statusMessage: 'model must be small | medium | large' });
  }
  const result = await downloadModel(body.model);
  if (!result.ok) {
    const status = result.error === 'hf-token-missing' ? 428 : 409;
    throw createError({ statusCode: status, statusMessage: result.error });
  }
  return { ok: true, model: body.model };
});
