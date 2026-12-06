<template>
  <svg
    class="tab-page"
    :viewBox="`0 0 ${width} ${height}`"
    preserveAspectRatio="xMidYMin meet"
    role="img"
    :aria-label="ariaLabel">
    <!-- 标题区（只画在第一页） -->
    <g
      v-if="showTitle"
      class="title-block">
      <text
        :x="width / 2"
        :y="lineGap * 3.2"
        text-anchor="middle"
        :font-size="lineGap * 2.6"
        class="title">
        {{ score.title }}
      </text>
      <text
        v-if="score.subtitle"
        :x="width / 2"
        :y="lineGap * 5.6"
        text-anchor="middle"
        :font-size="lineGap * 1.35"
        class="subtitle">
        {{ score.subtitle }}
      </text>
      <text
        v-if="score.composer"
        :x="width - marginRight"
        :y="lineGap * 7.2"
        text-anchor="end"
        :font-size="lineGap * 1.35"
        class="composer">
        {{ score.composer }}
      </text>
    </g>

    <!-- 系统：一行六线谱 -->
    <g
      v-for="system in systems"
      :key="`tab-sys-${system.index}`"
      :transform="`translate(0 ${topOffset - baseY})`">
      <!-- 6 条弦线（1 弦在上、6 弦在下） -->
      <line
        v-for="y in system.stringLines"
        :key="`tab-line-${system.index}-${y}`"
        :x1="headerWidth"
        :x2="width - marginRight"
        :y1="y"
        :y2="y"
        stroke="#000"
        :stroke-width="lineStroke"
        class="string-line" />

      <!-- 行首竖线 -->
      <line
        :x1="headerWidth"
        :x2="headerWidth"
        :y1="topLine(system)"
        :y2="bottomLine(system)"
        stroke="#000"
        :stroke-width="lineStroke * 1.6"
        class="tab-header-line" />

      <!-- TAB 谱号：竖排 T / A / B，占宽度由 headerPadding 预留 -->
      <text
        v-for="(letter, letterIndex) in tabLetters"
        :key="`tab-glyph-${system.index}-${letter}`"
        :x="headerWidth + lineGap * 0.95"
        :y="topLine(system) + lineGap * (1.25 + letterIndex * 1.45)"
        text-anchor="middle"
        :font-size="lineGap * 1.5"
        class="tab-clef">
        {{ letter }}
      </text>

      <!-- 拍号（与钢琴谱一致：只在第一行 / 换拍号时画） -->
      <template v-if="system.showsTimeSignature">
        <text
          :x="headerWidth + lineGap * 5.2"
          :y="lineAt(system, 1) + lineGap * 0.15"
          class="tab-time"
          :font-size="lineGap * 1.9">
          {{ system.timeSignature.num }}
        </text>
        <text
          :x="headerWidth + lineGap * 5.2"
          :y="lineAt(system, 3) + lineGap * 0.55"
          class="tab-time"
          :font-size="lineGap * 1.9">
          {{ system.timeSignature.den }}
        </text>
      </template>

      <!-- 小节线 + 小节号 -->
      <g
        v-for="measure in system.measures"
        :key="`tab-m-${system.index}-${measure.index}`">
        <line
          :x1="measure.barlineX"
          :x2="measure.barlineX"
          :y1="topLine(system)"
          :y2="bottomLine(system)"
          stroke="#000"
          :stroke-width="measure.barlineRight === 'final' ? lineStroke * 3 : lineStroke"
          class="tab-barline" />
        <line
          v-if="measure.barlineRight === 'final'"
          :x1="measure.barlineX - lineGap * 0.55"
          :x2="measure.barlineX - lineGap * 0.55"
          :y1="topLine(system)"
          :y2="bottomLine(system)"
          stroke="#000"
          :stroke-width="lineStroke * 1.4"
          class="tab-barline-thin" />
        <text
          v-if="showMeasureNumbers && measure.index === system.measures[0]?.index && measure.index > 0"
          :x="measure.numberX"
          :y="topLine(system) - lineGap * 0.9"
          class="tab-measure-number"
          :font-size="lineGap * 1.05">
          {{ measure.index }}
        </text>
      </g>

      <!-- 品位数字：白底矩形先画（遮住弦线），再画数字 -->
      <g
        v-for="measure in system.measures"
        :key="`tab-frets-${system.index}-${measure.index}`"
        class="tab-measure-frets">
        <g
          v-for="event in measure.events"
          :key="`tab-ev-${event.note.id}`"
          class="tab-event"
          :class="{ 'is-highlighted': highlighted.includes(event.note.id) }">
          <template
            v-for="fret in event.frets"
            :key="`tab-fret-${event.note.id}-${fret.string}`">
            <rect
              :x="fret.box.x"
              :y="fret.box.y"
              :width="fret.box.width"
              :height="fret.box.height"
              fill="#fff"
              class="tab-fret-bg" />
            <text
              :x="fret.x"
              :y="fret.baselineY"
              text-anchor="middle"
              :font-size="lineGap * 1.15"
              class="tab-fret-number"
              :data-string="fret.string"
              :data-fret="fret.fret">
              {{ fret.text }}
            </text>
          </template>
        </g>
      </g>
    </g>
  </svg>
