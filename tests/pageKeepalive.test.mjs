/**
 * keepalive 的模板契约（源码级）。
 *
 * 背景：`<NuxtPage keepalive/>` 是全局 prop。Nuxt 4 的解析顺序是
 *   `props.keepalive ?? route.meta.keepalive ?? default`
 * （见 node_modules/nuxt/dist/pages/runtime/page.js:119），prop 会压过页面 meta，
 * 所以只要留着这个 prop，`definePageMeta({ keepalive: false })` 永远不生效。
 *
 * 本测试锁住「全局 prop 已移除 + 逐页显式声明」这一契约：score 页（210 小节 /
 * 2375 音）不保活，其余页保持保活。这是源码级检查，不启动 Vue 运行时。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

const APP_VUE = read('../app/app.vue');
const SCORE_PAGE = read('../app/pages/score.vue');

/** 取出所有 `<NuxtPage ...>` 开标签。 */
function nuxtPageTags(source) {
  return [...source.matchAll(/<NuxtPage\b[^>]*>/g)].map(match => match[0]);
}

describe('app.vue 不再全局 keepalive', () => {
  it('NuxtPage 上没有 keepalive prop', () => {
    const tags = nuxtPageTags(APP_VUE);
    assert.equal(tags.length, 1, `应恰好有一个 NuxtPage，实际 ${tags.length}`);
    assert.ok(!/keepalive/i.test(tags[0]), `NuxtPage 仍带 keepalive prop：${tags[0]}`);
  });
});

describe('逐页 keepalive 声明', () => {
  it('score 页显式 keepalive: false', () => {
    assert.match(SCORE_PAGE, /definePageMeta\s*\(\s*\{\s*keepalive\s*:\s*false\s*\}\s*\)/);
  });

  it('其余页面显式 keepalive: true', () => {
    for (const page of ['index.vue', 'scores.vue', 'tone-probe.vue']) {
      const source = read(`../app/pages/${page}`);
      assert.match(
        source,
        /definePageMeta\s*\(\s*\{\s*keepalive\s*:\s*true\s*\}\s*\)/,
        `${page} 没有显式 keepalive: true，移除全局 prop 后会变成不保活`
      );
    }
  });
});
