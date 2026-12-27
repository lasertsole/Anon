/**
 * 模型选型（Demucs，Meta；权重托管在 HF 的 `adefossez/HTDemucs-*` 仓库）：
 *  - `htdemucs_6s`：6 轨，人声/鼓/贝斯/其他/吉他/钢琴，做「乐器分轨」用这个；
 *  - `htdemucs_ft`：4 轨，SDR 最高（vocals 10.8 / drums 10.1 / bass 11.9）；
 *  - `htdemucs`：4 轨基础版，最快。
 *
 * 三个实测出来的坑，代码里都写死了对策：
 *  1. demucs 0.4 的 PyPI 元数据漏了 numpy，`uvx --from demucs` 直接崩 → 必须 `--with numpy`；
 *  2. 权重走 huggingface.co，国内直连报 WinError 10060 → 注入 `HF_ENDPOINT`（默认镜像）；
 *  3. 用默认的 CPU 版 torch：装得快（118MB 而不是 1.9GB），20 秒音频约 3 秒分完，
 *     一首 4 分钟的歌在 CPU 上也就一分钟出头。想上显卡设 `STEM_TORCH_BACKEND=auto`。
 *
 * 与 MuScriptor 的关系：分轨产出的是**音频**，每条 stem 再喂给转谱引擎变成谱面。
 * 所以这里不常驻服务，每次分轨就是一个一次性 CLI 进程（uvx 跑 demucs）。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  dirSizeBytes,
  hfHomeDir,
  hubCacheDirOf,
  legacyHubCacheDir,
  remoteRepoBytes,
  repoCacheDir
} from './model-store.ts';

export type StemModelId = 'htdemucs_ft' | 'htdemucs_6s' | 'htdemucs';

export interface StemModelInfo {
  id: StemModelId;
  stems: string[];
  /** 一句话定位，直接展示给用户。 */
  note: string;
  /** 推荐度：界面默认选第一个。 */
  rank: number;
}

export const STEM_MODELS: StemModelInfo[] = [
  {
    id: 'htdemucs_6s',
    stems: ['vocals', 'drums', 'bass', 'other', 'guitar', 'piano'],
    note: '六轨：人声 / 鼓 / 贝斯 / 吉他 / 钢琴 / 其他',
    rank: 0
  },
  {
    id: 'htdemucs_ft',
    stems: ['vocals', 'drums', 'bass', 'other'],
    note: '四轨，分离最干净（人声/鼓/贝斯/其他）',
    rank: 1
  },
  {
    id: 'htdemucs',
    stems: ['vocals', 'drums', 'bass', 'other'],
    note: '四轨基础版，速度最快',
    rank: 2
  }
];

/** 分轨模型里 stem 的中文名（界面用）。 */
export const STEM_LABELS: Record<string, string> = {
  vocals: '人声',
  drums: '鼓',
  bass: '贝斯',
  other: '其他',
  guitar: '吉他',
  piano: '钢琴'
};

export function isStemModel(value: unknown): value is StemModelId {
  return typeof value === 'string' && STEM_MODELS.some(item => item.id === value);
}

/** 分轨工作目录（每个任务一个子目录）。 */
export function stemsRoot(home: string = homedir()): string {
  return join(home, '.anon', 'stems');
}

/** Demucs 权重的 HF 仓库前缀（缓存在 hub 目录里以此命名）。 */
export const DEMUCS_REPO_PREFIX = 'models--adefossez--HTDemucs';

/** 每个 demucs 模型对应的 HF 仓库（demucs 的 `hf.py` 里就是这么映射的）。 */
export const DEMUCS_REPOS: Record<StemModelId, string> = {
  htdemucs_6s: 'adefossez/HTDemucs-6s',
  htdemucs_ft: 'adefossez/HTDemucs-ft',
  htdemucs: 'adefossez/HTDemucs'
};

