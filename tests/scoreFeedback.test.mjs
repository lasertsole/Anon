/**
 * score.vue / ScoreFileBar.vue 的错误反馈契约（源码级）。
 *
 * 为什么是源码级：这两个是 SFC，测试环境不启动 Vue 运行时（与
 * scorePageTemplate.test.mjs 同一策略）。这里只锁住几条容易回退的结构事实：
 *
 *  1) score.vue 只有唯一的 `feedback` 状态源，不再有 errorKey / notice / status 三套
 *     各自赋值的旧路径；
 *  2) 加载失败路径会 console.error（带上下文），不再静默吞错；
 *  3) 模板不再用 `score!` 非空断言，改为 `v-else-if="score"` 守卫；
 *  4) ScoreFileBar 的 catch 会清掉上一次的 detail，避免残留旧错误文案。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

const SCORE_PAGE = read('../app/pages/score.vue');
const FILE_BAR = read('../app/components/dom/ScoreFileBar.vue');

describe('score.vue 的反馈状态机', () => {
  it('只有 feedback 一个状态源，旧的 errorKey / notice / status ref 已移除', () => {
    assert.match(SCORE_PAGE, /const feedback = ref<Feedback>/);
    assert.ok(!/const errorKey\s*=\s*ref/.test(SCORE_PAGE), '仍有 errorKey ref');
    assert.ok(!/const notice\s*=\s*ref/.test(SCORE_PAGE), '仍有 notice ref');
    assert.ok(!/const status\s*=\s*ref/.test(SCORE_PAGE), '仍有 status ref（应为 computed 派生）');
    assert.ok(!/notice\.value/.test(SCORE_PAGE), '仍有 notice.value 赋值');
  });

  it('所有失败都写成 load-error / save-error，status 由 feedback 派生', () => {
    const loadErrors = [...SCORE_PAGE.matchAll(/kind:\s*'load-error'/g)];
    assert.ok(loadErrors.length >= 4, `load-error 分支太少：${loadErrors.length}`);
    assert.match(SCORE_PAGE, /kind:\s*'save-error'/);
    assert.match(SCORE_PAGE, /feedback\.value\.kind === 'load-error'\) return 'failed'/);
  });

  it('onMounted 的 catch 会记录上下文并给用户可见反馈', () => {
    const catchBlock = SCORE_PAGE.slice(SCORE_PAGE.indexOf('onMounted(async () => {'));
    assert.match(catchBlock, /console\.error\('\[score\] failed to load score'/);
    assert.match(catchBlock, /feedback\.value = \{[\s\S]*?kind:\s*'load-error'/);
    assert.match(catchBlock, /if \(feedback\.value\.kind !== 'load-error'\)/);
  });

  it('非法 file 参数也会 console.error（不静默）', () => {
    assert.match(SCORE_PAGE, /console\.error\('\[score\] rejected file query'/);
  });

  it('模板用 v-else-if="score" 守卫，不再有非空断言', () => {
    assert.match(SCORE_PAGE, /v-else-if="score"/);
    assert.ok(!/:score="score!"/.test(SCORE_PAGE), '模板仍在使用 score! 非空断言');
  });
});

describe('ScoreFileBar.vue 的过期 detail', () => {
  it('读文件失败的 catch 先清 detail 再设 error status', () => {
    const match = FILE_BAR.match(/catch\s*\{([\s\S]*?)\n\s*\}/);
    assert.ok(match, '找不到 catch 块');
    const body = match[1];
    assert.match(body, /detail\.value\s*=\s*''/, 'catch 没有清 detail，会残留旧错误文案');
    assert.match(body, /status\.value\s*=\s*\{\s*kind:\s*'error'/);
  });
});
