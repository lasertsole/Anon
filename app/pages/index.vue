<template>
  <div class="root">
    <!--
      视图切换：钢琴大谱表 / 吉他六线谱。
      样式与 /score 的切换一致（同一套 .toolbar__switch 视觉），但两套画布互不共享内部实现：
      切到吉他视图只是换一个渲染组件，钢琴的 notes / 反复记号 / 播放状态原样保留，切回来即恢复。
    -->
    <header class="editorBar">
      <div
        class="editorBar__switch"
        role="group">
        <button
          class="editorBar__btn"
          :class="{ 'is-active': !isTabView }"
          data-test="editor-view-piano"
          @click="showPiano">
          {{ t('tab.pianoView') }}
        </button>
        <button
          class="editorBar__btn"
          :class="{ 'is-active': isTabView }"
          data-test="editor-view-tab"
          @click="showTab">
          {{ t('tab.guitarView') }}
        </button>
      </div>
      <span
        class="editorBar__hint"
        data-test="editor-view-kind">
        {{ isTabView ? tabHint : pianoHint }}
      </span>

      <!--
        谱号入口（可选）：只影响钢琴大谱表的派生渲染，默认 treble / bass 与改动前一致。
        值用 clefMapping 的稳定字符串键（'treble' / 'bass+8' / 'bass-8' …），
        由 toClefSpec() 统一解析，这里不手写谱号映射。
      -->
      <div
        v-if="!isTabView"
        class="editorBar__clefs"
        role="group">
        <label class="editorBar__clef">
          <span class="editorBar__clefLabel">Upper</span>
          <select
            v-model="clefUp"
            class="editorBar__select"
            data-test="editor-clef-up">
            <option
              v-for="option in CLEF_OPTIONS"
              :key="`up-${option.value}`"
              :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
        <label class="editorBar__clef">
          <span class="editorBar__clefLabel">Lower</span>
          <select
            v-model="clefDown"
            class="editorBar__select"
            data-test="editor-clef-down">
            <option
              v-for="option in CLEF_OPTIONS"
              :key="`down-${option.value}`"
              :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
      </div>
    </header>

    <SvgEditorGrandStaff
      v-if="!isTabView"
      :clef-map="clefMap" />
    <DomEditorTabScore
      v-else-if="tabScore"
      :score="tabScore"
      @add="onTabAdd"
      @remove="onTabRemove" />

    <DomDrawer>
      <template #repeat><DomRepeatBar /></template>
      <template #file>
        <DomScoreFileBar
          :view-mode="viewMode"
          :tab-score="tabScore"
          @tab-file="onTabFile"
          @editor-file="onEditorFile" />
      </template>
      <template #keyboard><DomKeyboardPiano /></template>
    </DomDrawer>
    <DomPlayerBar />
  </div>
</template>

<script lang="ts" setup>
/**
 * 编辑器页：钢琴大谱表（默认）+ 吉他六线谱（新增）。
 *
 * 吉他视图的真值就是这个页面的 `tabScore`，与 /score 页的吉他视图**各自独立**
 * （那边是只读示例，这边是可编辑的工作副本，互不串味）。数据模型、渲染组件、
 * 录入口全部复用 `tabModel.ts` / `TabPage.vue` / `TabEditor.vue`，没有第二套实现。
 *
 * 干净起步：钢琴 / 吉他两个视图都从空谱开始，等用户自己录入。示范曲不再默认装载——
 * 《命运之花》放在谱文件库（`/scores`）里，点开时以 `?tab=<path>` 回到本页加载。
 */