/** 权重默认走镜像：直连 huggingface.co 在本机是 WinError 10060。 */
export const DEFAULT_HF_ENDPOINT = 'https://hf-mirror.com';

/** 模型端点：默认镜像，`STEM_HF_ENDPOINT` 可覆盖。 */
export function stemEndpoint(env: NodeJS.ProcessEnv = process.env): string {
  return (env.STEM_HF_ENDPOINT ?? '').trim() || DEFAULT_HF_ENDPOINT;
}

/**
 * demucs 的权重缓存（HF hub 布局）。
 *
 * 落在**项目目录** `.models/hf/hub`（见 `model-store.ts`），不再写用户目录；
 * 老版本下在 `~/.cache/huggingface/hub` 的会被 `migrateLegacyWeights()` 搬过来。
 */
export function demucsCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  return hubCacheDirOf(env);
}

function stemRepoDir(model: StemModelId, env: NodeJS.ProcessEnv = process.env): string {
  return repoCacheDir(DEMUCS_REPOS[model], env);
}

/** 权重文件的后缀 / 最小体积：snapshots 里只有 yaml 不算下好。 */
const STEM_WEIGHT_RE = /\.(safetensors|bin|pt|pth|ckpt)$/i;
const STEM_MIN_WEIGHT_BYTES = 1024 * 1024;

/**
 * 从 bag 的 yaml 里读出一共要几个权重文件。
 *
 * 形如 `models: ['f7e0c4bc', 'd12395a8', ...]`；四轨 ft 是四个模型，
 * 只看「有一个 safetensors」会把下到一半当成下好了。
 */
