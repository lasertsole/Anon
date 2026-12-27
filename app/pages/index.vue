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
          :class="{ 'is-active': instrument === 'piano' }"
          data-test="editor-view-piano"
          @click="showPiano">
          {{ t('tab.pianoView') }}
        </button>
        <button
          class="editorBar__btn"
          :class="{ 'is-active': instrument === 'guitar' }"
          data-test="editor-view-tab"
          @click="showTab">
          {{ t('tab.guitarView') }}
        </button>
        <button
          class="editorBar__btn"
          :class="{ 'is-active': instrument === 'bass' }"
          data-test="editor-view-bass"
          @click="showBass">
          {{ t('tab.bassView') }}
        </button>
        <button
          class="editorBar__btn"
          :class="{ 'is-active': instrument === 'drum' }"
          data-test="editor-view-drum"
          @click="showDrum">
          {{ t('tab.drumView') }}
        </button>
      </div>
      <span
        class="editorBar__hint"
        data-test="editor-view-kind">
        {{ viewHint }}
      </span>

      <!--
        谱号入口（可选）：只影响钢琴大谱表的派生渲染，默认 treble / bass 与改动前一致。
        值用 clefMapping 的稳定字符串键（'treble' / 'bass+8' / 'bass-8' …），
        由 toClefSpec() 统一解析，这里不手写谱号映射。
        谱号是低频设置，平时收成一颗胶囊，点开才展开两个下拉（原生 details，无额外 JS）。
      -->
      <details
        v-if="!isTabView"
        class="editorBar__clefs">
        <summary class="editorBar__clefSummary">
          <span class="editorBar__clefIcon">𝄞</span>
          <span class="editorBar__clefValue">{{ clefSummary }}</span>
          <span class="editorBar__chevron">⌄</span>
        </summary>
        <div class="editorBar__clefPanel">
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
      </details>
    </header>

    <!-- 记谱工具条：只服务大谱表视图（吉他 / 鼓有自己的编辑器）。 -->
    <DomNotationBar v-if="!isTabView" />

    <SvgEditorGrandStaff
      v-if="!isTabView"
      :clef-map="clefMap" />
    <DomEditorTabScore
      v-else-if="isGuitarView && tabScore"
      :score="tabScore"
      @add="onTabAdd"
      @remove="onTabRemove" />
    <DomEditorDrumScore
      v-else-if="isDrumView && drumScore"
      :score="drumScore"
      @toggle="onDrumToggle" />

    <DomDrawer>
      <template #repeat><DomRepeatBar /></template>
      <template #file>
        <DomScoreFileBar
          :view-mode="viewMode"
          :instrument="instrument"
          :tab-score="tabScore"
          :drum-score="drumScore"
          @tab-file="onTabFile"
          @drum-file="onDrumFile"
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
  DomEditorTabScore,
  DomEditorDrumScore,
  DomNotationBar
} from '#components';
import {
  addTabFret,
  createEmptyTabScore,
  removeTabNote,
  type TabScore,
  type TabString
} from '@/composables/tab/tabModel';
import { createEmptyDrumScore, toggleDrumHit, type DrumHitInput, type DrumScore } from '@/composables/drum/drumModel';
import { buildDrumPreviewEvents } from '@/composables/drum/drumPlayback';
import { isScoreFilePath, parseScoreFile } from '@/composables/scoreFile';
import { parseClefName, type ClefLike } from '@/composables/render/clefMapping';
import { tabToPreviewEvents } from '@/composables/tab/tabPlayback';
import { setTabPreviewEvents } from '@/composables/tab/tabPreviewBridge';
import { buildPreviewTimeline } from '@/composables/audio/previewTimeline';
import { useScore } from '@/composables/useScore';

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

/** 谱号胶囊上显示的当前值（收起状态也要能看出选了什么，`Treble · Bass`）。 */
const clefSummary = computed<string>(() => {
  const label = (value: string): string => CLEF_OPTIONS.find(option => option.value === value)?.label ?? value;
  return `${label(clefUp.value)} · ${label(clefDown.value)}`;
});

/**
 * 乐器档位：钢琴 / 吉他 / 贝斯 / 鼓。
 *
 * 贝斯**复用钢琴的 `ScoreNote[]` + 编辑状态**（同一个 notes / marks / bpm），
 * 只换谱号（bass）+ 播放音色；鼓有独立模型 `DrumScore`，与钢琴数据互不影响。
 */
type EditorInstrument = 'piano' | 'guitar' | 'bass' | 'drum';

/** 当前乐器。默认钢琴：不改动既有编辑流程。 */
const instrument = ref<EditorInstrument>('piano');

/**
 * 兼容旧的两档视图标记：`tab` = 非大谱表（吉他 / 鼓）。
 *
 * 谱文件面板（`ScoreFileBar`）与既有测试都以它为准，所以保留这个派生状态而不是
 * 把面板的契约一起改掉。
 */
const viewMode = ref<'piano' | 'tab'>('piano');
const isTabView = computed(() => viewMode.value === 'tab');
const isGuitarView = computed(() => instrument.value === 'guitar');
const isDrumView = computed(() => instrument.value === 'drum');