import {
  DomDrawer,
  DomPlayerBar,
  DomKeyboardPiano,
  DomRepeatBar,
  DomScoreFileBar,
  DomEditorTabScore
} from '#components';
import {
  addTabFret,
  createEmptyTabScore,
  removeTabNote,
  type TabScore,
  type TabString
} from '@/composables/tab/tabModel';
import { isScoreFilePath, parseScoreFile } from '@/composables/scoreFile';
import { parseClefName, type ClefLike } from '@/composables/render/clefMapping';
import { tabToPreviewEvents } from '@/composables/tab/tabPlayback';
import { setTabPreviewEvents } from '@/composables/tab/tabPreviewBridge';

definePageMeta({ keepalive: true });

const { t } = useI18n();

/**
 * 谱号下拉的选项。
 *
 * `value` 用「谱号名 + 八度后缀」的写法（`'treble'` / `'bass+8'` / `'bass-8'` …），
 * 由 `parseClefName()` 解析成 ClefSpec。**不能**用 `toClefSpec()`：它只认四种基谱号名，
 * `'treble+8'` 会被当成未知值静默回退成常规高音谱号（八度选项看起来毫无效果）。
 * 显示文本用纯 ASCII 缩写（不依赖 i18n 词条，避免新增 key 时漏翻译）。
 */
const CLEF_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'treble', label: 'Treble' },
  { value: 'bass', label: 'Bass' },
  { value: 'alto', label: 'Alto' },
  { value: 'tenor', label: 'Tenor' },
  { value: 'treble+8', label: 'Treble 8va' },
  { value: 'treble-8', label: 'Treble 8vb' },
  { value: 'bass+8', label: 'Bass 8va' },
  { value: 'bass-8', label: 'Bass 8vb' }
];

/**
 * 当前选择的谱号（可选入口）。
 *
 * 默认值刻意与桥接层的钢琴惯例一致（上 treble / 下 bass）：不碰这两个下拉时，
 * `clefMap` 解析出来的谱号与改动前完全相同，渲染结果逐像素不变。
 */
const clefUp = ref<string>('treble');
const clefDown = ref<string>('bass');

/** 下拉值 -> ClefSpec（`'bass+8'` 这类写法只有 parseClefName 认得）。 */
function clefOptionSpec(value: string, fallback: ClefLike): ClefLike {
  return parseClefName(value) ?? fallback;
}

/** 传给画布的谱号映射（解析失败时退回默认谱号）。 */
const clefMap = computed<{ up: ClefLike; down: ClefLike }>(() => ({
  up: clefOptionSpec(clefUp.value, 'treble'),
  down: clefOptionSpec(clefDown.value, 'bass')
}));

/** 当前视图。默认钢琴：不改动既有编辑流程。 */
const viewMode = ref<'piano' | 'tab'>('piano');
const isTabView = computed(() => viewMode.value === 'tab');

/** 吉他谱工作副本（懒初始化：切到吉他视图才建一份空谱）。 */
const tabScore = ref<TabScore | null>(null);

const pianoHint = computed(() => t('scorePage.fileKindEditor'));
const tabHint = computed(() => (tabScore.value ? tabScore.value.title : t('tab.guitarView')));

/**
 * 装一份空六线谱（8 小节 4/4），等用户自己录入。
 *
 * edition 是编辑工作台，不预填示范曲；示范谱只从谱文件库（`/scores`）进入。
 */
function ensureTabScore(): TabScore {
  if (!tabScore.value) tabScore.value = createEmptyTabScore();
  return tabScore.value;
}

/** 切回钢琴视图（吉他谱状态原样保留）。 */
function showPiano(): void {
  viewMode.value = 'piano';
}

/** 切到吉他视图（首次进入建空谱）。 */
function showTab(): void {
  ensureTabScore();
  viewMode.value = 'tab';
}

/**
 * 把当前视图的播放数据同步给播放条。
 *
 * 吉他视图喂 `tabToPreviewEvents(tabScore)`，钢琴视图喂 null（播放条回落到
 * `useScore().notes`）。空谱喂 `[]` 而不是 null：吉他视图没音符就不发声，
 * 绝不能回落到钢琴谱。
 */
