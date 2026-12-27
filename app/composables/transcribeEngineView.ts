/**
 * 转谱引擎的「展示层」纯函数：状态 -> 词条 key、字节格式化、进度百分比、轮询判断。
 *
 * 单独拆出来是为了能在 node 里直接测（不依赖 vue / $fetch）。
 */
import type { ModelSize } from '~~/server/utils/muscriptor-engine';

export type EngineState = 'stopped' | 'starting' | 'ready' | 'error';

export interface EngineDownloadInfo {
  size: ModelSize;
  state: 'idle' | 'running' | 'done' | 'error';
  bytes: number;
  total: number;
  startedAt: number;
  error: string;
}

export interface EngineStatusView {
  state: EngineState;
  port: number;
  model: ModelSize;
  pid: number | null;
  startedAt: number;
  error: string;
  logs: string[];
  token: { present: boolean; source: 'env' | 'config' | 'none'; masked: string };
  /** 自定义 HuggingFace 端点（镜像），空 = 官方。 */
  endpoint: string;
  tools: { uvx: boolean; hf: boolean };
  download: EngineDownloadInfo | null;
  models: Array<{
    size: ModelSize;
    params: string;
    repo: string;
    dir: string;
    downloaded: boolean;
    bytes: number;
  }>;
}

/** 规格的展示名：参数量比「小/中/大」更能说明代价。 */
export const MODEL_LABELS: Record<ModelSize, string> = {
  small: 'small · 103M',
  medium: 'medium · 307M',
  large: 'large · 1.4B'
};

/** 引擎状态 -> 词条 key。 */
export function engineStateKey(state: EngineState, error = ''): string {
  if (state === 'ready') return 'scorePage.engineReady';
  if (state === 'starting') return 'scorePage.engineStarting';
  if (state === 'error') {
    if (error === 'hf-token-missing') return 'scorePage.engineTokenRequired';
    return 'scorePage.engineError';
  }
  return 'scorePage.engineStopped';
}

/** 字节数 -> 人类可读。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / 1024 / 1024;
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

/** 下载进度百分比；总量未知（没 token 拿不到 total）时返回 null。 */
export function downloadPercent(download: EngineDownloadInfo | null): number | null {
  if (!download || download.total <= 0) return null;
  return Math.min(100, Math.round((download.bytes / download.total) * 100));
}

/** 启动中/下载中要盯着，其余时候不打扰后端。 */
export function shouldPoll(status: EngineStatusView | null): boolean {
  if (!status) return true;
  return status.state === 'starting' || status.download?.state === 'running';
}