/** 钢琴编辑状态（贝斯视图共用同一份数据）。 */
const { notes, marks, bpm, restore } = useScore();

/** 吉他谱工作副本（懒初始化：切到吉他视图才建一份空谱）。 */
const tabScore = ref<TabScore | null>(null);

/** 鼓谱工作副本（懒初始化：切到鼓视图才建一份空谱）。 */
const drumScore = ref<DrumScore | null>(null);

const pianoHint = computed(() => t('scorePage.fileKindEditor'));
const tabHint = computed(() => (tabScore.value ? tabScore.value.title : t('tab.guitarView')));
const bassHint = computed(() => t('tab.bassView'));
const drumHint = computed(() => (drumScore.value ? drumScore.value.title : t('tab.drumView')));

/** 顶部提示：显示当前乐器 / 谱名。 */
const viewHint = computed(() => {
  if (isDrumView.value) return drumHint.value;
  if (isGuitarView.value) return tabHint.value;
  if (instrument.value === 'bass') return bassHint.value;
  return pianoHint.value;
});

/**
 * 装一份空六线谱（8 小节 4/4），等用户自己录入。
 *
 * edition 是编辑工作台，不预填示范曲；示范谱只从谱文件库（`/scores`）进入。
 */
function ensureTabScore(): TabScore {
  if (!tabScore.value) tabScore.value = createEmptyTabScore();
  return tabScore.value;
}

/**
 * 装一份空鼓谱（8 小节 4/4），等用户自己录入。
 *
 * 与吉他视图同一约定：edition 不预填示范曲，示范谱只从谱文件库（`/scores`）进入。
 */
function ensureDrumScore(): DrumScore {
  if (!drumScore.value) drumScore.value = createEmptyDrumScore();
  return drumScore.value;
}

/**
 * 切到一个乐器档位（各视图的工作副本都原样保留）。
 *
 * 同时维护两件事：
 *  - `viewMode`：旧的二档标记（非大谱表 = 吉他 / 鼓），谱文件面板与既有测试依赖它；
 *  - `clefUp` / `clefDown`：贝斯用低音谱号（8vb，记谱比实音高八度，电贝斯惯例），
 *    切回钢琴恢复默认的大谱表谱号。
 */
function setInstrument(value: EditorInstrument): void {
  instrument.value = value;
  viewMode.value = value === 'guitar' || value === 'drum' ? 'tab' : 'piano';
  if (value === 'bass') {
    clefUp.value = 'bass-8';
    clefDown.value = 'bass-8';
  } else if (value === 'piano') {
    clefUp.value = 'treble';
    clefDown.value = 'bass';
  }
  if (value === 'guitar') ensureTabScore();
  if (value === 'drum') ensureDrumScore();
}

/** 切回钢琴视图（其它乐器状态原样保留）。 */
function showPiano(): void {
  setInstrument('piano');
}

/** 切到吉他视图（首次进入建空谱）。 */
function showTab(): void {
  setInstrument('guitar');
}

/** 切到贝斯视图（复用钢琴的 notes / marks / bpm，只换谱号与音色）。 */
function showBass(): void {
  setInstrument('bass');
}

/** 切到鼓视图（首次进入建空鼓谱）。 */
function showDrum(): void {
  setInstrument('drum');
}

/**
 * 把当前视图的播放数据同步给播放条。
 *
 * 钢琴视图喂 null（播放条回落到 `useScore().notes`）；吉他 / 贝斯 / 鼓各自喂
 * 本视图的事件与音色。空谱喂 `[]` 而不是 null：非钢琴视图没音符就不发声，
 * 绝不能偷偷回落到钢琴谱。
 */
watchEffect(() => {
  if (instrument.value === 'drum') {
    setTabPreviewEvents(drumScore.value ? buildDrumPreviewEvents(drumScore.value) : [], 'drum');
    return;
  }
  if (instrument.value === 'bass') {
    const timeline = buildPreviewTimeline(notes.value, bpm.value, marks.value);
    setTabPreviewEvents(timeline.events, 'bass');
    return;
  }
  if (instrument.value === 'guitar') {
    setTabPreviewEvents(tabScore.value ? tabToPreviewEvents(tabScore.value) : [], 'guitar');
    return;
  }
  setTabPreviewEvents(null);
});

/**
 * 谱文件库点开内置谱后带 query 回到本页：按 kind 载入并切到对应乐器视图。
 *
 * 支持 `?tab=` / `?drum=` / `?bass=`；失败保持空谱（库页已经负责提示），
 * 页面绝不为一份坏文件白屏。
 */
async function loadScoreFromQuery(kind: 'tab' | 'drum' | 'bass', path: unknown): Promise<void> {
  if (typeof path !== 'string' || !isScoreFilePath(path)) return;
  try {
    const response = await fetch(path);
    if (!response.ok) return;
    const parsed = parseScoreFile(await response.text());
    if (!parsed.ok) return;
    if (kind === 'tab' && parsed.file.kind === 'tab') {
      tabScore.value = parsed.file.tab;
      setInstrument('guitar');
      return;
    }
    if (kind === 'drum' && parsed.file.kind === 'drum') {
      drumScore.value = parsed.file.drum;
      setInstrument('drum');
      return;
    }
    if (kind === 'bass' && parsed.file.kind === 'editor' && parsed.file.editor.instrument === 'bass') {
      restore(parsed.file.editor);
      setInstrument('bass');
    }
  } catch {
    // 网络 / 解析异常：保持当前谱面
  }
}