export function stemWeightSignatures(yaml: string): string[] {
  const line = yaml.match(/models:\s*\[([^\]]*)\]/);
  if (!line) return [];
  return [...line[1].matchAll(/['"]([A-Za-z0-9_-]+)['"]/g)].map(match => match[1]);
}

/** 某个模型的权重是否真的下全了（按 yaml 里列的 sig 逐个核对）。 */
export function hasStemWeights(model: StemModelId, env: NodeJS.ProcessEnv = process.env): boolean {
  const snapshots = join(stemRepoDir(model, env), 'snapshots');
  if (!existsSync(snapshots)) return false;
  let revisions: string[];
  try {
    revisions = readdirSync(snapshots);
  } catch {
    return false;
  }
  for (const revision of revisions) {
    const root = join(snapshots, revision);
    let sigs: string[] = [];
    try {
      const yaml = readdirSync(root).find(name => name.endsWith('.yaml'));
      if (yaml) sigs = stemWeightSignatures(readFileSafe(join(root, yaml)));
    } catch {
      continue;
    }
    // 没有 yaml 就退化成「任一个大文件在」。
    const candidates = sigs.length ? sigs.map(sig => `${sig}.safetensors`) : null;
    if (!candidates) {
      let entries: string[];
      try {
        entries = readdirSync(root, { recursive: true }) as string[];
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!STEM_WEIGHT_RE.test(entry)) continue;
        try {
          if (statSync(join(root, entry)).size >= STEM_MIN_WEIGHT_BYTES) return true;
        } catch {
          /* 正在写 */
        }
      }
      continue;
    }
    const ok = candidates.every(name => {
      try {
        return statSync(join(root, name)).size >= STEM_MIN_WEIGHT_BYTES;
      } catch {
        return false;
      }
    });
    if (ok) return true;
  }
  return false;
}

function readFileSafe(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

let migrated: Promise<void> | null = null;

/**
 * 把老版本留在用户目录的 demucs 权重搬进项目目录，避免用户重下几十上百兆。
 * 只搬 `models--adefossez--HTDemucs*`，别的不动；只做一次。
 */
export function migrateLegacyWeights(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  migrated ??= (async () => {
    const from = legacyHubCacheDir();
    if (!existsSync(from)) return;
    let entries: string[];
    try {
      entries = readdirSync(from);
    } catch {
      return;
    }
    for (const name of entries) {
      if (!name.startsWith(DEMUCS_REPO_PREFIX)) continue;
      const hub = hubCacheDirOf(env);
      if (existsSync(join(hub, name))) continue;
      const legacy = join(from, name);
      const target = join(hub, name);
      try {
        await mkdir(join(target, 'snapshots'), { recursive: true });
        await mkdir(join(target, 'refs'), { recursive: true });
        // 只搬 snapshots / refs 里的实文件，不搬 blobs 软链接结构（Windows 上不一定能建）。
        await copyTree(legacy, target);
      } catch {
        /* 搬不动就算了，用户还能重新下载 */
      }
    }
  })();
  return migrated;
}

/** 递归复制普通文件（跳过符号链接，避免 Windows 权限问题）。 */
async function copyTree(from: string, to: string): Promise<void> {
  const entries = await readdir(from, { withFileTypes: true });
  for (const entry of entries) {
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isDirectory()) {
      await mkdir(dest, { recursive: true });
      await copyTree(src, dest);
    } else if (entry.isFile()) {
      await copyFile(src, dest);
    }
  }
}

/**
 * demucs 的启动命令。
 *
 * `--with numpy` 不是可选项：demucs 的 PyPI 包漏声明了这个依赖，不加就 ImportError。
 * `STEM_TORCH_BACKEND=auto` 时让 uv 换 CUDA 版 torch（多下 1.9GB，换 GPU 推理）。
 */
export function demucsCommand(
  model: StemModelId,
  outputDir: string,
  input: string,
  env: NodeJS.ProcessEnv = process.env
): { cmd: string; args: string[] } {
  const custom = (env.STEM_CMD ?? '').trim();
  if (custom) return splitStemCommandLine(custom);
  const backend = (env.STEM_TORCH_BACKEND ?? '').trim();
  return {
    cmd: 'uvx',
    args: [
      ...(backend ? [`--torch-backend=${backend}`] : []),
      '--from',
      'demucs',
      '--with',
      'numpy',
      'demucs',
      '-n',
      model,
      '-o',
      outputDir,
      '--filename',
      '{track}/{stem}.{ext}',
      input
    ]
  };
}

export function splitStemCommandLine(line: string): { cmd: string; args: string[] } {
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (!quoted && /\s/.test(char)) {
      if (current) parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current) parts.push(current);
  const [cmd = '', ...args] = parts;
  return { cmd, args };
}

export interface StemJob {
  id: string;
  model: StemModelId;
  state: 'running' | 'done' | 'error';
  /** 原音频文件名（界面上显示）。 */
  source: string;
  dir: string;
  startedAt: number;
  finishedAt: number;
  error: string;
  /** 当前处在哪一步：先下权重，再分离。 */
  phase: 'download' | 'separate';
  /** 0-100，当前阶段的进度（下载看字节，分离看 demucs 的 tqdm）。 */
  progress: number;
  logs: string[];
}

export interface StemFile {
  stem: string;
  label: string;
  name: string;
  bytes: number;
  url: string;
}

const LOG_TAIL = 80;

let job: StemJob | null = null;
let child: ChildProcess | null = null;
let downloadChild: ChildProcess | null = null;

function pushLog(jobRef: StemJob, chunk: unknown): void {
  for (const line of String(chunk).split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    jobRef.logs.push(text);
    while (jobRef.logs.length > LOG_TAIL) jobRef.logs.shift();
  }
}

/**
 * 从 demucs 的 tqdm 输出里抠出百分比。
 *
 * 形如 ` 50%|█████     | 11.7/23.4 [00:02<00:02, 5.28seconds/s]`；一行里可能有好几段
 * （tqdm 用 \r 刷新），取最大的那个。
 */
export function parseProgress(chunk: string): number | null {
  const matches = chunk.match(/(\d{1,3})%\|/g);
  if (!matches?.length) return null;
  const values = matches.map(item => Number(item.replace(/[^\d]/g, ''))).filter(v => Number.isFinite(v));
  return values.length ? Math.min(100, Math.max(...values)) : null;
}

/** 任务目录里已有的 stem 文件（按模型顺序）。 */
export async function listStems(jobRef: StemJob | null = job): Promise<StemFile[]> {
  if (!jobRef) return [];
  const modelDir = join(jobRef.dir, jobRef.model);
  const files: StemFile[] = [];
  let trackDirs: string[];
  try {
    trackDirs = await readdir(modelDir);
  } catch {
    return [];
  }
  for (const trackDir of trackDirs) {
    let names: string[];
    try {
      names = await readdir(join(modelDir, trackDir));
    } catch {
      continue;
    }
    for (const name of names) {
      const stem = name.replace(/\.[^.]+$/, '').toLowerCase();
      const full = join(modelDir, trackDir, name);
      let bytes: number;
      try {
        bytes = (await stat(full)).size;
      } catch {
        continue;
      }
      files.push({
        stem,
        label: STEM_LABELS[stem] ?? stem,
        name,
        bytes,
        url: `/api/stems/file?id=${encodeURIComponent(jobRef.id)}&name=${encodeURIComponent(name)}`
      });
    }
  }
  const order = STEM_MODELS.find(item => item.id === jobRef.model)?.stems ?? [];
  files.sort((a, b) => {
    const ia = order.indexOf(a.stem);
    const ib = order.indexOf(b.stem);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return files;
}

export interface StemModelState extends StemModelInfo {
  /** 权重是否已经下到项目目录。 */
  downloaded: boolean;
  /** 已占磁盘的字节数（界面显示体积）。 */
  bytes: number;
  /** 仓库里总共多少字节（拿不到为 0）。 */
  total: number;
}

export interface StemDownloadState {
  model: StemModelId;
  state: 'running' | 'done' | 'error';
  bytes: number;
  total: number;
  startedAt: number;
  finishedAt: number;
  error: string;
  /** hf 输出的最后几行（界面下方显示，出错时也能看）。 */
  logs: string[];
}

export interface StemStatus {
  job: StemJob | null;
  stems: StemFile[];
  models: StemModelState[];
  download: StemDownloadState | null;
  /** 权重存储根目录（项目内），界面上直接显示。 */
  modelsRoot: string;
  tools: { uvx: boolean; weightsReady: boolean };
}

let download: StemDownloadState | null = null;
/** 正在跑的下载任务；`waitStemDownload()` 等它收尾。 */
let downloadTask: Promise<void> | null = null;

/** 等当前下载结束（分轨流程要先等权重下完）。 */
export async function waitStemDownload(): Promise<void> {
  if (downloadTask) await downloadTask;
}

/** 当前下载状态（route 里直接给前端）。 */
export function stemDownloadState(): StemDownloadState | null {
  return download;
}

/** 权重目录（项目内），界面展示用。 */
export function stemModelsDir(env: NodeJS.ProcessEnv = process.env): string {
  return hfHomeDir(env);
}

async function modelInventory(env: NodeJS.ProcessEnv = process.env): Promise<StemModelState[]> {
  const sorted = [...STEM_MODELS].sort((a, b) => a.rank - b.rank);
  return Promise.all(
    sorted.map(async item => ({
      ...item,
      downloaded: hasStemWeights(item.id, env),
      bytes: await dirSizeBytes(stemRepoDir(item.id, env)),
      total: 0
    }))
  );
}

export async function stemStatus(): Promise<StemStatus> {
  // 老版本的权重在用户目录，第一次查状态时搬到项目里（只做一次，失败也不挡流程）。
  await migrateLegacyWeights();
  const models = await modelInventory();
  // 目录体积会把 xet 临时分片也算进来，可能略大于仓库总量，显示时夹一下。
  if (download && download.total > 0) download.bytes = Math.min(download.bytes, download.total);
  return {
    job,
    stems: await listStems(job),
    models,
    download,
    modelsRoot: stemModelsDir(),
    tools: { uvx: whichSync('uvx'), weightsReady: models.some(item => item.downloaded) }
  };
}

/** 下载百分比；拿不到总字节时返回 0。 */
export function downloadPercent(bytes: number, total: number): number {
  if (!total) return 0;
  return Math.min(100, Math.round((bytes / total) * 100));
}

const SIZE_UNITS: Record<string, number> = { '': 1, B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };

/**
 * 从 hf / tqdm 的进度行里抠出「已下载 / 总量」字节。
 *
 * 形如 `Downloading … 25.0M/55.0M [00:03<00:04]`；开了 xet 时文件会先堆在临时区、
 * 目录体积在最后才涨，所以进度得同时看这个。
 */
export function parseTqdmBytes(chunk: string): { done: number; total: number } | null {
  const match = chunk.match(/(\d+(?:\.\d+)?)\s*([KMG]?B?)\s*\/\s*(\d+(?:\.\d+)?)\s*([KMG]?B?)/i);
  if (!match) return null;
  const toBytes = (value: string, unit: string) =>
    Math.round(Number(value) * (SIZE_UNITS[unit.toUpperCase().replace(/B$/, '')] ?? 1));
  const done = toBytes(match[1], match[2]);
  const total = toBytes(match[3], match[4]);
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return null;
  return { done, total };
}

/**
 * 下载某个模型的权重（`hf download`，落到项目目录的 `.models/hf`）。
 *
 * 进度用「缓存目录字节数 / 仓库总字节」算，比解析 tqdm 稳；界面上就是那根进度条。
 */
export async function downloadStemWeights(
  model: StemModelId,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ ok: boolean; error: string }> {
  if (download?.state === 'running') {
    // 已经在下了：同模型的再点当成功，避免界面报错。
    return download.model === model ? { ok: true, error: '' } : { ok: false, error: 'download already running' };
  }
  await migrateLegacyWeights(env);
  if (hasStemWeights(model, env)) {
    download = {
      model,
      state: 'done',
      bytes: await dirSizeBytes(stemRepoDir(model, env)),
      total: 0,
      startedAt: Date.now(),
      finishedAt: Date.now(),
      error: '',
      logs: []
    };
    return { ok: true, error: '' };
  }

  const dir = stemRepoDir(model, env);
  const repo = DEMUCS_REPOS[model];
  const endpoint = stemEndpoint(env);
  const total = await remoteRepoBytes(repo, endpoint);
  // hf 的新下载器会把分片先堆在 xet staging 里，最后才落到 blobs：进度要把这两块一起算。
  const xetDir = join(hfHomeDir(env), 'xet');
  const usedBytes = async () => (await dirSizeBytes(dir)) + (await dirSizeBytes(xetDir));
  download = {
    model,
    state: 'running',
    bytes: await usedBytes(),
    total,
    startedAt: Date.now(),
    finishedAt: 0,
    error: '',
    logs: []
  };

  downloadTask = (async () => {
    const poll = setInterval(() => {
      void usedBytes().then(bytes => {
        if (download) download.bytes = bytes;
      });
    }, 1200);
    await new Promise<void>(resolve => {
      const proc = spawn('hf', ['download', repo], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          HF_HOME: hfHomeDir(env),
          HF_ENDPOINT: endpoint,
          PYTHONUNBUFFERED: '1'
        }
      });
      downloadChild = proc;
      let stderr = '';
      // hf 的进度行（tqdm / rich）在 stderr 上，逐行抠字节：xet 模式下目录体积要到最后才涨。
      const onLine = (raw: unknown) => {
        const text = String(raw);
        stderr += text;
        const parsed = parseTqdmBytes(text);
        if (parsed && download) {
          download.bytes = Math.max(download.bytes, parsed.done);
          download.total = Math.max(download.total, parsed.total);
        }
        if (download) {
          for (const line of text.split(/[\r\n]+/)) {
            const trimmed = line.trim();
            if (!trimmed || NOISE_LINE.test(trimmed)) continue;
            download.logs.push(trimmed);
            while (download.logs.length > 6) download.logs.shift();
          }
        }
      };
      proc.stdout?.on('data', onLine);
      proc.stderr?.on('data', onLine);
      proc.on('exit', code => {
        clearInterval(poll);
        if (downloadChild === proc) downloadChild = null;
        if (download) {
          download.state = code === 0 ? 'done' : 'error';
          download.finishedAt = Date.now();
          if (code !== 0) download.error = lastMeaningful(stderr) || `hf exited with code ${code}`;
        }
        void usedBytes().then(bytes => {
          if (download) download.bytes = bytes;
        });
        resolve();
      });
      proc.on('error', error => {
        clearInterval(poll);
        if (downloadChild === proc) downloadChild = null;
        if (download) {
          download.state = 'error';
          download.error = error.message;
          download.finishedAt = Date.now();
        }
        resolve();
      });
    });
  })();

  return { ok: true, error: '' };
}

/** 下载过程中要过滤掉的噪音行（配额警告、warnings.warn、进度条维度的杂项）。 */
const NOISE_LINE = /warnings\.warn|device-for-development|large amount of egress|^\s*\d+%\|/;

/** 从 hf 的输出里挑出最有用的最后几行当错误信息（别把整个警告刷屏塞给用户）。 */
export function lastMeaningful(output: string): string {
  const lines = output
    .split(/[\r\n]+/)
    .map(line => line.trim())
    .filter(line => line && !NOISE_LINE.test(line));
  return lines.slice(-2).join(' ').slice(-400);
}

function whichSync(command: string): boolean {
  const path = process.env.PATH ?? '';
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of path.split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    for (const ext of exts) if (existsSync(join(dir, command + ext))) return true;
  }
  return false;
}

