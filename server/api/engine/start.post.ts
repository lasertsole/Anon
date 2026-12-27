/** 启动转谱引擎（可选指定模型规格）。 */
import { isModelSize, startEngine } from '../../utils/muscriptor-engine';

export default defineEventHandler(async event => {
  const body = await readBody<{ model?: string }>(event).catch(() => ({}));
  const model = isModelSize(body?.model) ? body.model : undefined;
  const result = await startEngine(model);
  return result;
});
