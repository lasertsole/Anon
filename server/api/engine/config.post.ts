/**
 * 保存引擎配置：HuggingFace token、镜像地址、默认模型规格。
 *
 * 存到用户目录（`~/.anon/engine.json`），不回显完整 token。
 * 说明：MuScriptor 权重是 gated + CC BY-NC 4.0，token 必须先在网页同意许可；
 * `endpoint` 用于国内直连 cdn-lfs 不通时改走镜像（例如 `https://hf-mirror.com`）。
 */
import {
  effectiveToken,
  isModelSize,
  maskToken,
  writeEngineConfig,
  type ModelSize
} from '../../utils/muscriptor-engine';

export default defineEventHandler(async event => {
  const body = await readBody<{ token?: string; endpoint?: string; model?: string }>(event).catch(() => ({}));
  const patch: { token?: string; endpoint?: string; model?: ModelSize } = {};

  const token = (body?.token ?? '').trim();
  if (token) patch.token = token;

  const endpoint = (body?.endpoint ?? '').trim();
  if (endpoint) {
    if (!/^https?:\/\//i.test(endpoint)) {
      throw createError({ statusCode: 400, statusMessage: 'endpoint must start with http:// or https://' });
    }
    patch.endpoint = endpoint.replace(/\/+$/, '');
  }

  if (isModelSize(body?.model)) patch.model = body.model;

  if (!Object.keys(patch).length) {
    throw createError({ statusCode: 400, statusMessage: 'nothing to save' });
  }

  const saved = await writeEngineConfig(patch);
  const effective = await effectiveToken();
  return {
    ok: true,
    source: effective.source,
    masked: maskToken(effective.token),
    endpoint: saved.endpoint ?? '',
    model: saved.model ?? ''
  };
});
