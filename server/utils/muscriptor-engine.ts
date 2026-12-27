/**
 * 把 MuScriptor 当成 Anon 自己的「转谱引擎」来托管。
 *
 * 目标：用户不再需要自己开一个终端跑 `uvx muscriptor serve`。
 *  - 启动 / 停止 / 探活都由 Anon 的 Nitro 侧完成（子进程 + `/health` 轮询）；
 *  - 模型权重按 HuggingFace 缓存目录检查「有没有下过」，并提供下载任务与进度；
 *  - 下载需要 HF token（MuScriptor 的权重仓库是 gated + CC BY-NC 4.0），
 *    token 从环境变量 `HF_TOKEN` / `HUGGING_FACE_HUB_TOKEN` 或本地配置读。
 *
 * 进程只在本机 127.0.0.1 上监听，不对外暴露；状态存在进程内存里（dev 重启即重置）。
 *
 * 自定义命令（给高级用法 / 端到端测试留的口子）：
 *  - `MUSCRIPTOR_CMD`：完整命令行，例如 `MUSCRIPTOR_CMD="node C:\\tmp\\stub.mjs"`；
 *  - `MUSCRIPTOR_DIR`：本地源码目录，用 `uv run --directory <dir> muscriptor …` 起；
 *  - `MUSCRIPTOR_PORT`：服务端口（默认 8222）。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type EngineState = 'stopped' | 'starting' | 'ready' | 'error';
export type ModelSize = 'small' | 'medium' | 'large';

/** MuScriptor 发布的三个规格（transformer 参数量）。 */
export const MODEL_SIZES: ModelSize[] = ['small', 'medium', 'large'];

/** 各规格的参数量，只用于界面说明。 */
export const MODEL_PARAMS: Record<ModelSize, string> = {
  small: '103M',
  medium: '307M',
  large: '1.4B'
};

export const DEFAULT_PORT = 8222;
/** 首次启动要下载/加载权重，给足 5 分钟。 */
const READY_TIMEOUT_MS = 5 * 60 * 1000;
/** 健康探测间隔。 */
const HEALTH_INTERVAL_MS = 1200;
/** 日志环大小。 */
const LOG_TAIL = 120;

export function enginePort(): number {
  const raw = Number(process.env.MUSCRIPTOR_PORT ?? DEFAULT_PORT);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_PORT;
}

/** 规格 -> HF 仓库 id。 */
export function modelRepo(size: ModelSize): string {
  return `MuScriptor/muscriptor-${size}`;
}

/** 规格是否合法（外部输入校验用）。 */
export function isModelSize(value: unknown): value is ModelSize {
  return typeof value === 'string' && (MODEL_SIZES as string[]).includes(value);
}

/** HF 缓存的 hub 目录（尊重 `HF_HOME`）。 */
export function hubCacheDir(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string {
  const hfHome = (env.HF_HOME ?? '').trim();
  return hfHome ? join(hfHome, 'hub') : join(home, '.cache', 'huggingface', 'hub');
}

/** 某个规格在缓存里的目录名（HF 把 `a/b` 写成 `models--a--b`）。 */
export function modelCacheDir(size: ModelSize, home?: string, env?: NodeJS.ProcessEnv): string {
  return join(hubCacheDir(home, env), `models--${modelRepo(size).replace('/', '--')}`);
}

/** 权重文件的后缀（MuScriptor 发的是 safetensors，其余留作兼容）。 */
const WEIGHT_FILE_RE = /\.(safetensors|bin|pt|pth|ckpt)$/i;
/** 小于这个体积的文件只是 config / refs，不算权重下好了。 */
const MIN_WEIGHT_BYTES = 1024 * 1024;

/**
 * 目录里是否真的有权重。
 *
 * 注意不能只看 `snapshots` 存不存在：下载被 401 拦下时 HF 仍会建出空快照目录，
 * 早先就因此把 10KB 的残目录误判成「已下载」。
 */
export function hasModelWeights(dir: string): boolean {
  const snapshots = join(dir, 'snapshots');
  if (!existsSync(snapshots)) return false;
  let revisions: string[];
  try {
    revisions = readdirSync(snapshots);
  } catch {
    return false;
  }
  for (const revision of revisions) {
    const root = join(snapshots, revision);
    let entries: string[];
    try {
      entries = readdirSync(root, { recursive: true }) as string[];
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!WEIGHT_FILE_RE.test(entry)) continue;
      try {
        if (statSync(join(root, entry)).size >= MIN_WEIGHT_BYTES) return true;
      } catch {
        /* 正在写，下一轮再看 */
      }
    }
  }
  return false;
}