const route = useRoute();
watch(
  () => route.query.tab,
  path => loadScoreFromQuery('tab', path),
  { immediate: true }
);
watch(
  () => route.query.drum,
  path => loadScoreFromQuery('drum', path),
  { immediate: true }
);
watch(
  () => route.query.bass,
  path => loadScoreFromQuery('bass', path),
  { immediate: true }
);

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
  setInstrument('guitar');
}

/** 谱文件面板恢复了一份 editor 谱：按文件里的 instrument 切回 piano / bass 视图。 */
function onEditorFile(fileInstrument: 'piano' | 'bass' = 'piano'): void {
  setInstrument(fileInstrument);
}

/** 谱文件面板打开了一份 `kind: 'drum'` 文件：装进鼓视图并切过去。 */
function onDrumFile(drum: DrumScore): void {
  drumScore.value = drum;
  setInstrument('drum');
}

/** 点打击谱格子：通过 drumModel 生成新谱对象（不原地改 props）。 */
function onDrumToggle(payload: DrumHitInput): void {
  if (!drumScore.value) return;
  drumScore.value = toggleDrumHit(drumScore.value, payload);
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
  background: var(--bg);
}

.editorBar {
  flex: 0 0 auto;
  display: flex;
  // 允许换行：窄屏时谱号胶囊整体掉到第二行，而不是被挤出屏幕
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 0.85rem;
  padding: 0.55rem 1.1rem;
  background: var(--surface);
  border-bottom: 1px solid var(--line);
  font-size: 0.8rem;

  // 视图切换：深色胶囊底座 + 白色滑块，一眼看出「当前在哪个乐器」
  &__switch {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    min-width: 0;
    padding: 3px;
    background: var(--surface-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
  }

  &__btn {
    padding: 0.28rem 0.85rem;
    border: none;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--ink-2);
    cursor: pointer;
    font-size: 0.8rem;
    font-weight: 500;
    white-space: nowrap;
    transition:
      background 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover {
      color: var(--ink);
      background: rgba(255, 255, 255, 0.72);
    }

    &.is-active {
      color: var(--accent);
      background: var(--surface);
      font-weight: 600;
      box-shadow:
        var(--shadow-1),
        inset 0 0 0 1px var(--line);
    }
  }

  &__hint {
    color: var(--ink-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  // 窄窗口先让提示语让位：顶栏只留乐器切换和谱号胶囊
  @media (max-width: 820px) {
    gap: 0.5rem;

    &__hint {
      display: none;
    }
  }

  // 320~400 这类极窄屏：乐器胶囊收一收内边距，四个档位仍保持一行
  @media (max-width: 400px) {
    &__btn {
      padding: 0.26rem 0.6rem;
      font-size: 0.74rem;
    }
  }

  // 谱号入口：低频设置收成一颗胶囊，点开才弹出两个下拉，居右对齐。
  &__clefs {
    position: relative;
    margin-left: auto;

    &[open] .editorBar__clefSummary {
      color: var(--accent);
      border-color: var(--accent-border);
      background: var(--accent-soft);
    }

    &[open] .editorBar__chevron {
      transform: rotate(180deg);
    }
  }

  &__clefSummary {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    height: var(--control-h-sm);
    padding: 0 0.55rem 0 0.7rem;
    list-style: none;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--surface-2);
    color: var(--ink-2);
    cursor: pointer;
    transition:
      background 0.15s var(--ease),
      border-color 0.15s var(--ease),
      color 0.15s var(--ease);

    // 去掉 Safari / Chrome 默认的三角
    &::-webkit-details-marker {
      display: none;
    }

    &:hover {
      color: var(--ink);
      border-color: var(--line-strong);
      background: var(--surface-3);
    }
  }

  &__clefValue {
    color: var(--ink);
    font-size: 0.74rem;
    white-space: nowrap;
  }

  &__clefIcon {
    color: var(--ink-3);
    font-size: 0.9rem;
    line-height: 1;
  }

  &__chevron {
    font-size: 0.8rem;
    line-height: 1;
    transition: transform 0.18s var(--ease);
  }

  // 展开后的浮层：挂在顶栏下沿，不再把两个下拉摊在工具条里
  &__clefPanel {
    position: absolute;
    top: calc(100% + 0.4rem);
    right: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.65rem 0.75rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow-2);
  }

  &__clef {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }

  &__clefLabel {
    font-size: 0.65rem;
    font-weight: 600;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--ink-3);
  }

  &__select {
    height: var(--control-h-sm);
    padding: 0 0.4rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.8rem;
    cursor: pointer;
    transition:
      border-color 0.15s var(--ease),
      box-shadow 0.15s var(--ease);

    &:hover {
      border-color: var(--ink-3);
    }

    &:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-ring);
    }
  }
}
</style>
