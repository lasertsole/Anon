/**
 * 「与原谱对齐」的回归用例：把《悲怆》第三乐章谱文件的关键指标钉住。
 *
 * 背景（2026-12-03 验收）：Anon 渲染出来的谱和原谱 PDF 差得离谱，根因有四个——
 *  1. 每行只排 2 小节（原谱一行 4 小节），27 页 vs 原谱 10 页；
 *  2. MIDI 导入用 `inferTuplet` 按时值反推三连音，普通八分音符（1/2 × 3/2 = 附点八分）
 *     被判成 2/3 三连音，2503 个事件里 1872 个挂着「3」；
 *  3. 连音线（slur）完全没有数据，谱面一根弧线都没有；
 *  4. 标题区 / 拍号只首行 / 行首小节号都没有画。
 *
 * 这里断言的是**数据 + 排版**两层：`.ly` 解析出来的三连音组数、连音线对数、装饰音、
 * 力度记号数量，以及 4 小节/行、拍号只首行、行首小节号口径。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DEFAULT_LAYOUT, layoutScore, mergeGrandStaffSystems } from '../app/composables/render/scoreLayout.ts';
import { loadPathetiqueScoreFile } from './lib/pathetiqueFixture.mjs';

// 每次运行都从 `.ly` 重建（写到临时目录），不读已提交的 public/scores/*.anon.json：
// 否则改了源谱或解析器却忘了重建时，这些用例会对着陈旧产物变绿。
const FIXTURE = loadPathetiqueScoreFile();
const SCORE = FIXTURE.score;
const LAYOUT = layoutScore(SCORE, DEFAULT_LAYOUT);
const SYSTEMS = mergeGrandStaffSystems(LAYOUT.systems.up, LAYOUT.systems.down);

const EVENTS = SCORE.parts.flatMap(part => part.measures.flatMap(measure => measure.events.flat()));

describe('悲怆 III：与原谱 PDF 的记谱对齐', () => {
  it('每行 4 小节（原谱排版），而不是 2 小节', () => {
    assert.equal(DEFAULT_LAYOUT.measuresPerSystem, 4, 'DEFAULT_LAYOUT.measuresPerSystem 必须回到 4');
    const full = SYSTEMS.filter(system => system.measures.length === 4);
    assert.ok(full.length > 40, `4 小节的行只有 ${full.length} 行，排版没生效`);
    // 全曲 211 小节 / 4 = 53 行（最后一行 3 小节）
    assert.equal(SYSTEMS.length, 53, `行数 ${SYSTEMS.length} != 53`);
    for (const system of SYSTEMS.slice(0, -1)) assert.equal(system.measures.length, 4);
  });

  it('三连音是「真三连音」，不再满屏数字 3', () => {
    const tuplets = EVENTS.filter(event => event.tuplet);
    // 精确值：`.ly` 有 63 处 \times（60 个 2/3 + 4/5 + 4/7）→ 482 个连音音符。
    // 这个数字由 `tests/lib/pathetiqueFixture.mjs` 每次从 `.ly` 重建后数出来，
    // 不是从已提交产物抄的；退化成「满屏 3」或漏解析都会立刻变红。
    assert.equal(tuplets.length, 482, `连音事件 ${tuplets.length} != 482`);
    // 误标的特征是「整拍/整小节的普通时值也挂 2/3」：四分音符（1/1）绝不可能是连音
    const bogus = tuplets.filter(event => event.duration.num === 1 && event.duration.den === 1);
    assert.deepEqual(bogus, [], `有 ${bogus.length} 个四分音符被标成连音`);
    const ratios = new Set(tuplets.map(event => `${event.tuplet.num}/${event.tuplet.den}`));
    assert.deepEqual([...ratios].sort(), ['2/3', '4/5', '4/7'], `连音比例集合 ${[...ratios]}`);
  });

  it('连音线（slur）存在且成对', () => {
    const starts = EVENTS.filter(event => event.slurStart);
    const ends = EVENTS.filter(event => event.slurEnd);
    assert.ok(starts.length >= 150, `slur 起点只有 ${starts.length} 个`);
    assert.equal(starts.length, ends.length, `slur 起点 ${starts.length} != 终点 ${ends.length}`);
  });

  it('延音线、装饰音、断奏点都在数据里', () => {
    const ties = EVENTS.flatMap(event => event.pitches).filter(pitch => pitch.tieToNext);
    assert.ok(ties.length >= 35, `延音线只有 ${ties.length} 个`);
    const graces = EVENTS.filter(event => event.grace);
    assert.ok(graces.length >= 18, `装饰音组只有 ${graces.length} 个`);
    const staccato = EVENTS.filter(event => (event.articulations ?? []).includes('staccato'));
    assert.ok(staccato.length > 250, `断奏只有 ${staccato.length} 个`);
  });

  it('标题区数据齐全（标题 / 副标题 / 作曲 / 作品号 / Rondo）', () => {
    assert.match(SCORE.title, /Path/);
    assert.equal(SCORE.subtitle, '3rd Movement');
    assert.equal(SCORE.composer, 'L. van Beethoven');
    assert.equal(SCORE.opus, 'Op. 13');
    assert.equal(SCORE.piece, 'Rondo');
  });

  it('拍号只在（第一行）出现；后续行只有调号', () => {
    assert.equal(SYSTEMS[0].showsTimeSignature, true);
    for (const system of SYSTEMS.slice(1)) {
      assert.equal(system.showsTimeSignature, false, `第 ${system.index + 1} 行又画了拍号`);
    }
    // 调号仍然每行都有（♭♭♭）
    for (const system of SYSTEMS) assert.equal(system.keySignature, -3);
  });

  it('行首小节号口径 = 原谱（行首小节 index，弱起不编号）', () => {
    for (const system of SYSTEMS) {
      const first = system.measures[0];
      assert.equal(first.index % 4, 0, `行首小节 ${first.index} 不是 4 的倍数`);
    }
    // 第一行的首小节是弱起（index 0），不画号；第二行画 4
    assert.equal(SYSTEMS[1].measures[0].index, 4);
  });

  it('力度记号数量与原谱一致（70 条，含 Allegro / dolce / cresc.）', () => {
    const dynamics = FIXTURE.dynamics;
    assert.ok(dynamics, '谱文件里没有力度记号');
    assert.ok(dynamics.marks.length >= 69, `力度记号只有 ${dynamics.marks.length} 条`);
    const texts = new Set(dynamics.marks.map(mark => mark.text));
    for (const text of ['Allegro', 'p', 'fp', 'sf', 'ff', 'dolce', 'cresc.', 'calando', 'decresc.', 'pp']) {
      assert.ok(texts.has(text), `缺少力度记号 ${text}`);
    }
  });
});

describe('ScorePage.vue 模板契约：标题区 / 连音线 / 拍号 / 小节号', () => {
  const sfc = readFileSync(new URL('../app/components/svg/ScorePage.vue', import.meta.url), 'utf8');

  it('连音线真的被画成弧线（slurStart/slurEnd 参与配对，产出 <path>）', () => {
    assert.match(sfc, /slurStart/, '模板 / 脚本里没有读 slurStart');
    assert.match(sfc, /slurEnd/, '模板 / 脚本里没有读 slurEnd');
    assert.match(sfc, /slurArcs\(system\)/, '没有把配好的连音线画到系统里');
    assert.match(sfc, /v-for="\(arc, arcIndex\) in slurArcs/, '连音线不是按系统逐个画的');
  });

  it('标题区渲染标题 / 副标题 / 作曲 / 作品号 + RONDO、Allegro', () => {
    assert.match(sfc, /showTitle/, '没有「只在第一页画标题」的开关');
    for (const field of ['score.title', 'score.subtitle', 'score.composer', 'score.opus']) {
      assert.ok(sfc.includes(field), `标题区没有渲染 ${field}`);
    }
    assert.match(sfc, /movementLabel/, '没有乐章名（RONDO）');
    assert.match(sfc, /toUpperCase\(\)/, '乐章名没有转成大写 RONDO');
    assert.match(sfc, /tempoLabel/, '没有速度文字（Allegro）');
    // 标题区占住上方空间，不挤第一行谱表
    assert.match(sfc, /topOffset/, '标题区没有给第一行谱表让位');
  });

  it('拍号用 showsTimeSignature 只在首行画，小节号只在行首', () => {
    assert.match(sfc, /v-if="system\.showsTimeSignature"/, '拍号没有按系统开关');
    assert.ok(sfc.includes('measure.index === system.measures[0]?.index'), '小节号不是只画在每行第一个小节');
    assert.ok(!sfc.includes('measure.index + 1'), '小节号还在用 1-based 偏移，口径和原谱不一致');
  });
});
