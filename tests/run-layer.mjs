/**
 * 分层测试运行器：按 tests/manifest/layers.json 的定义，依次跑 unit / integration /
 * system 三层中的一层或全部。
 *
 * 为什么要有这个文件（而不是把文件列表直接写进 package.json）
 * ---------------------------------------------------------------
 * 1) 单一事实来源：15 个测试文件的归属只写一次。package.json 里三层 script 都只是
 *    `node tests/run-layer.mjs <layer>`，不存在「同一个文件在三个地方各列一遍、改一处
 *    漏两处」的问题。
 * 2) 不许有孤儿测试：`node --list` / 每次运行前都会把 manifest 的并集和磁盘上真实的
 *    `tests/*.test.mjs` 对比，多一个少一个都直接失败。往 tests/ 里加用例却忘了登记层
 *    级，CI 会红——这正是「分层之后某些用例悄悄不再被执行」的防护。
 * 3) 每层一个清晰的小结（tests / pass / fail），CI 日志里一眼能看出红在哪一层。
 *
 * 跑法
 * ----
 *   node tests/run-layer.mjs unit
 *   node tests/run-layer.mjs integration
 *   node tests/run-layer.mjs system
 *   node tests/run-layer.mjs all        # = package.json 的 `pnpm test`
 *   node tests/run-layer.mjs --list     # 只打印分层清单与文件数，不跑测试
 *
 * 退出码：0 = 选中的层全绿；1 = 至少一层失败。
 *
 * 注意：`files` 用 `node --test` 跑（node 默认每个文件一个子进程，天然进程隔离）；
 * `scripts` 里的文件按 `node <file>` 直接执行（适合将来需要自定义退出码的独立运行器）。
 * 两类的**摘要解析按 `kind` 显式分派**，不靠「结果数组第几位」猜——某一层出现多个
 * `node --test` 批次或 `scripts` 排在 `files` 前面时，计数不会串到错误的 parser 上。
 * 目前所有测试文件（含 repeatNavigation）都是标准 `node:test`，所以两种 kind 共用
 * `node --test` 的尾部摘要格式；新增非 `node:test` 的脚本必须先给它自己的 parser，
 * 否则宁可报「未解析到计数」也不静默套用错误格式。
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.dirname(TESTS_DIR);
const MANIFEST_PATH = path.join(TESTS_DIR, 'manifest', 'layers.json');

/** 读取并做静态校验：字段齐全、文件存在、无重复、无遗漏。 */
export function loadManifest() {
  const raw = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  const layers = raw.layers;
  if (!Array.isArray(layers) || layers.length === 0) {
    throw new Error(`${MANIFEST_PATH}: layers 为空`);
  }

  const seen = new Map();
  for (const layer of layers) {
    if (!layer.name || !Array.isArray(layer.files) || !Array.isArray(layer.scripts ?? [])) {
      throw new Error(`${MANIFEST_PATH}: 层 ${layer.name ?? '(无名)'} 字段不完整`);
    }
    layer.scripts = layer.scripts ?? [];
    for (const file of [...layer.files, ...layer.scripts]) {
      const previous = seen.get(file);
      if (previous) {
        throw new Error(`${file} 同时登记在 ${previous} 和 ${layer.name}（必须唯一）`);
      }
      seen.set(file, layer.name);
    }
  }

  // 反向校验：磁盘上的每个 tests/*.test.mjs 都必须被某一层收走。
  const onDisk = readdirSync(TESTS_DIR)
    .filter(name => name.endsWith('.test.mjs'))
    .map(name => `tests/${name}`);
  const orphans = onDisk.filter(file => !seen.has(file));
  const missing = [...seen.keys()].filter(file => !onDisk.includes(file));
  if (orphans.length > 0) {
    throw new Error(`这些测试文件没有登记到任何层：${orphans.join(', ')}`);
  }
  if (missing.length > 0) {
    throw new Error(`manifest 里登记了不存在的文件：${missing.join(', ')}`);
  }

  return layers;
}

/** 从 `node --test` 的尾部摘要里取 tests / pass / fail（取最后一次出现）。 */
export function parseNodeTestSummary(output) {
  const pick = key => {
    const matches = [...output.matchAll(new RegExp(`^# ${key} (\\d+)$`, 'gm'))];
    return matches.length > 0 ? Number(matches.at(-1)[1]) : null;
  };
  return { tests: pick('tests'), pass: pick('pass'), fail: pick('fail') };
}

