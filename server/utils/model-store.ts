/**
 * 模型权重的统一存储位置。
 *
 * 都放在**项目目录**下的 `.models/hf`（HuggingFace 缓存布局），而不是用户目录：
 *  - 换机器/备份只要带走项目，权重跟着走；
 *  - 清项目就一起清掉，不往 C 盘用户目录堆垃圾；
 *  - 界面上能明确告诉用户「模型存在哪、占多大」。
 *
 * 想换位置：`ANON_MODELS_DIR`（只改根目录）或标准变量 `HF_HOME`（HF 官方语义）。
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readdir, stat } from 'node:fs/promises';

/** 模型根目录，默认 `<项目>/.models`。 */
export function modelsRoot(env: NodeJS.ProcessEnv = process.env): string {
  const custom = (env.ANON_MODELS_DIR ?? '').trim();
  if (custom) return custom;
  const project = (env.ANON_PROJECT_DIR ?? '').trim() || process.cwd();
  return join(project, '.models');
}

/** 传给 python / hf CLI 的 `HF_HOME`：权重实际写进 `<modelsRoot>/hf/hub`。 */
export function hfHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const custom = (env.HF_HOME ?? '').trim();
  return custom || join(modelsRoot(env), 'hf');
}

/** HF hub 缓存目录（`models--<owner>--<name>` 都在这里）。 */
export function hubCacheDirOf(env: NodeJS.ProcessEnv = process.env): string {
  return join(hfHomeDir(env), 'hub');
}

/** 老版本的位置（用户目录），迁移时用。 */
export function legacyHubCacheDir(home: string = homedir()): string {
  return join(home, '.cache', 'huggingface', 'hub');
}

/** 某个 HF 仓库在缓存里的目录名（`a/b` → `models--a--b`）。 */
export function repoCacheDir(repo: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(hubCacheDirOf(env), `models--${repo.replace('/', '--')}`);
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

/** 从 HF API 拿仓库总体积，用来算下载百分比；拿不到就返回 0（界面退化成只显示已下载量）。 */
export async function remoteRepoBytes(repo: string, endpoint = '', token = ''): Promise<number> {
  try {
    const base = (endpoint || 'https://huggingface.co').replace(/\/+$/, '');
    const response = await fetch(`${base}/api/models/${repo}?blobs=true`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return 0;
    const payload = (await response.json()) as { siblings?: Array<{ size?: number }> };
    return (payload.siblings ?? []).reduce((sum, file) => sum + (file.size ?? 0), 0);
  } catch {
    return 0;
  }
}