/** 停掉正在跑的分轨/权重下载（Windows 要收进程树）。 */
export async function stopStems(): Promise<void> {
  const pids = [child?.pid, downloadChild?.pid].filter((pid): pid is number => Boolean(pid));
  child = null;
  downloadChild = null;
  if (download?.state === 'running') {
    download.state = 'error';
    download.error = 'cancelled';
    download.finishedAt = Date.now();
  }
  if (!pids.length) return;
  const { execFile } = await import('node:child_process');
  await Promise.all(
    pids.map(
      pid =>
        new Promise<void>(resolve => {
          if (process.platform === 'win32') execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
          else resolve();
        })
    )
  );
  if (job && job.state === 'running') {
    job.state = 'error';
    job.error = 'cancelled';
    job.finishedAt = Date.now();
  }
}

/**
 * 启动一次分轨。
 *
 * `file` 是已经落到磁盘上的原音频（route 负责收上传），返回任务本体。
 * 任务在内存里只保留最新一个：分轨产物按目录留档，重新分轨开新目录。
 */
export async function separateAudio(
  input: { path: string; name: string },
  model: StemModelId,
  home?: string
): Promise<StemJob> {
  await stopStems();
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const dir = join(stemsRoot(home), id);
  await mkdir(dir, { recursive: true });
  const sourceCopy = join(dir, 'input' + (input.path.match(/\.[^.]+$/) ?? ['.wav'])[0]);
  await writeFile(sourceCopy, await readFile(input.path));

  const next: StemJob = {
    id,
    model,
    state: 'running',
    source: input.name,
    dir,
    startedAt: Date.now(),
    finishedAt: 0,
    error: '',
    phase: 'download',
    progress: 0,
    logs: []
  };
  job = next;

  void (async () => {
    // 1) 权重：没下过就先下（界面上的进度条走这一阶段）。
    await migrateLegacyWeights();
    if (!hasStemWeights(model)) {
      next.phase = 'download';
      next.progress = 0;
      pushLog(next, `权重未就绪，先取 ${DEMUCS_REPOS[model]}`);
      const timer = setInterval(() => {
        if (!download || download.model !== model) return;
        const percent = downloadPercent(download.bytes, download.total);
        // 总字节拿不到时按经验值给个「一直在动」的进度，别让条子停住。
        next.progress = percent || Math.min(95, Math.floor((download.bytes / (60 * 1024 * 1024)) * 100));
      }, 800);
      const result = await downloadStemWeights(model);
      await waitStemDownload();
      clearInterval(timer);
      if (!result.ok || download?.state !== 'done') {
        next.state = 'error';
        next.error = download?.error || result.error || '权重下载失败';
        next.finishedAt = Date.now();
        return;
      }
      next.progress = 100;
      pushLog(next, '权重就绪');
    }

    // 2) 分离：demucs 一次性进程。
    next.phase = 'separate';
    next.progress = 0;
    await runDemucs(next, dir, sourceCopy);
  })();

  return next;
}

