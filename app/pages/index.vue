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
    </header>

    <SvgEditorGrandStaff v-if="!isTabView" />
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
 * 默认内容：懒加载 `assets/data/hope-flower-guitar.json`（《希望之花》简化演示片段）。
 * 它走的是同一个 `parseScoreFile()` 入口，所以「示例谱能打开」本身就是一次
 * 真实的手写文件校验——示例文件坏了会在控制台立刻显形，而不是白屏。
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
import { parseScoreFile } from '@/composables/scoreFile';
import hopeFlowerFile from '@/assets/data/hope-flower-guitar.json';

definePageMeta({ keepalive: true });

const { t } = useI18n();

/** 当前视图。默认钢琴：不改动既有编辑流程。 */
const viewMode = ref<'piano' | 'tab'>('piano');
const isTabView = computed(() => viewMode.value === 'tab');

/** 吉他谱工作副本（懒初始化，切到吉他视图才装示例数据）。 */
const tabScore = ref<TabScore | null>(null);

const pianoHint = computed(() => t('scorePage.fileKindEditor'));
const tabHint = computed(() => (tabScore.value ? tabScore.value.title : t('tab.guitarView')));

/**
 * 装载内置吉他演示谱。
 *
 * 解析失败不抛错：退回一份 8 小节空谱，并在控制台留下具体的错误码 / 路径，
 * 保证页面永远可用（空谱也比白屏好）。
 */
function ensureTabScore(): TabScore {
  if (tabScore.value) return tabScore.value;
  const parsed = parseScoreFile(JSON.stringify(hopeFlowerFile));
  if (parsed.ok && parsed.file.kind === 'tab') {
    tabScore.value = parsed.file.tab;
  } else {
    if (!parsed.ok) console.error(`[editor] hope-flower-guitar.json: ${parsed.error} ${parsed.detail ?? ''}`);
    tabScore.value = createEmptyTabScore();
  }
  return tabScore.value;
}

/** 切回钢琴视图（吉他谱状态原样保留）。 */
function showPiano(): void {
  viewMode.value = 'piano';
}

/** 切到吉他视图（首次进入时装演示谱）。 */
function showTab(): void {
  ensureTabScore();
  viewMode.value = 'tab';
}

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

  &__hint {
    color: #868e96;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
