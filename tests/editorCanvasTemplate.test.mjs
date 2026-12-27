/**
 * 编辑器画布契约：/ 用**大谱表**渲染，且与 /score 用同一条渲染管线。
 *
 * 为什么用源码级断言（读 SFC 文本，不跑 Vue 运行时）：这个仓库既有 tests/scorePageTemplate
 * 与 tests/noteheadSfcContract 都是这个路子——它们防的是「有人把功能悄悄摘掉」，
 * 不需要浏览器。这里防三件事：
 *
 *  1. 编辑器画布必须是双谱表：复用 SvgScorePage（谱号 / 大括号 / 符头比例都来自它），
 *     不能再退回逐行的单谱表（SvgStaffPaper / SvgStaff / staffNum）。
 *  2. 交互层必须与视觉层同 viewBox 同 preserveAspectRatio，否则命中块和音符会错位；
 *     而且交互层必须「透明不吃其它事件」（pointer-events: none + 命中块 all）。
 *  3. 竖拖改音高必须按**音符所在谱号**反算，不能再出现旧的 heightPercent/100 换算。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const CANVAS_URL = new URL('../app/components/svg/EditorGrandStaff.vue', import.meta.url);
const INDEX_URL = new URL('../app/pages/index.vue', import.meta.url);
const BRIDGE_URL = new URL('../app/composables/editorScoreBridge.ts', import.meta.url);

const read = url => readFileSync(url, 'utf8');

/**
 * 去掉注释后再做「旧画法残留」断言：文件头部的说明文字里会提到 heightPercent / 旧实现，
 * 那是文档不是代码，不能算残留。
 */
const stripComments = text =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter(line => !/^\s*(\/\/|\*)/.test(line))
    .join('\n');