/** 真正跑 demucs（抽出来是因为前面可能先要下载权重）。 */
async function runDemucs(next: StemJob, dir: string, sourceCopy: string): Promise<void> {
  const { cmd, args } = demucsCommand(next.model, dir, sourceCopy);
  pushLog(next, `$ ${cmd} ${args.join(' ')}`);

  try {
    child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: {
        ...process.env,
        // 权重在项目目录，HF_HOME 一起传下去；直连 huggingface.co 不通，默认走镜像。
        HF_HOME: hfHomeDir(),
        HF_ENDPOINT: stemEndpoint(),
        PYTHONUNBUFFERED: '1',
        PYTHONIOENCODING: 'utf-8'
      }
    });
  } catch (error) {
    next.state = 'error';
    next.error = error instanceof Error ? error.message : String(error);
    next.finishedAt = Date.now();
    return;
  }

  const onChunk = (chunk: unknown) => {
    pushLog(next, chunk);
    const percent = parseProgress(String(chunk));
    if (percent !== null && percent > next.progress) next.progress = percent;
  };
  child.stdout?.on('data', onChunk);
  child.stderr?.on('data', onChunk);
  child.on('error', error => {
    next.state = 'error';
    next.error = error.message;
    next.finishedAt = Date.now();
    child = null;
  });
  child.on('exit', code => {
    child = null;
    if (next.state !== 'running') return;
    next.finishedAt = Date.now();
    if (code === 0) next.state = 'done';
    else {
      next.state = 'error';
      // demucs 的报错都在最后几行，挑出来给用户看。
      next.error = next.logs.slice(-3).join(' ') || `demucs exited with code ${code}`;
    }
  });
}

