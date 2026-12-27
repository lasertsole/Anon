/**
 * 乐器分轨的前端状态（配合 `server/utils/stem-engine.ts`）。
 *
 * 一次分轨 = 一个后台任务：上传音频 -> demucs 跑几十秒到几分钟 -> 得到 4/6 条 stem。
 * 这里只负责「开始、轮询、停止」，产物怎么用交给界面：试听、下载、或者送去转谱。
 */
export interface StemFile {
  stem: string;
  label: string;
  name: string;
  bytes: number;
  url: string;
}

export interface StemJob {
  id: string;
  model: string;
  state: 'running' | 'done' | 'error';
  source: string;
  dir: string;
  startedAt: number;
  finishedAt: number;
  error: string;
  /** 当前阶段：先下权重，再分离。 */
  phase: 'download' | 'separate';
  /** 0-100，当前阶段的进度。 */
  progress: number;
  logs: string[];
}

export interface StemModel {
  id: string;
  stems: string[];
  note: string;
  rank: number;
  /** 权重是否已经下到项目目录。 */
  downloaded: boolean;
  /** 已占磁盘字节。 */
  bytes: number;
  /** 仓库总字节（拿不到为 0）。 */
  total: number;
}

export interface StemDownload {
  model: string;
  state: 'running' | 'done' | 'error';
  bytes: number;
  total: number;
  startedAt: number;
  finishedAt: number;
  error: string;
  logs?: string[];
}

export interface StemStatusView {
  job: StemJob | null;
  stems: StemFile[];
  models: StemModel[];
  download: StemDownload | null;
  /** 权重存储根目录（项目内）。 */
  modelsRoot?: string;
  tools: { uvx: boolean; weightsReady: boolean };
}

/** 分轨的文件选择 accept：与转谱一致，另加视频容器常见后缀。 */
export const STEM_FILE_ACCEPT = '.wav,.mp3,.flac,.ogg,.oga,.m4a,.aac,.aiff,.opus,audio/*';

const status = ref<StemStatusView | null>(null);
const loading = ref(false);
const busy = ref('');

async function refresh(): Promise<StemStatusView | null> {
  loading.value = true;
  try {
    const detail = await $fetch<StemStatusView>('/api/stems');
    status.value = detail;
    return detail;
  } catch {
    status.value = null;
    return null;
  } finally {
    loading.value = false;
  }
}

/** 上传音频开始分轨；返回新的状态（也可以直接靠轮询）。 */
async function separate(file: File, model: string): Promise<{ ok: boolean; error: string }> {
  busy.value = 'separate';
  try {
    const form = new FormData();
    form.append('file', file, file.name || 'audio.wav');
    form.append('model', model);
    const next = await $fetch<StemStatusView>('/api/stems/separate', { method: 'POST', body: form });
    status.value = next;
    return { ok: true, error: '' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: detail };
  } finally {
    busy.value = '';
  }
}

/** 下载某个模型的权重（后台跑，进度靠轮询 `status.download` 看）。 */
async function downloadWeights(model: string): Promise<{ ok: boolean; error: string }> {
  busy.value = 'download';
  try {
    const next = await $fetch<StemStatusView>('/api/stems/download', { method: 'POST', body: { model } });
    status.value = next;
    return { ok: true, error: '' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: detail };
  } finally {
    busy.value = '';
  }
}

async function stop(): Promise<void> {
  busy.value = 'stop';
  try {
    status.value = await $fetch<StemStatusView>('/api/stems/stop', { method: 'POST' });
  } catch {
    /* 停不下来就交给下一轮轮询 */
  } finally {
    busy.value = '';
  }
}

/** 轮询期间要一直盯着：任务在跑、权重在下，或者还没拿到过状态。 */
export function stemsShouldPoll(view: StemStatusView | null): boolean {
  if (!view) return true;
  return view.job?.state === 'running' || view.download?.state === 'running';
}

export function useStems() {
  return { status, loading, busy, refresh, separate, downloadWeights, stop };
}
