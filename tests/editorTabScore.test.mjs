/**
 * 编辑器页「吉他谱视图」的模板契约 + 与钢琴视图的隔离（system 层）。
 *
 * 这个环境里没有可用的无头浏览器截图（见 tests/scorePageTemplate.test.mjs 的说明），
 * 所以无法用截图证明「切过去真的画出来了」。退而求其次：把 SFC 文本当契约，
 * 断言三件事——这三件事一旦破了，页面就会白屏或两个视图互相污染：
 *
 *  1. `index.vue` 同时挂了两套画布，且吉他视图**真正**接了 TabPage + TabEditor 与谱文件面板；
 *  2. `EditorTabScore.vue` 只用 TAB 这套资产（tabModel / tabLayout），
 *     不 import 任何钢琴资产（scoreLayout / ScorePage / editorScoreBridge / EditorGrandStaff）；
 *  3. `ScoreFileBar.vue` 认 `kind: 'tab'`，且保存 / 打开 / 标题回填三条路径都在。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const INDEX_URL = new URL('../app/pages/index.vue', import.meta.url);
const EDITOR_TAB_URL = new URL('../app/components/dom/EditorTabScore.vue', import.meta.url);
const FILE_BAR_URL = new URL('../app/components/dom/ScoreFileBar.vue', import.meta.url);
const SCORE_PAGE_URL = new URL('../app/pages/score.vue', import.meta.url);

const INDEX = readFileSync(INDEX_URL, 'utf8');
const EDITOR_TAB = readFileSync(EDITOR_TAB_URL, 'utf8');
const FILE_BAR = readFileSync(FILE_BAR_URL, 'utf8');
const SCORE_PAGE = readFileSync(SCORE_PAGE_URL, 'utf8');

/** 取出所有 import 说明符（含 `import type`）。 */
function importSpecifiers(source) {
  const out = [];
  const pattern = /import\s+(?:type\s+)?(?:[\s\S]*?)\s+from\s+'([^']+)'/g;
  let match;
  while ((match = pattern.exec(source)) !== null) out.push(match[1]);
  return out;
}