/** 递归统计目录体积（字节）；目录不存在返回 0。 */
export async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += await dirSizeBytes(path);
    else if (entry.isFile()) {
      try {
        total += (await stat(path)).size;
      } catch {
        /* 正在写入的文件可能瞬间消失，忽略 */
      }
    }
  }
  return total;
}

/** 本地配置（存 token / 上次选的模型），放在用户目录而不是仓库里。 */
export function engineConfigPath(home: string = homedir()): string {
  return join(home, '.anon', 'engine.json');
}

export interface EngineConfig {
  /** HF token（gated 权重必须）。 */
  token?: string;
  /** 上次选的模型规格。 */
  model?: ModelSize;
  /** HuggingFace 端点（国内直连 cdn-lfs 不通时改走镜像）。 */
  endpoint?: string;
}

export async function readEngineConfig(home: string = homedir()): Promise<EngineConfig> {
  try {
    const raw = await readFile(engineConfigPath(home), 'utf8');
    const parsed = JSON.parse(raw) as EngineConfig;
    return {
      token: typeof parsed.token === 'string' ? parsed.token : undefined,
      model: parsed.model,
      endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : undefined
    };
  } catch {
    return {};
  }
}

export async function writeEngineConfig(patch: EngineConfig, home: string = homedir()): Promise<EngineConfig> {
  const merged = { ...(await readEngineConfig(home)), ...patch };
  const path = engineConfigPath(home);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
  return merged;
}

/** 有效 token：环境变量优先，其次本地配置。 */
export async function effectiveToken(
  home: string = homedir()
): Promise<{ token: string; source: 'env' | 'config' | 'none' }> {
  const envToken = (process.env.HF_TOKEN ?? process.env.HUGGING_FACE_HUB_TOKEN ?? '').trim();
  if (envToken) return { token: envToken, source: 'env' };
  const config = await readEngineConfig(home);
  const token = (config.token ?? '').trim();
  return token ? { token, source: 'config' } : { token: '', source: 'none' };
}

/** token 只露头尾，便于确认「填上了没」。 */
export function maskToken(token: string): string {
  if (!token) return '';
  if (token.length <= 8) return '••••';
  return `${token.slice(0, 3)}…${token.slice(-4)}`;
}

/**
 * 默认启动命令。
 *
 * 优先级：`MUSCRIPTOR_DIR`（本地源码）> PyPI 上的 `uvx`。
 * `MUSCRIPTOR_CMD`（整条命令行）由调用方用 `splitCommandLine` 单独处理，这里不管。
 * 本机有 NVIDIA 显卡时让 uv 自己挑 CUDA 版 torch（`--torch-backend=auto`），
 * 在 Windows 上这一步能把 CPU 转写从「十分钟」压到「一两分钟」。
 */
export function startCommand(
  size: ModelSize,
  port: number,
  env: NodeJS.ProcessEnv = process.env
): { cmd: string; args: string[] } {
  const dir = (env.MUSCRIPTOR_DIR ?? '').trim();
  if (dir) {
    return {
      cmd: 'uv',
      args: [
        'run',
        '--directory',
        dir,
        'muscriptor',
        'serve',
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--model',
        size
      ]
    };
  }
  return {
    cmd: 'uvx',
    args: [
      '--torch-backend=auto',
      'muscriptor',
      'serve',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--model',
      size
    ]
  };
}

