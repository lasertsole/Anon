/**
 * 乐器分轨引擎的守门用例：只管纯逻辑（模型清单、命令拼装、文件名清洗）。
 * 真跑 demucs 要下载 GB 级权重，属于手工验收。
 */
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  DEMUCS_REPOS,
  STEM_LABELS,
  STEM_MODELS,
  demucsCacheDir,
  demucsCommand,
  downloadPercent,
  hasStemWeights,
  isStemModel,
  lastMeaningful,
  parseProgress,
  parseTqdmBytes,
  splitStemCommandLine,
  stemWeightSignatures,
  stemsRoot
} from '../server/utils/stem-engine.ts';

describe('分轨模型清单', () => {
  it('六轨模型排第一（乐器分轨默认）', () => {
    const sorted = [...STEM_MODELS].sort((a, b) => a.rank - b.rank);
    assert.equal(sorted[0].id, 'htdemucs_6s');
    assert.deepEqual(sorted[0].stems, ['vocals', 'drums', 'bass', 'other', 'guitar', 'piano']);
  });

  it('只有三个合法模型，四轨/六轨的 stem 都认识', () => {
    assert.equal(isStemModel('htdemucs_ft'), true);
    assert.equal(isStemModel('htdemucs_6s'), true);
    assert.equal(isStemModel('htdemucs'), true);
    assert.equal(isStemModel('bs_roformer'), false);
    for (const stem of ['vocals', 'drums', 'bass', 'other', 'guitar', 'piano']) {
      assert.ok(STEM_LABELS[stem], `${stem} 缺中文名`);
    }
  });
});

describe('demucs 命令', () => {
  it('默认用 uvx + numpy 补丁，带上镜像端点由进程环境注入', () => {
    const { cmd, args } = demucsCommand('htdemucs_6s', 'C:\\out', 'C:\\in\\mix.wav', {});
    assert.equal(cmd, 'uvx');
    assert.ok(args.includes('--with'), '必须补 numpy，demucs 的元数据漏了它');
    assert.ok(args.includes('numpy'));
    assert.equal(args.includes('--torch-backend=auto'), false, '默认走 CPU torch，别强拉 1.9GB');
    assert.deepEqual(args.slice(args.indexOf('-n'), args.indexOf('-o')), ['-n', 'htdemucs_6s']);
    assert.ok(args.includes('{track}/{stem}.{ext}'));
    assert.equal(args[args.length - 1], 'C:\\in\\mix.wav');
  });

  it('STEM_TORCH_BACKEND 才切到显卡版 torch', () => {
    const { args } = demucsCommand('htdemucs_ft', 'o', 'i', { STEM_TORCH_BACKEND: 'auto' });
    assert.equal(args[0], '--torch-backend=auto');
  });

  it('STEM_CMD 可以整条替换（测试/自定义环境用）', () => {
    const { cmd, args } = demucsCommand('htdemucs', 'x', 'y', { STEM_CMD: 'node "./stub.mjs" --flag' });
    assert.equal(cmd, 'node');
    assert.deepEqual(args, ['./stub.mjs', '--flag']);
  });
});

describe('进度解析', () => {
  it('从 tqdm 行里取最大百分比，没有就返回 null', () => {
    assert.equal(parseProgress(' 50%|█████     | 11.7/23.4 [00:02<00:02]'), 50);
    assert.equal(parseProgress('  0%|\r 25%|██▌\r100%|███| 23.4/23.4'), 100);
    assert.equal(parseProgress('Separating track mix.wav'), null);
  });
});

describe('权重与下载', () => {
  it('三个模型映射到 adefossez 的 HF 仓库（demucs hf.py 的规则）', () => {
    assert.equal(DEMUCS_REPOS.htdemucs_6s, 'adefossez/HTDemucs-6s');
    assert.equal(DEMUCS_REPOS.htdemucs_ft, 'adefossez/HTDemucs-ft');
    assert.equal(DEMUCS_REPOS.htdemucs, 'adefossez/HTDemucs');
  });

  it('下载百分比：没总字节时是 0，正常按字节算，超了封顶 100', () => {
    assert.equal(downloadPercent(0, 0), 0);
    assert.equal(downloadPercent(27_500_000, 55_000_000), 50);
    assert.equal(downloadPercent(999, 100), 100);
  });

  it('从 tqdm 行里抠下载字节（xet 模式下目录体积涨得晚）', () => {
    assert.deepEqual(parseTqdmBytes('Downloading data:  45%|██▌  | 25.0M/55.0M [00:03<00:04]'), {
      done: Math.round(25 * 1024 ** 2),
      total: Math.round(55 * 1024 ** 2)
    });
    assert.deepEqual(parseTqdmBytes(' 10%|█ | 1.50G/15G'), {
      done: Math.round(1.5 * 1024 ** 3),
      total: 15 * 1024 ** 3
    });
    assert.equal(parseTqdmBytes('Fetching 4 files: 100%'), null);
  });

  it('项目目录里没下过权重就判定未就绪', () => {
    const empty = join(tmpdir(), `anon-stem-empty-${Date.now()}`);
    assert.equal(hasStemWeights('htdemucs_6s', { ANON_MODELS_DIR: empty }), false);
  });

  it('bag yaml 里的 sig 列表（四轨 ft 要四个文件）', () => {
    assert.deepEqual(stemWeightSignatures("models: ['f7e0c4bc', 'd12395a8', '92cfc3b6', '04573f0d']"), [
      'f7e0c4bc',
      'd12395a8',
      '92cfc3b6',
      '04573f0d'
    ]);
    assert.deepEqual(stemWeightSignatures('models: ["abc"]'), ['abc']);
    assert.deepEqual(stemWeightSignatures('weights: [1, 0]'), []);
  });

  it('hf 的配额警告不当作错误原文', () => {
    const noisy = [
      'warnings.warn(message)',
      'You have used a large amount of egress over the last 30 days.',
      'HTTPError: 429 Client Error: Too Many Requests'
    ].join('\n');
    assert.equal(lastMeaningful(noisy), 'HTTPError: 429 Client Error: Too Many Requests');
  });
});

describe('目录与拆分', () => {
  it('任务目录在 ~/.anon/stems，权重在项目目录的 .models/hf（HF_HOME 优先）', () => {
    assert.equal(stemsRoot('C:\\Users\\u'), join('C:\\Users\\u', '.anon', 'stems'));
    assert.equal(demucsCacheDir({}), join(process.cwd(), '.models', 'hf', 'hub'));
    assert.equal(demucsCacheDir({ ANON_MODELS_DIR: 'D:\\models' }), join('D:\\models', 'hf', 'hub'));
    assert.equal(demucsCacheDir({ HF_HOME: 'D:\\hf' }), join('D:\\hf', 'hub'));
  });

  it('命令行拆分保留引号里的空格', () => {
    assert.deepEqual(splitStemCommandLine('node "C:\\my files\\stub.mjs"'), {
      cmd: 'node',
      args: ['C:\\my files\\stub.mjs']
    });
  });
});