describe('编辑器页：钢琴 / 吉他 双视图', () => {
  it('两个切换按钮都在，且带稳定 data-test 钩子', () => {
    assert.match(INDEX, /data-test="editor-view-piano"/);
    assert.match(INDEX, /data-test="editor-view-tab"/);
    assert.match(INDEX, /\{\{\s*t\('tab\.pianoView'\)\s*\}\}/);
    assert.match(INDEX, /\{\{\s*t\('tab\.guitarView'\)\s*\}\}/);
  });

  it('默认仍是钢琴视图（不改变既有编辑流程）', () => {
    assert.match(INDEX, /const viewMode = ref<'piano' \| 'tab'>\('piano'\)/);
    assert.match(INDEX, /const isTabView = computed\(\(\) => viewMode\.value === 'tab'\)/);
  });

  it('钢琴大谱表仍在，且由 !isTabView 控制；吉他视图用 v-else-if 挂 EditorTabScore', () => {
    // 组件标签现在带 clefMap prop（多行写法），断言「v-if="!isTabView" + 组件名」即可
    assert.match(INDEX, /<SvgEditorGrandStaff\s+v-if="!isTabView"[\s\S]*?\/>/);
    assert.match(INDEX, /:clef-map="clefMap"/, '钢琴画布没有接谱号入口');
    assert.match(INDEX, /<DomEditorTabScore[\s\S]*?:score="tabScore"/);
    assert.match(INDEX, /@add="onTabAdd"/);
    assert.match(INDEX, /@remove="onTabRemove"/);
  });

  it('吉他视图的录入落到 tabModel（addTabFret / removeTabNote），不是另写一套', () => {
    assert.match(INDEX, /from '@\/composables\/tab\/tabModel'/);
    assert.match(INDEX, /addTabFret\(tabScore\.value, payload\)/);
    assert.match(INDEX, /removeTabNote\(tabScore\.value, payload\.measureIndex, payload\.noteId\)/);
    // 不允许在页面层自己重建一套 TAB 模型
    assert.doesNotMatch(INDEX, /frets:\s*\[\{/, '页面层不应手搓 frets 结构');
  });

  it('干净起步：编辑页不再默认装载演示谱，吉他视图首次进入是空谱', () => {
    assert.doesNotMatch(INDEX, /hope-flower-guitar/, '编辑页不应再引用演示谱文件');
    assert.doesNotMatch(INDEX, /import hopeFlowerFile/, '演示谱不应再被静态 import');
    assert.match(INDEX, /if \(!tabScore\.value\) tabScore\.value = createEmptyTabScore\(\)/);
  });

  it('演示谱从谱文件库进入：`?tab=` 载入后切到吉他视图', () => {
    assert.match(INDEX, /route\.query\.tab/);
    assert.match(INDEX, /isScoreFilePath\(path\)/);
    assert.match(INDEX, /kind === 'tab' && parsed\.file\.kind === 'tab'/);
    assert.match(INDEX, /tabScore\.value = parsed\.file\.tab[\s\S]*?setInstrument\('guitar'\)/);
  });

  it('谱文件面板拿到视图模式与吉他谱，并能把打开结果送回页面', () => {
    assert.match(INDEX, /<DomScoreFileBar[\s\S]*?:view-mode="viewMode"[\s\S]*?:tab-score="tabScore"/);
    assert.match(INDEX, /@tab-file="onTabFile"/);
    assert.match(INDEX, /@editor-file="onEditorFile"/);
    assert.match(INDEX, /function onTabFile\(tab: TabScore\)[\s\S]*?setInstrument\('guitar'\)/);
    assert.match(
      INDEX,
      /function onEditorFile\(fileInstrument: 'piano' \| 'bass' = 'piano'\): void \{\s*setInstrument\(fileInstrument\)/
    );
  });
});

describe('EditorTabScore.vue：只用 TAB 这套资产', () => {
  it('渲染复用 SvgTabPage，录入复用 DomTabEditor', () => {
    assert.match(EDITOR_TAB, /<SvgTabPage/);
    assert.match(EDITOR_TAB, /:score="score"/);
    assert.match(EDITOR_TAB, /:systems-per-page="systemCount"/);
    assert.match(EDITOR_TAB, /<DomTabEditor/);
    assert.match(EDITOR_TAB, /@add="payload => emit\('add', payload\)"/);
    assert.match(EDITOR_TAB, /@remove="payload => emit\('remove', payload\)"/);
  });

  it('import 里没有任何钢琴资产（scoreLayout / ScorePage / editorScoreBridge / EditorGrandStaff）', () => {
    const specifiers = importSpecifiers(EDITOR_TAB);
    assert.ok(specifiers.length > 0);
    for (const spec of specifiers) {
      assert.doesNotMatch(
        spec,
        /scoreLayout|ScorePage|editorScoreBridge|EditorGrandStaff/,
        `EditorTabScore 不应 import ${spec}`
      );
    }
    // 也不允许出现钢琴排版常量
    assert.doesNotMatch(EDITOR_TAB, /DEFAULT_LAYOUT\b/);
  });

  it('谱面尺寸完全由 TAB 排版参数决定（每行 4 小节）', () => {
    assert.match(EDITOR_TAB, /from '@\/composables\/render\/tabLayout'/);
    assert.match(EDITOR_TAB, /DEFAULT_TAB_LAYOUT\.measuresPerSystem/);
    assert.match(EDITOR_TAB, /mainTabStaff\(props\.score\)\.measures\.length/);
  });

  it('调弦从模型里读（EADGBE），不是写死的字符串', () => {
    assert.match(EDITOR_TAB, /mainTabStaff\(props\.score\)\s*\.tuning/);
    assert.match(EDITOR_TAB, /const names = \['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'\]/);
  });
});

describe('ScoreFileBar.vue：容纳 kind = tab', () => {
  it('吉他视图下类型标签显示「吉他谱」', () => {
    assert.match(FILE_BAR, /data-test="score-file-kind"/);
    assert.match(FILE_BAR, /const kindText = computed<string>\(\(\) => \{[\s\S]*?t\('tab\.guitarView'\)/);
  });

  it(`保存按视图分流：tab 视图写 kind: 'tab'，钢琴视图保持 kind: 'editor'`, () => {
    assert.match(FILE_BAR, /createTabScoreFile/);
    assert.match(FILE_BAR, /createEditorScoreFile\(snapshot\(\)/);
    assert.match(FILE_BAR, /isGuitar && !props\.tabScore/);
  });

  it(`打开按 kind 分流：tab -> emit('tabFile')，editor -> restore + emit('editorFile')，concert -> 明确报错`, () => {
    assert.match(FILE_BAR, /parsed\.file\.kind === 'tab'[\s\S]*?emit\('tabFile', parsed\.file\.tab\)/);
    assert.match(FILE_BAR, /parsed\.file\.kind === 'concert'[\s\S]*?scorePage\.concertNeedsScorePage/);
    assert.match(
      FILE_BAR,
      /const ok = restore\(parsed\.file\.editor\)[\s\S]*?emit\('editorFile', parsed\.file\.editor\.instrument \?\? 'piano'\)/
    );
  });

  it('谱名默认回填当前六线谱标题（保存出来的文件名才有意义）', () => {
    assert.match(FILE_BAR, /watch\(\s*\(\) => props\.drumScore\?\.title \?\? props\.tabScore\?\.title/);
    assert.match(FILE_BAR, /if \(!title\.value\.trim\(\) && next\) title\.value = next/);
  });
});

describe('隔离：/score 页的吉他视图没有被改动', () => {
  it('/score 仍然用自己的 score-view-* 切换按钮与 TabPage/TabEditor', () => {
    assert.match(SCORE_PAGE, /data-test="score-view-piano"/);
    assert.match(SCORE_PAGE, /data-test="score-view-tab"/);
    assert.match(SCORE_PAGE, /<SvgTabPage/);
    assert.match(SCORE_PAGE, /<DomTabEditor/);
    // 编辑器新增的钩子不应泄漏到 /score
    assert.doesNotMatch(SCORE_PAGE, /editor-view-tab/);
  });

  it('编辑器页不接管 /score 的吉他谱（两套 tabScore 各自独立）', () => {
    assert.doesNotMatch(INDEX, /score-view-tab/, '编辑器不应复用 /score 的选择器');
    assert.match(SCORE_PAGE, /createDemoTabScore\(\)/);
    assert.doesNotMatch(SCORE_PAGE, /hope-flower-guitar/, '/score 仍用内置示例，不指向编辑器演示谱');
  });
});