/** 读某个 stem 的绝对路径（只允许任务目录内的文件）。 */
export async function stemFilePath(id: string, name: string, home?: string): Promise<string | null> {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  const root = stemsRoot(home);
  const ref = job && job.id === id ? job : null;
  if (!ref) {
    // dev 重启后内存任务没了，按目录仍然能找到（目录名就是 id）。
    const dir = join(root, id);
    if (!existsSync(dir)) return null;
    return findByModel(dir, name);
  }
  return findByModel(ref.dir, name);
}

async function findByModel(dir: string, name: string): Promise<string | null> {
  let models: string[];
  try {
    models = await readdir(dir);
  } catch {
    return null;
  }
  for (const modelDir of models) {
    const modelPath = join(dir, modelDir);
    let tracks: string[];
    try {
      tracks = await readdir(modelPath);
    } catch {
      continue;
    }
    for (const track of tracks) {
      const candidate = join(modelPath, track, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** 清掉旧任务目录（只删自己建的 stem 目录）。 */
export async function pruneStems(keep = 6, home?: string): Promise<void> {
  const root = stemsRoot(home);
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return;
  }
  const sorted = entries.sort();
  for (const entry of sorted.slice(0, Math.max(0, sorted.length - keep))) {
    if (job?.id === entry) continue;
    await rm(join(root, entry), { recursive: true, force: true });
  }
}