/** 把命令行字符串拆成 cmd + args（支持双引号包裹的路径）。 */
export function splitCommandLine(line: string): { cmd: string; args: string[] } {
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

interface DownloadState {
  size: ModelSize;
  state: 'idle' | 'running' | 'done' | 'error';
  bytes: number;
  total: number;
  startedAt: number;
  error: string;
}

const logs: string[] = [];
let child: ChildProcess | null = null;
let state: EngineState = 'stopped';
let lastError = '';
let startedAt = 0;
let modelSize: ModelSize = 'medium';
let download: DownloadState | null = null;
let healthTimer: NodeJS.Timeout | null = null;

function pushLog(line: string): void {
  const text = line.trim();
  if (!text) return;
  logs.push(text);
  while (logs.length > LOG_TAIL) logs.shift();
}

function setState(next: EngineState, error = ''): void {
  state = next;
  if (error) lastError = error;
  if (next === 'ready') lastError = '';
}

/** 探一次 `/health`。 */
async function probeHealth(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

/** 轮询到就绪（或超时 / 进程退出）。 */
function waitUntilReady(port: number): void {
  if (healthTimer) clearInterval(healthTimer);
  const deadline = Date.now() + READY_TIMEOUT_MS;
  healthTimer = setInterval(() => {
    void (async () => {
      if (state === 'ready' || state === 'stopped' || state === 'error') {
        if (healthTimer) clearInterval(healthTimer);
        healthTimer = null;
        return;
      }
      if (await probeHealth(port)) {
        setState('ready');
        pushLog(`engine ready on 127.0.0.1:${port}`);
        if (healthTimer) clearInterval(healthTimer);
        healthTimer = null;
        return;
      }
      if (Date.now() > deadline) {
        setState('error', `engine did not become healthy within ${READY_TIMEOUT_MS / 1000}s`);
        if (healthTimer) clearInterval(healthTimer);
        healthTimer = null;
      }
    })();
  }, HEALTH_INTERVAL_MS);
}

export interface EngineStatus {
  state: EngineState;
  port: number;
  model: ModelSize;
  pid: number | null;
  startedAt: number;
  error: string;
  logs: string[];
  token: { present: boolean; source: 'env' | 'config' | 'none'; masked: string };
  endpoint: string;
  tools: { uvx: boolean; hf: boolean };
  download: DownloadState | null;
  models: Array<{ size: ModelSize; params: string; repo: string; dir: string; downloaded: boolean; bytes: number }>;
}

/** 每个规格的落盘情况。 */
async function modelInventory(home?: string): Promise<EngineStatus['models']> {
  return Promise.all(
    MODEL_SIZES.map(async size => {
      const dir = modelCacheDir(size, home);
      return {
        size,
        params: MODEL_PARAMS[size],
        repo: modelRepo(size),
        dir,
        downloaded: hasModelWeights(dir),
        bytes: await dirSizeBytes(dir)
      };
    })
  );
}

export async function engineStatus(home?: string): Promise<EngineStatus> {
  const token = await effectiveToken(home);
  const config = await readEngineConfig(home);
  return {
    state,
    port: enginePort(),
    model: config.model && isModelSize(config.model) ? config.model : modelSize,
    pid: child?.pid ?? null,
    startedAt,
    error: lastError,
    logs: [...logs],
    token: { present: token.source !== 'none', source: token.source, masked: maskToken(token.token) },
    endpoint: (config.endpoint ?? '').trim(),
    tools: {
      uvx: Boolean(process.env.MUSCRIPTOR_CMD) || whichSync('uvx'),
      hf: whichSync('hf')
    },
    download,
    models: await modelInventory(home)
  };
}

/** 同步判断命令是否在 PATH 上（只查常见后缀，够用且不阻塞）。 */
function whichSync(command: string): boolean {
  const path = process.env.PATH ?? '';
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of path.split(process.platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    for (const ext of exts) {
      if (existsSync(join(dir, command + ext))) return true;
    }
  }
  return false;
}

export interface StartResult {
  ok: boolean;
  state: EngineState;
  error: string;
}

/** 启动引擎；已经在跑就直接返回。 */
export async function startEngine(size?: ModelSize, home?: string): Promise<StartResult> {
  if (state === 'ready' || state === 'starting') return { ok: true, state, error: '' };

  const chosen: ModelSize = isModelSize(size) ? size : ((await readEngineConfig(home)).model ?? modelSize);
  modelSize = isModelSize(chosen) ? chosen : 'medium';
  const config = await writeEngineConfig({ model: modelSize }, home);

  const custom = (process.env.MUSCRIPTOR_CMD ?? '').trim();
  const token = await effectiveToken(home);
  // 权重是 gated 的：既没 token、本地也没有已下好的权重时才拦。
  // 自定义命令（自备权重 / 自建服务）不归我们管，不拿 token 卡它。
  const needsToken = !custom && !token.token && !hasModelWeights(modelCacheDir(modelSize, home));
  if (needsToken) {
    lastError = 'hf-token-missing';
    setState('error', 'hf-token-missing');
    return { ok: false, state, error: lastError };
  }

  const port = enginePort();
  const { cmd, args } = custom ? splitCommandLine(custom) : startCommand(modelSize, port);

  logs.length = 0;
  pushLog(`$ ${cmd} ${args.join(' ')}`.trim());
  setState('starting');
  startedAt = Date.now();

  try {
    child = spawn(cmd, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: false,
      env: {
        ...process.env,
        // 空 token 不要塞进环境，否则 huggingface_hub 会拿它当 bearer 去请求。
        ...(token.token ? { HF_TOKEN: token.token, HUGGING_FACE_HUB_TOKEN: token.token } : {}),
        // 国内直连 cdn-lfs 常常超时：配了镜像就让 huggingface_hub 也走镜像。
        ...(config.endpoint ? { HF_ENDPOINT: config.endpoint } : {}),
        PYTHONUNBUFFERED: '1'
      }
    });
  } catch (error) {
    setState('error', error instanceof Error ? error.message : String(error));
    return { ok: false, state, error: lastError };
  }

  child.stdout?.on('data', chunk => pushLog(String(chunk)));
  child.stderr?.on('data', chunk => pushLog(String(chunk)));
  child.on('exit', code => {
    child = null;
    if (state === 'ready' || state === 'starting') {
      setState('error', `engine exited with code ${code}`);
    }
  });
  child.on('error', error => {
    setState('error', error.message);
  });

  waitUntilReady(port);
  return { ok: true, state, error: '' };
}

/** 停引擎；Windows 上要连子进程树一起收掉（uvx → python）。 */
export async function stopEngine(): Promise<{ ok: boolean; state: EngineState; error: string }> {
  if (!child?.pid) {
    setState('stopped');
    return { ok: true, state, error: '' };
  }
  const pid = child.pid;
  child = null;
  if (healthTimer) clearInterval(healthTimer);
  healthTimer = null;
  await new Promise<void>(resolve => {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve());
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        try {
          process.kill(pid, 'SIGTERM');
        } catch {
          /* 已经退出 */
        }
      }
      resolve();
    }
  });
  setState('stopped');
  pushLog('engine stopped');
  return { ok: true, state, error: '' };
}

