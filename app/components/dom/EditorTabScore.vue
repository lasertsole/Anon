<template>
  <div
    class="editorTabScore"
    data-test="editor-tab-score">
    <!-- 谱面信息条：确认「正在编辑的是哪一份吉他谱」，并写清调弦与规模 -->
    <div class="editorTabScore__meta">
      <strong class="editorTabScore__title">{{ score.title }}</strong>
      <span
        v-if="score.subtitle"
        class="editorTabScore__subtitle">
        {{ score.subtitle }}
      </span>
      <span class="editorTabScore__stats">
        {{ t('scorePage.bars', { count: measureCount }) }} · {{ tuningLabel }}
      </span>
    </div>

    <!-- 渲染层直接复用乐谱页的六线谱组件（与钢琴大谱表零共享） -->
    <div
      class="editorTabScore__paper"
      @click="onPaperClick">
      <SvgTabPage
        :score="score"
        :from-system="0"
        :systems-per-page="systemCount"
        :show-measure-numbers="true"
        :highlighted="highlightedNoteIds" />
    </div>

    <!-- 录入口：选小节 / 弦 / 品位 / 拍位，事件抛给页面层落到 tabModel.addTabFret -->
    <DomTabEditor
      class="editorTabScore__editor"
      :score="score"
      :measure-index="0"
      @add="payload => emit('add', payload)"
      @remove="payload => emit('remove', payload)" />
  </div>
</template>

<script lang="ts" setup>
/**
 * 编辑器页的「吉他谱视图」画布。
 *
 * 这个组件是**纯展示 + 事件转发**：真值永远在页面层的 `tabScore`（`index.vue`），
 * 录入通过 `tabModel.addTabFret` / `removeTabNote` 生成新对象再回灌。
 *
 * 刻意复用三件已有资产，不新造数据模型：
 *  - `SvgTabPage`   —— 六线谱渲染（与 /score 的吉他视图同一份）；
 *  - `DomTabEditor` —— 最简录入口（选弦 / 品位 / 拍位）；
 *  - `tabModel.ts`  —— TabScore 模型与校验。
 *
 * 与钢琴视图的隔离是硬约束：本组件只 import `tabLayout` / `tabModel`，
 * 一行都不碰 `scoreLayout` / `ScorePage` / `editorScoreBridge`，所以钢琴双谱表
 * 的既有守门测试不受影响（见 tests/editorTabScore.test.mjs 的隔离断言）。
 */
import { computed, type PropType } from 'vue';
import { useI18n } from 'vue-i18n';
import { playNote, useTonePreview } from '@/composables/audio/useTonePreview';
import { DEFAULT_TAB_LAYOUT } from '@/composables/render/tabLayout';
import { fretToMidi, mainTabStaff, type TabScore, type TabString } from '@/composables/tab/tabModel';

const props = defineProps({
  /** 当前编辑的六线谱。 */
  score: { type: Object as PropType<TabScore>, required: true }
});

const emit = defineEmits<{
  add: [
    payload: {
      measureIndex: number;
      string: TabString;
      fret: number;
      offset: number;
      duration: { num: number; den: number };
    }
  ];
  remove: [payload: { measureIndex: number; noteId: string }];
}>();

const { t } = useI18n();

const measureCount = computed(() => mainTabStaff(props.score).measures.length);

/**
 * 编辑器不做分页：所有系统铺在一页里（吉他谱通常 8~32 小节，一屏可滚动看完）。
 * 这样「边看边录」不会出现「录在第 2 页、却盯着第 1 页」的错位。
 */
const systemCount = computed(() => Math.max(1, Math.ceil(measureCount.value / DEFAULT_TAB_LAYOUT.measuresPerSystem)));

/** 调弦显示成 EADGBE 这样的字母串（MIDI -> 音名，只取自然音 / 升号）。 */
const tuningLabel = computed(() => {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return mainTabStaff(props.score)
    .tuning.map(midi => names[((midi % 12) + 12) % 12])
    .join(' ');
});

const { isPlaying, currentNoteId, stop } = useTonePreview();

/**
 * 播放高亮：`currentNoteId` 由预览引擎推进，吉他视图里它装的是 tab 音符 id
 * （`tabToPreviewEvents` 的 `noteId` 与 `TabNote.id` 同源），所以直接交给
 * `SvgTabPage` 的 `highlighted`，谱面亮起的就是正在响的那个音。
 */
const highlightedNoteIds = computed<string[]>(() => (currentNoteId.value ? [currentNoteId.value] : []));

/**
 * 点谱面上的品位数字 -> 立刻听到那个音的音高（定弦 + 品位 + 变调夹）。
 *
 * 事件委托到纸面容器上：`TabPage.vue` 的品位数字本来就带 `data-string` /
 * `data-fret`，读这两个属性即可，不必给共享的渲染组件加一个只有编辑器用的回调
 * prop。若整段正在播放，先停掉——单音试听优先，避免两套排程叠在一起。
 */
function onPaperClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const node = target.closest<SVGElement>('[data-fret][data-string]');
  if (!node) return;
  const string = Number(node.dataset.string);
  const fret = Number(node.dataset.fret);
  if (!Number.isInteger(string) || string < 1 || string > 6) return;
  if (!Number.isInteger(fret) || fret < 0) return;
  if (isPlaying.value) stop('fret-click');
  playNote(fretToMidi(mainTabStaff(props.score), { string: string as TabString, fret }));
}
</script>

<style lang="scss" scoped>
.editorTabScore {
  // 与 EditorGrandStaff 同一条高度链：占满 .root 剩下的空间
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #f4f4f4;

  &__meta {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding: 0.35rem 1rem;
    background: #fff;
    border-bottom: 1px solid #e9ecef;
    font-size: 0.78rem;
    color: #495057;
  }

  &__title {
    font-size: 0.85rem;
    color: #212529;
  }

  &__subtitle {
    color: #868e96;
  }

  &__stats {
    margin-left: auto;
    font-family: ui-monospace, monospace;
    color: #868e96;
  }

  // 白纸浮在灰底上，与 /score 的纸面一致；内容过高时本区域自己滚动
  &__paper {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    margin: 0.6rem 1rem;
    padding: 0.4rem 1.2rem;
    background: #fff;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
    border-radius: 0.4rem;

    // 品位数字可点（点了发声），给一个「可以点」的指针提示
    :deep(.tab-fret-number) {
      cursor: pointer;
    }
  }

  &__editor {
    flex: 0 0 auto;
  }
}
</style>