</template>

<script lang="ts" setup>
/**
 * 六线谱渲染组件。
 *
 * 与 `ScorePage.vue` 完全解耦：排版全部来自 `tabLayout.ts` 的纯函数，本组件只把
 * 数字画成 SVG。钢琴大谱表的模板 / 分页 / 谱号几何一行都不碰，所以钢琴谱的
 * `pageViewport` / `scorePageTemplate` 等守门测试不受影响。
 *
 * 分页语义沿用 ScorePage：`fromSystem` + `systemsPerPage`，且**所有页**都按标题区
 * 高度预留 `topOffset`，翻页时第一行弦线不会上跳。
 */
import { computed, type PropType } from 'vue';
import { useI18n } from 'vue-i18n';
import { DEFAULT_TAB_LAYOUT, layoutTabScore } from '@/composables/render/tabLayout';
import type { TabScore } from '@/composables/tab/tabModel';

const props = defineProps({
  /** 一份六线谱。 */
  score: { type: Object as PropType<TabScore>, required: true },
  /** 本页从第几个系统开始（0-based）。 */
  fromSystem: { type: Number, default: 0 },
  /** 每页画几个系统。 */
  systemsPerPage: { type: Number, default: 4 },
  /** 高亮的事件 id。 */
  highlighted: { type: Array as PropType<string[]>, default: () => [] },
  /** 是否显示小节号。 */
  showMeasureNumbers: { type: Boolean, default: true }
});

const { t } = useI18n();

const layout = computed(() => layoutTabScore(props.score, DEFAULT_TAB_LAYOUT));
const lineGap = computed(() => DEFAULT_TAB_LAYOUT.lineGap);
const lineStroke = computed(() => DEFAULT_TAB_LAYOUT.lineGap / 12);
const headerWidth = computed(() => DEFAULT_TAB_LAYOUT.headerWidth);
const marginRight = computed(() => 12);
const width = computed(() => DEFAULT_TAB_LAYOUT.systemWidth);
/** 竖排的 TAB 谱号字母。 */
const tabLetters = ['T', 'A', 'B'];

/** 某个系统的第 1 弦线 y（= 系统顶边）。 */
function topLine(system: { stringLines: number[] }): number {
  return system.stringLines[0] ?? 0;
}

/** 某个系统的第 6 弦线 y（= 系统底边）。 */
function bottomLine(system: { stringLines: number[] }): number {
  return system.stringLines[system.stringLines.length - 1] ?? 0;
}

/** 某个系统第 index 条弦线的 y（0-based）。 */
function lineAt(system: { stringLines: number[] }, index: number): number {
  return system.stringLines[index] ?? 0;
}

const systems = computed(() => {
  const from = props.fromSystem;
  return layout.value.systems.slice(from, from + props.systemsPerPage);
});
/** 所有页都按标题区高度预留，避免翻页时弦线上跳。 */
const topOffset = computed(() => lineGap.value * 11);
const height = computed(() => systems.value.length * layout.value.systemHeight + lineGap.value * 3 + topOffset.value);
const showTitle = computed(() => props.fromSystem === 0);
/** 非首页系统带着全局 y，切片后要减掉本页基线。 */
const baseY = computed(() => systems.value[0]?.y ?? 0);
const ariaLabel = computed(() => t('tab.aria', { from: props.fromSystem + 1 }));
</script>

<style lang="scss" scoped>
.tab-page {
  display: block;
  width: 100%;
  height: auto;

  text {
    font-family: 'Times New Roman', serif;
    fill: #000;
  }

  .title {
    font-weight: 700;
  }

  .tab-clef,
  .tab-time,
  .tab-measure-number {
    font-family: 'Helvetica Neue', Arial, sans-serif;
    font-weight: 600;
  }

  .tab-fret-number {
    font-family: ui-monospace, 'Courier New', monospace;
    font-weight: 600;
  }

  .tab-event.is-highlighted .tab-fret-number {
    fill: #1971c2;
  }
}
</style>
