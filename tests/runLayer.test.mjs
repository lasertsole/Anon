/**
 * 分层测试运行器（tests/run-layer.mjs）的守门用例。
 *
 * 重点：摘要解析必须按子进程的 `kind` 分派，而不是「结果数组第几位」。
 * 这些用例直接喂合成的子进程输出，覆盖：
 *  - `script` 排在 `node-test` 批次之前时，计数仍归到正确的 parser；
 *  - 同一层多个 `node --test` 批次时逐批累加；
 *  - 未知 kind 直接报错，绝不猜格式；
 *  - repeatNavigation 已从 scripts 迁到 unit.files（标准 node:test）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadManifest, parseSummary, summarizeResults } from './run-layer.mjs';

/** 造一段 `node --test` 尾部摘要。 */
const summary = (tests, pass, fail) => `# tests ${tests}\n# pass ${pass}\n# fail ${fail}\n# duration_ms 1\n`;

describe('run-layer 摘要分派', () => {
  it('scripts 排在 files 之前时仍按 kind 解析，计数不被顺序带偏', () => {
    const results = [
      { kind: 'script', ok: true, output: summary(4, 4, 0) },
      { kind: 'node-test', ok: true, output: summary(2, 2, 0) },
      { kind: 'node-test', ok: false, output: summary(3, 2, 1) }
    ];

    assert.deepEqual(summarizeResults(results), { ok: false, tests: 9, pass: 8, fail: 1 });
  });

  it('多个 node-test 批次逐批累加，不互相覆盖', () => {
    const results = [
      { kind: 'node-test', ok: true, output: summary(7, 7, 0) },
      { kind: 'node-test', ok: true, output: summary(11, 11, 0) }
    ];

    assert.deepEqual(summarizeResults(results), { ok: true, tests: 18, pass: 18, fail: 0 });
  });

  it('未知 kind 抛错，而不是静默套用错误 parser', () => {
    assert.throws(() => parseSummary({ kind: 'mystery', output: summary(1, 1, 0) }), /未知的测试进程类型/);
  });

  it('repeatNavigation 已登记在 unit.files，unit.scripts 为空', () => {
    const unit = loadManifest().find(layer => layer.name === 'unit');
    assert.ok(unit.files.includes('tests/repeatNavigation.test.mjs'));
    assert.deepEqual(unit.scripts, []);
  });
});