/** 从 HF 拿仓库总体积（需要 token；拿不到就退化成「显示已下载字节」）。 */
async function remoteRepoBytes(size: ModelSize, token: string, endpoint?: string): Promise<number> {
  try {
    const base = (endpoint || 'https://huggingface.co').replace(/\/+$/, '');
    const response = await fetch(`${base}/api/models/${modelRepo(size)}?blobs=true`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return 0;
    const payload = (await response.json()) as { siblings?: Array<{ size?: number }> };
    return (payload.siblings ?? []).reduce((sum, file) => sum + (file.size ?? 0), 0);
  } catch {
    return 0;
  }
}

/** 下载模型权重（后台跑，进度按缓存目录增长算）。 */
export async function downloadModel(size: ModelSize, home?: string): Promise<{ ok: boolean; error: string }> {
  if (!isModelSize(size)) return { ok: false, error: 'unknown model size' };
  if (download?.state === 'running') return { ok: false, error: 'download already running' };
  const token = await effectiveToken(home);
  if (!token.token) return { ok: false, error: 'hf-token-missing' };

  const dir = modelCacheDir(size, home);
  const endpoint = ((await readEngineConfig(home)).endpoint ?? '').trim();
  const total = await remoteRepoBytes(size, token.token, endpoint);
  download = { size, state: 'running', bytes: await dirSizeBytes(dir), total, startedAt: Date.now(), error: '' };

  void (async () => {
    const poll = setInterval(() => {
      void dirSizeBytes(dir).then(bytes => {
        if (download) download.bytes = bytes;
      });
    }, 1500);
    await new Promise<void>(resolve => {
      const proc = spawn('hf', ['download', modelRepo(size)], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: {
          ...process.env,
          HF_TOKEN: token.token,
          HUGGING_FACE_HUB_TOKEN: token.token,
          ...(endpoint ? { HF_ENDPOINT: endpoint } : {})
        }
      });
      let stderr = '';
      proc.stderr?.on('data', chunk => {
        stderr += String(chunk);
      });
      proc.on('exit', code => {
        clearInterval(poll);
        if (download) {
          download.state = code === 0 ? 'done' : 'error';
          if (code !== 0) {
            // 最常见的失败：没在网页上点「同意许可」→ 401。
            download.error = stderr.trim().slice(-400) || `hf exited with code ${code}`;
          }
        }
        void dirSizeBytes(dir).then(bytes => {
          if (download) download.bytes = bytes;
        });
        resolve();
      });
      proc.on('error', error => {
        clearInterval(poll);
        if (download) {
          download.state = 'error';
          download.error = error.message;
        }
        resolve();
      });
    });
  })();

  return { ok: true, error: '' };
}

/** 给 route 用的：把异常收敛成 (status, message)。 */
export function engineError(error: unknown): { status: number; message: string } {
  return { status: 500, message: error instanceof Error ? error.message : String(error) };
}
