/**
 * 乐队总谱页的装配契约（源码级）。
 *
 * bandScore.test.mjs 覆盖模型 / 排版 / 播放时间轴；这里锁住页面是否真的把
 * 四件乐器的内置谱聚起来、渲染 N 谱表、并提供 concert/transposed 切换与齐奏按钮。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const PAGE = read('../app/pages/band.vue');
const NAV = read('../app/layouts/default.vue');

describe('乐队总谱页', () => {
  it('读四件乐器的内置谱并交给 buildBandScore', () => {
    for (const path of [
      '/scores/sample-melody.anon.json',
      '/scores/hope-flower-guitar.anon.json',
      '/scores/demo-bass.anon.json',
      '/scores/demo-drum.anon.json'
    ]) {
      assert.ok(PAGE.includes(path), `没有载入 ${path}`);
    }
    assert.match(PAGE, /buildBandScore\(\{/);
    assert.match(PAGE, /piano,/);
    assert.match(PAGE, /guitar: guitarFile\.tab/);
    assert.match(PAGE, /bass: bassFile\.editor\.notes/);
    assert.match(PAGE, /drum: drumFile\.drum/);
  });

  it('渲染 BandScorePage，并切换 concert / transposed', () => {
    assert.match(PAGE, /<SvgBandScorePage/);
    assert.match(PAGE, /:mode="mode"/);
    assert.match(PAGE, /value="concert"/);
    assert.match(PAGE, /value="transposed"/);
  });

  it('齐奏按钮接 playBand，鼓事件按 GM key 派发到鼓音色', () => {
    assert.match(PAGE, /playBand\(bandScore\.value, \{/);
    assert.match(PAGE, /MIDI_TO_DRUM\.get\(event\.midi\)/);
    assert.match(PAGE, /playDrumHit\(drum,/);
    assert.match(PAGE, /playNote\(event\.midi, 'quarter'/);
    assert.match(PAGE, /onBeforeUnmount\(stopEnsemble\)/);
  });

  it('共享导航有 /band 入口，不必手输 URL 才能进总谱页', () => {
    assert.match(NAV, /data-test="nav-band"/);
    assert.match(NAV, /to="\/band"/);
    assert.match(NAV, /t\('scorePage\.navBand'\)/);
  });
});

describe('乐队总谱页四语文案', () => {
  it('标题 / 加载 / 失败 / 控制按钮都有四语', () => {
    for (const code of ['zh', 'en', 'ja', 'ko']) {
      const dict = JSON.parse(read(`../app/i18n/locales/${code}.json`));
      for (const key of ['title', 'subtitle', 'loading', 'failed', 'play', 'stop', 'mode', 'prev', 'next']) {
        assert.ok(typeof dict.band?.[key] === 'string' && dict.band[key].length > 0, `${code} band.${key} 缺失`);
      }
      assert.ok(
        typeof dict.scorePage?.navBand === 'string' && dict.scorePage.navBand.length > 0,
        `${code} navBand 缺失`
      );
    }
  });
});
