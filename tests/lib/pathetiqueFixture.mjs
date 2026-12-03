/**
 * 测试用的《悲怆》谱文件 fixture：**每次从 `.ly` 重建**，不读已提交的产物。
 *
 * 为什么
 * ------
 * 以前 `grandStaffClefs` / `pathetiqueParity` / `scoreFile` / `clefAnchors` 直接读
 * `public/scores/pathetique-op13-m3.anon.json`。那份文件是提交进仓库的构建产物：
 * 改了 `.ly` 或解析器却忘了重建，测试仍然对着**陈旧文件**变绿，等于没测。
 *
 * 现在这些用例统一走这里：
 *   1. 调 `scripts/lib/build-pathetique.mjs`（和 `scripts/build-pathetique-from-ly.mjs`
 *      同一份构建逻辑，解析器没有第二份实现）；
 *   2. 产物写到 `os.tmpdir()` 下的临时文件，**绝不**碰 `public/scores/`，跑完测试
 *      `git status` 干净；
 *   3. 每个测试进程内只构建一次（模块级 memo），多个 describe 共用同一份；
 *   4. 进程退出时删掉临时文件（`process.on('exit')`，同步 unlink）。
 *
 * 用法：
 *   import { loadPathetiqueScore, loadPathetiqueScoreFile } from './lib/pathetiqueFixture.mjs';
 *   const { score, stats, dynamics, text } = loadPathetiqueScore();
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildPathetiqueScoreFile } from '../../scripts/lib/build-pathetique.mjs';
import { parseScoreFile } from '../../app/composables/scoreFile.ts';

/** 模块级 memo：一个测试进程只重建一次。 */
let memo = null;

/** 临时目录（第一次构建时创建，进程退出时整个删掉）。 */
let tempDir = null;

function ensureTempDir() {
  if (tempDir) return tempDir;
  tempDir = mkdtempSync(path.join(tmpdir(), 'anon-pathetique-fixture-'));
  process.on('exit', () => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // 退出阶段删不掉也不该让测试变红（临时目录由系统清理）
    }
  });
  return tempDir;
}

/**
 * 从 `.ly` 重建谱文件，写到临时目录，再按**页面同一条路径**（`parseScoreFile`）读回来。
 *
 * @returns {{
 *   text: string,
 *   path: string,
 *   parsed: ReturnType<typeof parseScoreFile>,
 *   file: object,
 *   score: object,
 *   stats: object,
 *   dynamics: object,
 *   buildStats: object,
 *   derived: object
 * }}
 */
export function loadPathetiqueScoreFile() {
  if (memo) return memo;

  const built = buildPathetiqueScoreFile();
  const dir = ensureTempDir();
  const filePath = path.join(dir, 'pathetique-op13-m3.anon.json');
  writeFileSync(filePath, built.text);

  const parsed = parseScoreFile(readFileSync(filePath, 'utf8'));
  if (!parsed.ok) {
    throw new Error(`重建的谱文件解析失败：${parsed.error}: ${parsed.detail ?? ''}`);
  }

  memo = {
    text: built.text,
    path: filePath,
    parsed,
    file: parsed.file,
    score: parsed.file.concert.score,
    stats: parsed.file.concert.stats,
    dynamics: parsed.file.concert.dynamics,
    // `.ly` 解析阶段的自检统计（三连音组数 / 连音线 / 装饰音 …）
    buildStats: built.stats,
    derived: built.derived
  };
  return memo;
}

/**
 * 只要 `Score` 对象时的便捷入口。
 *
 * @returns {object} 重建出来的 `Score`（两个声部、211 小节）。
 */
export function loadPathetiqueScore() {
  return loadPathetiqueScoreFile().score;
}