/**
 * 按子进程类型（`kind`）选解析器。
 *
 * - `node-test`：`node --test` 批次；
 * - `script`：`node <file>` 独立脚本，当前约定同样输出 `node:test` 摘要
 *   （repeatNavigation 已迁移为标准 node:test）。
 *
 * 未知 kind 直接抛错：宁可让配置错误显形，也不猜格式把计数算错。
 */
export function parseSummary(entry) {
  switch (entry.kind) {
    case 'node-test':
    case 'script':
      return parseNodeTestSummary(entry.output);
    default:
      throw new Error(`未知的测试进程类型：${entry.kind}`);
  }
}

function run(cmd, args, label, kind) {
  const started = Date.now();
  const result = spawnSync(cmd, args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    // 子进程输出原样转发，同时留在内存里解析小结。
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
    maxBuffer: 64 * 1024 * 1024
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  process.stdout.write(output);
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const status = result.status === 0 ? 'ok' : `FAIL (exit ${result.status ?? 'signal'})`;
  console.log(`\n── ${label}: ${status} in ${seconds}s\n`);
  return { kind, ok: result.status === 0, output, seconds: Number(seconds) };
}

/**
 * 汇总一批子进程结果（纯函数，供 runLayer 与守门测试共用）。
 * 分派只看 `entry.kind`，与数组顺序、`files`/`scripts` 的先后无关。
 */
export function summarizeResults(results) {
  const ok = results.every(entry => entry.ok);
  const numbers = results.map(parseSummary);
  const sum = key => numbers.reduce((total, entry) => total + (entry[key] ?? 0), 0);
  return { ok, tests: sum('tests'), pass: sum('pass'), fail: sum('fail') };
}

function runLayer(layer) {
  console.log(`\n${'═'.repeat(72)}\n${layer.name.toUpperCase()} — ${layer.title}\n${'═'.repeat(72)}`);
  const results = [];

  if (layer.files.length > 0) {
    results.push(
      run(
        process.execPath,
        ['--test', ...layer.files],
        `${layer.name}: node --test (${layer.files.length} files)`,
        'node-test'
      )
    );
  }
  for (const script of layer.scripts) {
    results.push(run(process.execPath, [script], `${layer.name}: node ${script}`, 'script'));
  }

  return { layer: layer.name, ...summarizeResults(results) };
}

function main() {
  let layers;
  try {
    layers = loadManifest();
  } catch (error) {
    // 清单写错（重复 / 遗漏 / 文件不存在）是配置错误，不是测试失败：单独退出码 2，
    // 且只打一行可读信息，不甩整段堆栈。
    console.error(`\n分层清单有误（${MANIFEST_PATH}）：\n  ${error.message}\n`);
    process.exit(2);
  }
  const args = process.argv.slice(2);

  if (args.includes('--list') || args.includes('-l')) {
    for (const layer of layers) {
      const total = layer.files.length + layer.scripts.length;
      console.log(`${layer.name.padEnd(12)} ${String(total).padStart(2)} files — ${layer.title}`);
      for (const file of [...layer.files, ...layer.scripts]) console.log(`  ${file}`);
    }
    console.log(`\n共 ${layers.reduce((n, l) => n + l.files.length + l.scripts.length, 0)} 个测试文件`);
    return;
  }

  const requested = args.length === 0 ? ['all'] : args;
  const unknown = requested.filter(name => name !== 'all' && !layers.some(layer => layer.name === name));
  if (unknown.length > 0) {
    console.error(`未知层级：${unknown.join(', ')}（可选：${layers.map(l => l.name).join(' / ')} / all）`);
    process.exit(2);
  }
  const selected = requested.includes('all') ? layers : layers.filter(layer => requested.includes(layer.name));

  const summaries = selected.map(runLayer);

  console.log(`\n${'═'.repeat(72)}\nSUMMARY\n${'═'.repeat(72)}`);
  for (const entry of summaries) {
    const numbers = [entry.tests, entry.pass, entry.fail].map(n => String(n).padStart(4)).join(' /');
    const counts = entry.tests === 0 ? '   (未解析到计数)' : `tests/pass/fail${numbers}`;
    console.log(`${entry.ok ? 'PASS' : 'FAIL'}  ${entry.layer.padEnd(12)} ${counts}`);
  }
  const failed = summaries.filter(entry => !entry.ok);
  if (failed.length > 0) {
    console.log(`\n${failed.length} 层失败：${failed.map(entry => entry.layer).join(', ')}`);
    process.exit(1);
  }
  console.log('\n全部通过。');
}

// 作为脚本直接运行时才执行 main；被测试 import 时只暴露纯函数。
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) main();
