/**
 * 转谱引擎（托管本机 MuScriptor）的守门用例。
 *
 * 只测纯逻辑：命令怎么拼、缓存目录怎么算、状态怎么映射成词条、进度怎么算。
 * 起进程、探活、真下载都不在这里跑（那要网络和权重，属于手工验证）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEFAULT_PORT,
  enginePort,
  hasModelWeights,
  hubCacheDir,
  isModelSize,
  maskToken,
  modelCacheDir,
  modelRepo,
  splitCommandLine,
  startCommand
} from '../server/utils/muscriptor-engine.ts';
import { downloadPercent, engineStateKey, formatBytes, shouldPoll } from '../app/composables/transcribeEngineView.ts';

describe('模型仓库与缓存目录', () => {
  it('规格 -> HF 仓库 id', () => {
    assert.equal(modelRepo('small'), 'MuScriptor/muscriptor-small');
    assert.equal(modelRepo('medium'), 'MuScriptor/muscriptor-medium');
    assert.equal(modelRepo('large'), 'MuScriptor/muscriptor-large');
  });

  it('规格校验只认三个合法值', () => {
    assert.equal(isModelSize('small'), true);
    assert.equal(isModelSize('huge'), false);
    assert.equal(isModelSize(undefined), false);
  });

  it('权重默认落在项目目录 .models/hf，HF_HOME / ANON_MODELS_DIR 优先', () => {
    assert.equal(hubCacheDir('/home/u', {}), join(process.cwd(), '.models', 'hf', 'hub'));
    assert.equal(hubCacheDir('/home/u', { ANON_MODELS_DIR: '/data/models' }), join('/data/models', 'hf', 'hub'));
    assert.equal(hubCacheDir('/home/u', { HF_HOME: '/data/hf' }), join('/data/hf', 'hub'));
  });

  it('仓库名里的斜杠按 HF 规则写成双横线', () => {
    assert.equal(
      modelCacheDir('medium', '/home/u', { ANON_MODELS_DIR: '/data/models' }),
      join('/data/models', 'hf', 'hub', 'models--MuScriptor--muscriptor-medium')
    );
  });
});

describe('「算不算已经下好了」', () => {
  it('空目录 / 空快照目录都不算下好', () => {
    const dir = mkdtempSync(join(tmpdir(), 'anon-model-'));
    assert.equal(hasModelWeights(dir), false);
    mkdirSync(join(dir, 'snapshots', 'abc'), { recursive: true });
    writeFileSync(join(dir, 'snapshots', 'abc', 'config.json'), '{}');
    assert.equal(hasModelWeights(dir), false);
  });

  it('只有够大的权重文件才算下好（401 残留的快照目录不算）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'anon-model-'));
    const rev = join(dir, 'snapshots', 'abc');
    mkdirSync(rev, { recursive: true });
    writeFileSync(join(rev, 'model.safetensors'), Buffer.alloc(64 * 1024));
    assert.equal(hasModelWeights(dir), false, '64KB 只是残片');
    writeFileSync(join(rev, 'model.safetensors'), Buffer.alloc(1024 * 1024));
    assert.equal(hasModelWeights(dir), true);
  });
});

describe('启动命令', () => {
  it('默认用 uvx 拉 PyPI 包，带上模型与端口', () => {
    const { cmd, args } = startCommand('small', DEFAULT_PORT, {});
    assert.equal(cmd, 'uvx');
    assert.deepEqual(args, [
      '--torch-backend=auto',
      'muscriptor',
      'serve',
      '--host',
      '127.0.0.1',
      '--port',
      String(DEFAULT_PORT),
      '--model',
      'small'
    ]);
  });

  it('MUSCRIPTOR_DIR 指向本地源码时用 uv run --directory', () => {
    const { cmd, args } = startCommand('medium', 9000, { MUSCRIPTOR_DIR: 'C:\\repo\\muscriptor' });
    assert.equal(cmd, 'uv');
    assert.equal(args[0], 'run');
    assert.ok(args.includes('C:\\repo\\muscriptor'));
    assert.ok(args.includes('9000'));
  });

  it('端口可由 MUSCRIPTOR_PORT 覆盖，非法值回落到默认', () => {
    assert.equal(enginePort(), DEFAULT_PORT);
    process.env.MUSCRIPTOR_PORT = '8123';
    assert.equal(enginePort(), 8123);
    delete process.env.MUSCRIPTOR_PORT;
  });
});

describe('命令行拆分', () => {
  it('按空白拆，双引号里的空格保留', () => {
    assert.deepEqual(splitCommandLine('node "C:\\my files\\stub.mjs" --port 8222'), {
      cmd: 'node',
      args: ['C:\\my files\\stub.mjs', '--port', '8222']
    });
  });

  it('单段命令也能拆出空参数列表', () => {
    assert.deepEqual(splitCommandLine('uvx'), { cmd: 'uvx', args: [] });
  });
});

describe('token 展示', () => {
  it('只露头尾，短 token 全遮', () => {
    assert.equal(maskToken(''), '');
    assert.equal(maskToken('hf_abcd'), '••••');
    assert.equal(maskToken('hf_1234567890abcd'), 'hf_…abcd');
  });
});

describe('状态与进度展示', () => {
  it('状态 -> 词条 key，缺 token 单独成条', () => {
    assert.equal(engineStateKey('ready'), 'scorePage.engineReady');
    assert.equal(engineStateKey('starting'), 'scorePage.engineStarting');
    assert.equal(engineStateKey('stopped'), 'scorePage.engineStopped');
    assert.equal(engineStateKey('error', 'hf-token-missing'), 'scorePage.engineTokenRequired');
    assert.equal(engineStateKey('error', 'boom'), 'scorePage.engineError');
  });

  it('字节格式化覆盖 KB / MB / GB', () => {
    assert.equal(formatBytes(0), '0 MB');
    assert.equal(formatBytes(512 * 1024), '512 KB');
    assert.equal(formatBytes(3.4 * 1024 * 1024), '3.4 MB');
    assert.equal(formatBytes(2 * 1024 * 1024 * 1024), '2.00 GB');
  });

  it('总量未知时没有百分比（没 token 拿不到 total）', () => {
    assert.equal(downloadPercent(null), null);
    assert.equal(
      downloadPercent({ size: 'small', state: 'running', bytes: 100, total: 0, startedAt: 0, error: '' }),
      null
    );
    assert.equal(
      downloadPercent({ size: 'small', state: 'running', bytes: 50, total: 200, startedAt: 0, error: '' }),
      25
    );
  });

  it('只有启动中或下载中才需要轮询', () => {
    assert.equal(shouldPoll(null), true);
    const base = {
      port: DEFAULT_PORT,
      model: 'medium',
      pid: null,
      startedAt: 0,
      error: '',
      logs: [],
      token: { present: true, source: 'config', masked: 'hf_…abcd' },
      endpoint: '',
      tools: { uvx: true, hf: true },
      download: null,
      models: []
    };
    assert.equal(shouldPoll({ ...base, state: 'ready' }), false);
    assert.equal(shouldPoll({ ...base, state: 'starting' }), true);
    assert.equal(
      shouldPoll({
        ...base,
        state: 'ready',
        download: { size: 'small', state: 'running', bytes: 1, total: 2, startedAt: 0, error: '' }
      }),
      true
    );
  });
});