watchEffect(() => {
  if (!isTabView.value) {
    setTabPreviewEvents(null);
    return;
  }
  setTabPreviewEvents(tabScore.value ? tabToPreviewEvents(tabScore.value) : []);
});

/**
 * 谱文件库点开吉他谱后以 `?tab=<path>` 回到本页：载入该谱并切到吉他视图。
 *
 * 失败保持空谱（库页已经负责提示），页面绝不为一份坏文件白屏。
 */
async function loadTabFromQuery(path: unknown): Promise<void> {
  if (typeof path !== 'string' || !isScoreFilePath(path)) return;
  try {
    const response = await fetch(path);
    if (!response.ok) return;
    const parsed = parseScoreFile(await response.text());
    if (!parsed.ok || parsed.file.kind !== 'tab') return;
    tabScore.value = parsed.file.tab;
    viewMode.value = 'tab';
  } catch {
    // 网络 / 解析异常：保持当前谱面
  }
}

const route = useRoute();
watch(() => route.query.tab, loadTabFromQuery, { immediate: true });

/** 录入一个品位数字（同拍位合并成和弦，语义来自 tabModel.addTabFret）。 */
function onTabAdd(payload: {
  measureIndex: number;
  string: TabString;
  fret: number;
  offset: number;
  duration: { num: number; den: number };
}): void {
  if (!tabScore.value) return;
  tabScore.value = addTabFret(tabScore.value, payload);
}

/** 删除当前小节里的一个事件。 */
function onTabRemove(payload: { measureIndex: number; noteId: string }): void {
  if (!tabScore.value) return;
  tabScore.value = removeTabNote(tabScore.value, payload.measureIndex, payload.noteId);
}

/** 谱文件面板打开了一份 `kind: 'tab'` 文件：装进吉他视图并切过去。 */
function onTabFile(tab: TabScore): void {
  tabScore.value = tab;
  viewMode.value = 'tab';
}

/** 谱文件面板恢复了一份 editor 谱：切回钢琴视图（内容由 useScore.restore 填好）。 */
function onEditorFile(): void {
  viewMode.value = 'piano';
}
</script>

<style lang="scss" scoped>
.root {
  // 导航已改成 .layout 顶条（正常流），这里占剩余空间，避免 100vh + 顶条超出视口。
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  // 画布是双谱表大谱表（可纵向滚动），需要一条明确的列方向 flex 链把高度传下去。
  display: flex;
  flex-direction: column;
}

.editorBar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0.75rem;
  background: #fff;
  border-bottom: 1px solid #e9ecef;
  font-size: 0.78rem;

  &__switch {
    display: inline-flex;
    border: 1px solid #ced4da;
    border-radius: 0.4rem;
    overflow: hidden;
  }

  &__btn {
    padding: 0.2rem 0.6rem;
    border: none;
    background: #fff;
    color: #495057;
    cursor: pointer;
    font-size: 0.78rem;

    & + & {
      border-left: 1px solid #ced4da;
    }

    &.is-active {
      background: #1971c2;
      color: #fff;
    }
  }

  &__clefs {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }

  &__clef {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    color: #495057;
  }

  &__clefLabel {
    color: #868e96;
  }

  &__select {
    border: 1px solid #ced4da;
    border-radius: 0.3rem;
    background: #fff;
    color: #212529;
    font-size: 0.75rem;
    padding: 0.1rem 0.25rem;
  }

  &__hint {
    color: #868e96;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  // 谱号入口：两个「标签 + 下拉」，与左侧视图切换同一行、同一字号。
  &__clefs {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
  }

  &__clef {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
  }

  &__clefLabel {
    color: #868e96;
  }

  &__select {
    padding: 0.1rem 0.3rem;
    border: 1px solid #ced4da;
    border-radius: 0.3rem;
    background: #fff;
    color: #495057;
    font-size: 0.78rem;
    cursor: pointer;
  }
}
</style>
