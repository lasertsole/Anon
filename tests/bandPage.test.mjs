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
    assert.match(PAGE, /playNote\(/);
    assert.match(PAGE, /onBeforeUnmount\(stopEnsemble\)/);
  });

  it('齐奏带力度与乐器配比（不是所有乐器一个响度）', () => {
    // 每个音的力度 × 所在小节解析出的配比 → Tone 增益，鼓与有音高乐器都走同一条
    assert.match(PAGE, /bandGainAt\(event\.velocity, event\.partId, event\.measureIndex/);
    // 时值用总谱算出的真实时长，不再一律截成四分音符
    assert.match(PAGE, /event\.durationSec/);
  });

  it('总谱页有主次混音面板，配比可调并记住', () => {
    assert.match(PAGE, /data-test="band-mix"/);
    assert.match(PAGE, /band-mix-\$\{row\.id\}/);
    assert.match(PAGE, /anon\.band\.mix/);
    assert.match(PAGE, /defaultMixOf\(/);
  });

  it('混音按时间段编辑：段落选择、覆盖写回、可恢复', () => {
    assert.match(PAGE, /data-test="band-mix-scope"/);
    assert.match(PAGE, /mixSections\(/);
    assert.match(PAGE, /rangeOfMeasure\(/);
    assert.match(PAGE, /data-test="band-mix-reset"/);
    assert.match(PAGE, /ranges:/);
  });

  it('总谱分页按本页第一个系统平移，第 2 页不会漂到画布外', () => {
    const SRC = read('../app/components/svg/BandScorePage.vue');
    // 排版层的 system.y 是全曲绝对坐标，整页必须相对本页首系统平移
    assert.match(SRC, /pageOffsetY/);
    assert.match(SRC, /translate\(0 \$\{pageOffsetY\}\)/);
    assert.doesNotMatch(SRC, /translate\(0 \$\{topOffset\}\)/, '绝对平移会把后几页画到页外');
    assert.match(SRC, /systems\.value\[0\]\?\.y/);
  });

  it('翻页到最后一页就禁用「下一页」，翻不出空白页', () => {
    const SRC = read('../app/components/svg/BandScorePage.vue');
    assert.match(SRC, /defineExpose\(\{ systemCount \}\)/);
    assert.match(PAGE, /:disabled="!hasNext"/);
    assert.match(PAGE, /scorePage\.value\?\.systemCount/);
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
      for (const key of [
        'title',
        'subtitle',
        'loading',
        'failed',
        'play',
        'stop',
        'mode',
        'prev',
        'next',
        'mix',
        'mixHint',
        'mixSection',
        'mixAll',
        'mixRange',
        'mixRangeSet',
        'mixReset'
      ]) {
        assert.ok(typeof dict.band?.[key] === 'string' && dict.band[key].length > 0, `${code} band.${key} 缺失`);
      }
      assert.ok(
        typeof dict.scorePage?.navBand === 'string' && dict.scorePage.navBand.length > 0,
        `${code} navBand 缺失`
      );
    }
  });
});