describe('编辑器画布：双谱表模板契约', () => {
  it('用 SvgScorePage 渲染（复用乐谱页的双谱表视觉）', () => {
    const sfc = read(CANVAS_URL);
    assert.match(sfc, /<SvgScorePage/, '编辑器画布没有复用 SvgScorePage');
    assert.match(sfc, /:score="derivedScore"/, 'SvgScorePage 没有接派生乐谱');
    assert.match(sfc, /:systems-per-page="systemCount"/, '编辑器不显示全部系统（会被截断成第一页）');
    assert.match(sfc, /:highlighted="highlighted"/, '播放高亮没有传给渲染层');
  });

  it('派生链路：useScore -> editorNotesToScore -> layoutScore -> mergeGrandStaffSystems', () => {
    const sfc = read(CANVAS_URL);
    assert.match(sfc, /editorNotesToScore/, '缺少桥接调用');
    assert.match(sfc, /layoutScore\(derivedScore\.value, DEFAULT_LAYOUT\)/, '排版没有用 DEFAULT_LAYOUT');
    assert.match(sfc, /mergeGrandStaffSystems/, '没有把上下声部合并成大谱表');
    // 派生乐谱必须是 computed（第二真值会让编辑器的 undo/保存抓瞎）
    assert.match(sfc, /const derivedScore = computed\(/, 'derivedScore 必须是 computed');
    assert.ok(!/notes\.value\.push|notes\.value =/.test(sfc), '画布直接改了编辑器的真值数组');
  });

  it('不再出现旧的单行五线谱画法', () => {
    const sfc = stripComments(read(CANVAS_URL));
    for (const legacy of ['SvgStaffPaper', 'SvgStaff', 'staffNum', 'heightPercent', 'midiToStaffY']) {
      assert.ok(!sfc.includes(legacy), `编辑器画布仍残留旧单谱表画法：${legacy}`);
    }
  });

  it('交互层与视觉层同 viewBox / 同 preserveAspectRatio', () => {
    const sfc = read(CANVAS_URL);
    const overlay = sfc.slice(sfc.indexOf('editorGrandStaff__overlay'));
    assert.match(sfc, /:viewBox="viewBox"/, '覆盖层没有绑定同一个 viewBox');
    assert.match(sfc, /preserveAspectRatio="xMidYMin meet"/, '覆盖层没有用乐谱页同款 preserveAspectRatio');
    // viewBox 高必须是 ScorePage 的同一公式：systems * systemHeight + lineGap*3 + topOffset
    assert.match(
      sfc,
      /viewBoxHeight = computed\(\s*\(\)\s*=>[\s\S]*?systemHeight[\s\S]*?lineGap \* 3[\s\S]*?topOffset/,
      'viewBox 高度没有沿用 ScorePage 的公式'
    );
    // 页顶留白必须与乐谱页一致（lineGap * 11），否则首行谱表基线不同
    assert.match(sfc, /const topOffset = lineGap \* 11;/, '页顶留白与 ScorePage 不一致');
    assert.ok(overlay.length > 0, '找不到交互层节点');
  });

  it('命中块的纵向公式与 ScorePage 的 staffY 一致（否则命中块会画到别的线上）', () => {
    const canvas = read(CANVAS_URL);
    const scorePage = readFileSync(new URL('../app/components/svg/ScorePage.vue', import.meta.url), 'utf8');
    // ScorePage: top + (8 - step) * (lineGap / 2)
    assert.match(scorePage, /\(8 - step\) \* \(lineGap\.value \/ 2\)/, 'ScorePage 的 staffY 公式变了');
    assert.match(canvas, /\(8 - step\) \* \(lineGap \/ 2\)/, '编辑器命中块没有沿用同一个纵向公式');
    // 谱表线取的是该音符所在谱表（staff 0 上 / 1 下）
    assert.match(canvas, /staffLines\[placement\.staff === 0 \? 'upper' : 'lower'\]/, '命中块用错了谱表线');
    // 覆盖层坐标必须加上与 ScorePage 相同的页顶留白
    assert.match(canvas, /stepY\(lines, pitch\.step\) \+ topOffset/, '命中块少了 topOffset 位移');
  });

  it('交互层透明：容器不吃事件，只有命中块接收指针', () => {
    const sfc = read(CANVAS_URL);
    assert.match(sfc, /\.editorGrandStaff__overlay\s*\{[^}]*pointer-events:\s*none/s, '覆盖层没有 pointer-events:none');
    assert.match(
      sfc,
      /\.editorGrandStaff__hit rect\s*\{[^}]*pointer-events:\s*all/s,
      '命中块没有重新打开 pointer-events'
    );
    assert.match(sfc, /fill="transparent"/, '命中块不是透明的');
    assert.match(sfc, /:data-note-id="hit\.id"/, '命中块缺少 data-note-id（无法回归定位）');
  });

  it('所有编辑器交互都接回 useScore', () => {
    const sfc = read(CANVAS_URL);
    assert.match(sfc, /select\(hit\.id\)/, '点击没有回写 select');
    assert.match(sfc, /setNoteMidi\(state\.id, clamped\)/, '竖拖没有回写 setNoteMidi');
    assert.match(sfc, /moveNote\(state\.id, index \+ /, '横拖没有回写 moveNote');
    assert.match(sfc, /currentNoteId/, '播放高亮没有接 useTonePreview');
  });

  it('反复记号 / 房子 / Segno / Coda / 文字记号仍然画出来', () => {
    const sfc = read(CANVAS_URL);
    assert.match(sfc, /repeatBars/, '反复小节线丢失');
    assert.match(sfc, /computeVoltaSpans/, '房子括号丢失');
    assert.match(sfc, /segnoGlyph/, 'Segno 丢失');
    assert.match(sfc, /codaGlyph/, 'Coda 丢失');
    assert.match(sfc, /textLabels/, 'Fine / D.C. / D.S. 文字记号丢失');
    assert.match(sfc, /t\('score\.voltaNumber'/, '房子房号没有走四语字典');
  });
});

describe('编辑器画布：竖拖按谱号反算', () => {
  it('拖动映射调用共享 midiOfStep(startStep + deltaSteps, clef)', () => {
    const sfc = read(CANVAS_URL);
    assert.match(
      sfc,
      /midiOfStep\(state\.startStep \+ deltaSteps, state\.clef\)/,
      '竖拖没有按「起点步进 + 有效谱号」走共享映射反算音高'
    );
    // 一个线间距（lineGap/2）= 一个全音阶步进
    assert.match(sfc, /deltaSteps = Math\.round\([\s\S]*?lineGap \/ 2\)/, '步进换算没有用 lineGap/2');
    // 谱号必须来自该音符所在谱表（placement.clef），不是写死 treble
    assert.match(sfc, /clef: placement\.clef/, '音符几何没有记录所在谱号');
  });

  it('桥接层提供的是按谱号的逆映射，而不是半音加法', () => {
    const bridge = read(BRIDGE_URL);
    // 谱号类型放宽到 ClefLike：8va/8vb 是 { kind, octaveShift }，不是裸字符串
    assert.match(bridge, /export function staffStepToMidi\(step: number, clef: ClefLike/, '缺少 staffStepToMidi');
    // 反算必须走共享映射的解析式（以前是「扫 midi 0..127 找 staffStep === 0」再反查，
    // 那段扫描是第二份换算实现，会和渲染层漂移；现在只剩 midiOfStep 一份）
    assert.match(bridge, /midiOfStep\(step, clef, fifths\)/, '反算没有委托共享 midiOfStep');
    assert.match(bridge, /from '\.\/render\/clefMapping\.ts'/, '桥接层没有引用共享谱号映射');
    assert.match(bridge, /bottomLineDiatonicOf\(clef\)/, '底线序号没有走共享 BOTTOM_LINE_DIATONIC');
  });
});

describe('编辑器页接线', () => {
  it('index.vue 用 SvgEditorGrandStaff 替换旧画布', () => {
    const page = read(INDEX_URL);
    // 画布现在由 `v-if="!isTabView"` 控制（吉他视图挂另一套），所以允许带属性；
    // 断言仍然是「钢琴大谱表画布被挂上去了」。
    assert.match(page, /<SvgEditorGrandStaff\b/, '编辑器页没有挂新画布');
    assert.ok(!page.includes('SvgStaffPaper'), '编辑器页仍在用旧单谱表画布');
  });

  it('保留 root 的 flex 占位（顶部导航不再遮挡，见 pageViewport）', () => {
    const page = read(INDEX_URL);
    assert.match(page, /flex: 1 1 auto;/, 'root 丢了 flex:1');
    assert.match(page, /min-height: 0;/, 'root 丢了 min-height:0');
    assert.match(page, /display: flex;/, 'root 没有列方向 flex 链，画布高度传不下去');
    assert.match(page, /flex-direction: column;/, 'root 不是列方向');
  });

  it('三个编辑抽屉 slot 仍在（#repeat / #file / #keyboard）', () => {
    const page = read(INDEX_URL);
    for (const slot of ['repeat', 'file', 'keyboard']) {
      assert.match(page, new RegExp(`#${slot}`), `index.vue 缺少 #${slot} slot`);
    }
    assert.match(page, /<DomScoreFileBar\b/, 'index.vue 缺少谱文件面板');
    assert.match(page, /<DomPlayerBar\s*\/>/, 'index.vue 缺少播放条');
  });

  it('画布的纸面容器与 /score 对齐（同一套设计令牌 + 可滚动）', () => {
    const canvas = read(CANVAS_URL);
    const scorePage = readFileSync(new URL('../app/pages/score.vue', import.meta.url), 'utf8');
    // 两页共用同一张「纸」：改纸边距 / 圆角时必须两边一起改，否则编辑器与乐谱页会错位。
    for (const rule of ['margin: 1rem 1.25rem 1.5rem;', 'padding: 1.75rem 2rem;', 'border-radius: var(--radius-lg);']) {
      assert.ok(canvas.includes(rule), `编辑器纸面缺少 ${rule}`);
      assert.ok(scorePage.includes(rule), `/score 纸面缺少 ${rule}`);
    }
    assert.match(canvas, /background: var\(--bg\);/, '编辑器画布没有和 /score 一样的底色');
    assert.match(scorePage, /background: var\(--bg\);/, '/score 的底色被改了');
    assert.match(canvas, /overflow: auto;/, '画布不能滚动（多系统会被裁掉）');
  });
});
