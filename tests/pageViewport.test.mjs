/**
 * 发行阻断修复的回归测试（分页白屏/上移、导航遮挡）。
 *
 * #1 分页白屏：ScorePage.vue 分页时系统 y 是全局累计的，若不减掉本页首系统的
 *    基线 y，非首页系统会画在 viewBox 之外。这里用真实排版数据模拟分页 slice，
 *    断言「位移后的首系统 y」与「首条谱线 y」都落回页内视口顶部。
 * #1b 分页上移：非首页曾经只留 `lineGap` 的页顶（首页是标题区的 11 个线间距），
 *    导致第 2 页起整页上移、viewBox 变矮后被 `meet` 放大。这里断言每页首谱线
 *    落在与首页相同的基线，且满页的 viewBox 高度一致。
 * #2 导航遮播放按钮：default.vue 的 .nav 必须是正常流顶条（非 fixed 浮层），
 *    否则盖住 /score 工具栏左上角的播放按钮。这里做模板契约断言（无浏览器）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DEFAULT_LAYOUT, layoutPart } from '../app/composables/render/scoreLayout.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';

const SCORE_PAGE_URL = new URL('../app/components/svg/ScorePage.vue', import.meta.url);
const DEFAULT_LAYOUT_URL = new URL('../app/layouts/default.vue', import.meta.url);
const INDEX_URL = new URL('../app/pages/index.vue', import.meta.url);
const SCORE_URL = new URL('../app/pages/score.vue', import.meta.url);
const SCORES_URL = new URL('../app/pages/scores.vue', import.meta.url);

const read = url => readFileSync(url, 'utf8');

describe('分页白屏回归（#1）', () => {
  it('真实排版的系统 y 是全局累计：slice 到非首页时首系统 y 远大于 0', () => {
    const midi = readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url));
    const { score } = importMidi(new Uint8Array(midi));
    const systems = layoutPart(score.parts[0].measures, score.parts[0].clef ?? 'treble', -3, DEFAULT_LAYOUT);
    assert.ok(systems.length > 8, `系统数不足，无法覆盖非首页：${systems.length}`);
    // 第 9 个系统（非首页）的全局 y 必须显著大于 0——这正是白屏的根因数据。
    assert.ok(systems[8].y > 0, '系统 y 不是全局累计，白屏回归前提不成立');
    assert.ok(systems[8].y > systems[0].y, '后续系统 y 没有递增');
  });

  it('任意页顶部留白与首页一致：首谱线同一基线、整页 viewBox 高度一致', () => {
    const midi = readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url));
    const { score } = importMidi(new Uint8Array(midi));
    const systems = layoutPart(score.parts[0].measures, score.parts[0].clef ?? 'treble', -3, DEFAULT_LAYOUT);
    const perPage = 4;
    const lineGap = DEFAULT_LAYOUT.lineGap;
    // 所有页都应按首页标题区高度预留页顶；首系统第一条谱线因此固定在 12 个线间距。
    const topOffset = lineGap * 11;
    const expectedFirstLine = topOffset + lineGap;
    const systemHeight = systems[1].y - systems[0].y;
    let firstPageHeight;

    for (let from = 0; from < systems.length; from += perPage) {
      const page = systems.slice(from, from + perPage);
      if (!page.length) continue;
      const pageNo = from / perPage + 1;
      const baseY = page[0]?.y ?? 0;
      const shift = topOffset - baseY;
      const firstLineAfterShift = page[0].staffLines.upper[0] + shift;
      // 非首页曾经用 lineGap 做 topOffset，首谱线会从 108 掉到 18（整页上移 10 个线间距）。
      assert.ok(
        Math.abs(firstLineAfterShift - expectedFirstLine) < 1e-9,
        `第 ${pageNo} 页首谱线位移后 y=${firstLineAfterShift}，与首页基线 ${expectedFirstLine} 不一致`
      );
      // 首页 baseY=0，位移应退化为原来的 topOffset（不破坏首页）。
      if (from === 0) assert.equal(shift, topOffset, '首页位移不再是 topOffset，首页被破坏');
      // viewBox 高度必须只随系统数变化：满页高度一致，翻页时 SVG 的 meet 缩放才不会跳变。
      const pageHeight = page.length * systemHeight + lineGap * 3 + topOffset;
      if (page.length === perPage) {
        if (firstPageHeight === undefined) firstPageHeight = pageHeight;
        else
          assert.ok(
            Math.abs(pageHeight - firstPageHeight) < 1e-9,
            `第 ${pageNo} 页 viewBox 高 ${pageHeight}，与首页 ${firstPageHeight} 不一致`
          );
      }
    }
  });

  it('ScorePage.vue 的 topOffset 不随首页/非首页变化，height 复用同一个 topOffset', () => {
    const sfc = read(SCORE_PAGE_URL);
    assert.match(sfc, /const topOffset = computed\(\(\) => lineGap\.value \* 11\)/, 'topOffset 没有固定为标题区高度');
    assert.ok(!/topOffset\s*=\s*computed\(\(\) =>\s*\(?\s*showTitle/.test(sfc), 'topOffset 仍按 showTitle 分支');
    assert.match(sfc, /const height = computed\(\(\) =>[\s\S]*?\+ topOffset\.value\)/, 'height 没有复用 topOffset');
  });

  it('ScorePage.vue 模板用 baseY 补偿，且 slur yOf 有守卫', () => {
    const sfc = read(SCORE_PAGE_URL);
    assert.match(sfc, /const baseY = computed\(\(\) => systems\.value\[0\]\?\.y \?\? 0\)/, '缺少 baseY computed');
    assert.match(sfc, /translate\(0 \$\{topOffset - baseY\}\)/, '<g> 位移没有减去 baseY');
    // slur yOf 不再对 system / top 用 ! 强断言（跨页 slur 找不到系统时跳过而非崩）。
    assert.ok(!sfc.includes('systems.value.find(item => item.index === n.system)!'), 'slur yOf 仍有 system 非空断言');
    assert.match(
      sfc,
      /const y1 = yOf\(open\);[\s\S]*?if \(y1 === undefined \|\| y2 === undefined\) continue;/,
      'y1/y2 缺少 undefined 守卫'
    );
  });
});

describe('导航遮挡回归（#2）', () => {
  it('default.vue 的 .nav 是正常流顶条，不是 fixed 浮层', () => {
    const src = read(DEFAULT_LAYOUT_URL);
    assert.match(src, /position: static;/, '.nav 没有取消 fixed');
    assert.ok(!/\.nav\s*\{[^}]*position: fixed/s.test(src), '.nav 仍是 position: fixed 浮层');
    assert.ok(!/\.nav\s*\{[^}]*z-index:\s*60/s.test(src), '.nav 仍有 z-index:60 浮层层级');
    assert.match(src, /flex: 0 0 auto;/, '.nav 没有 flex 收缩保护');
  });

  it('三个页面根节点用 flex 占剩余空间（不与顶条叠加溢出）', () => {
    for (const [label, url] of [
      ['/', INDEX_URL],
      ['/score', SCORE_URL],
      ['/scores', SCORES_URL]
    ]) {
      const src = read(url);
      assert.match(src, /flex: 1 1 auto;/, `${label} 根节点没有 flex:1 占剩余空间`);
      assert.match(src, /min-height: 0;/, `${label} 根节点没有 min-height:0`);
    }
  });
});
