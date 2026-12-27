/**
 * 转谱引擎（本机 MuScriptor）的前端状态机。
 *
 * 与 `audioTranscribe.ts` 的分工：那个只管「音频 → MIDI 一次请求」，
 * 这个管「引擎在不在、要不要自己拉起来、模型下没下」。
 *
 * 设计上刻意让转谱流程**不需要用户先跑终端**：`ensureEngineReady()` 会在引擎没起时
 * 自动启动并等到就绪；失败的原因（缺 token / 缺 uvx / 启动超时）都收敛成词条 key。
 *
 * 纯函数（状态词条、字节格式化、进度）放在 `transcribeEngineView.ts`，方便单测。
 */
import type { ModelSize } from '~~/server/utils/muscriptor-engine';
import type { EngineStatusView } from './transcribeEngineView';
import { engineStateKey } from './transcribeEngineView';

const status = ref<EngineStatusView | null>(null);
const loading = ref(false);
const busy = ref('');

async function refresh(): Promise<EngineStatusView | null> {
  loading.value = true;
  try {
    const detail = await $fetch<EngineStatusView>('/api/engine');
    status.value = detail;
    return detail;
  } catch {
    status.value = null;
    return null;
  } finally {
    loading.value = false;
  }
}

async function start(model?: ModelSize): Promise<boolean> {
  busy.value = 'start';
  try {
    await $fetch('/api/engine/start', { method: 'POST', body: { model } });
    return true;
  } catch {
    return false;
  } finally {
    busy.value = '';
    await refresh();
  }
}

async function stop(): Promise<void> {
  busy.value = 'stop';
  try {
    await $fetch('/api/engine/stop', { method: 'POST' });
  } finally {
    busy.value = '';
    await refresh();
  }
}

async function download(model: ModelSize): Promise<boolean> {
  busy.value = 'download';
  try {
    await $fetch('/api/engine/download', { method: 'POST', body: { model } });
    return true;
  } catch {
    return false;
  } finally {
    busy.value = '';
    await refresh();
  }
}

export interface EngineConfigPatch {
  token?: string;
  endpoint?: string;
  model?: ModelSize;
}

/** 保存连接设置（token / 镜像地址 / 默认模型）。 */
async function saveConfig(patch: EngineConfigPatch): Promise<boolean> {
  busy.value = 'config';
  try {
    await $fetch('/api/engine/config', { method: 'POST', body: patch });
    return true;
  } catch {
    return false;
  } finally {
    busy.value = '';
    await refresh();
  }
}

/**
 * 保证引擎可用：没起就自动拉起，并等到就绪或超时。
 *
 * 返回 `{ ok, reason }`，`reason` 是 i18n key，直接拿去显示。
 */
export async function ensureEngineReady(timeoutMs = 6 * 60 * 1000): Promise<{ ok: boolean; reason: string }> {
  const current = await refresh();
  if (current?.state === 'ready') return { ok: true, reason: '' };
  if (current?.state === 'error' && current.error === 'hf-token-missing') {
    return { ok: false, reason: 'scorePage.engineTokenRequired' };
  }
  if (current && !current.tools.uvx) return { ok: false, reason: 'scorePage.engineNoUv' };

  const started = await start(current?.model);
  if (!started) return { ok: false, reason: 'scorePage.engineError' };

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    const next = await refresh();
    if (next?.state === 'ready') return { ok: true, reason: '' };
    if (next?.state === 'error') {
      return { ok: false, reason: engineStateKey('error', next.error) };
    }
  }
  return { ok: false, reason: 'scorePage.engineStartTimeout' };
}

export function useTranscribeEngine() {
  return { status, loading, busy, refresh, start, stop, download, saveConfig, ensureReady: ensureEngineReady };
}
