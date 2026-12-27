<template>
  <div class="editorGrandStaff">
    <div class="editorGrandStaff__paper">
      <div class="editorGrandStaff__canvas">
        <!--
          视觉层：直接复用乐谱页的大谱表渲染（谱号 / 大括号 / 符头比例与倾角 / 线条粗细 /
          字体 / 间距 / viewBox 缩放全部来自同一套 layoutScore + DEFAULT_LAYOUT）。
          编辑器只把它当一个「只读画布」，交互全部在下面的透明层里完成。
        -->
        <SvgScorePage
          :score="derivedScore"
          :from-system="0"
          :systems-per-page="systemCount"
          :highlighted="highlighted"
          :show-measure-numbers="false" />

        <!--
          交互层：与 ScorePage 同 viewBox、同 preserveAspectRatio，所以坐标可以 1:1 对齐。
          里面画三类东西——反复记号（ScorePage 不认识旧编辑器的 repeated marks）、
          选中环、以及每个音符的透明命中块。
        -->
        <svg
          ref="overlayElement"
          class="editorGrandStaff__overlay"
          :class="{ 'is-dragging': drag !== null }"
          :viewBox="viewBox"
          preserveAspectRatio="xMidYMin meet"
          aria-hidden="true">
          <!-- ‖: / :‖ 反复小节线：跨整个大谱表 -->
          <g
            v-for="bar in repeatBars"
            :key="bar.id"
            class="editorGrandStaff__repeat">
            <template v-if="bar.kind === 'repeatStart'">
              <line
                :x1="bar.x - lineGap * 0.78"
                :x2="bar.x - lineGap * 0.78"
                :y1="bar.top"
                :y2="bar.bottom"
                stroke="#000"
                :stroke-width="lineGap * 0.14" />
              <rect
                :x="bar.x - lineGap * 0.52"
                :y="bar.top"
                :width="lineGap * 0.42"
                :height="bar.bottom - bar.top"
                fill="#000" />
              <ellipse
                :cx="bar.x + lineGap * 0.32"
                :cy="bar.top + (bar.bottom - bar.top) / 3"
                :rx="lineGap * 0.22"
                :ry="lineGap * 0.24"
                fill="#000" />
              <ellipse
                :cx="bar.x + lineGap * 0.32"
                :cy="bar.top + ((bar.bottom - bar.top) * 2) / 3"
                :rx="lineGap * 0.22"
                :ry="lineGap * 0.24"
                fill="#000" />
            </template>
            <template v-else>
              <ellipse
                :cx="bar.x - lineGap * 0.32"
                :cy="bar.top + (bar.bottom - bar.top) / 3"
                :rx="lineGap * 0.22"
                :ry="lineGap * 0.24"
                fill="#000" />
              <ellipse
                :cx="bar.x - lineGap * 0.32"
                :cy="bar.top + ((bar.bottom - bar.top) * 2) / 3"
                :rx="lineGap * 0.22"
                :ry="lineGap * 0.24"
                fill="#000" />
              <rect
                :x="bar.x + lineGap * 0.08"
                :y="bar.top"
                :width="lineGap * 0.42"
                :height="bar.bottom - bar.top"
                fill="#000" />
              <line
                :x1="bar.x + lineGap * 0.78"
                :x2="bar.x + lineGap * 0.78"
                :y1="bar.top"
                :y2="bar.bottom"
                stroke="#000"
                :stroke-width="lineGap * 0.14" />
            </template>
          </g>

          <!-- 1. / 2. 反复跳跃房子 -->
          <g
            v-for="span in voltaBrackets"
            :key="span.id">
            <path
              :d="span.d"
              fill="none"
              stroke="#333"
              :stroke-width="lineGap * 0.14"
              stroke-linejoin="round" />
            <text
              :x="span.x1 + lineGap * 0.35"
              :y="span.y - lineGap * 0.25"
              :font-size="lineGap * 1.4"
              class="editorGrandStaff__mark"
              font-style="italic">
              {{ span.text }}
            </text>
          </g>

          <!-- 𝄋 Segno -->
          <g
            v-if="segnoGlyph"
            :transform="`translate(${segnoGlyph.x} ${segnoGlyph.y}) scale(${glyphScale})`">
            <path
              d="M -1.1 -1.5 C 1.35 -1.5 1.35 -0.1 0 -0.1 C -1.35 -0.1 -1.35 1.3 1.1 1.3"
              fill="none"
              stroke="#000"
              :stroke-width="0.24"
              stroke-linecap="round" />
            <line
              x1="-1.55"
              y1="1.75"
              x2="1.55"
              y2="-1.75"
              stroke="#000"
              stroke-width="0.18" />
          </g>

          <!-- 𝄌 Coda -->
          <g
            v-if="codaGlyph"
            :transform="`translate(${codaGlyph.x} ${codaGlyph.y}) scale(${glyphScale})`">
            <ellipse
              rx="0.95"
              ry="1.05"
              fill="none"
              stroke="#000"
              stroke-width="0.24" />
            <line
              x1="0"
              y1="-1.95"
              x2="0"
              y2="1.95"
              stroke="#000"
              stroke-width="0.22" />
          </g>

          <!-- Fine / To Coda / D.C. / D.S. 等文字记号：叠在谱表上方 -->
          <text
            v-for="label in textLabels"
            :key="label.id"
            :x="label.x"
            :y="label.y"
            :font-size="lineGap * 1.35"
            :text-anchor="label.anchor"
            class="editorGrandStaff__mark"
            :class="`editorGrandStaff__mark--${label.tone}`">
            {{ label.text }}
          </text>

          <!-- 选中环（ScorePage 只管画音符，选中态由编辑器自己叠一层） -->
          <ellipse
            v-if="selectedGeometry"
            :cx="selectedGeometry.x"
            :cy="selectedGeometry.y"
            :rx="lineGap * 1.15"
            :ry="lineGap * 1.5"
            fill="none"
            stroke="#1971c2"
            :stroke-width="lineGap * 0.16"
            opacity="0.85" />

          <!-- 命中区：每个音符一个透明块，事件回写 useScore -->
          <g
            v-for="hit in geometries"
            :key="hit.id"
            class="editorGrandStaff__hit"
            :class="{ 'is-selected': hit.id === selectedId, 'is-playing': hit.id === currentNoteId }">
            <rect
              :x="hit.x - lineGap"
              :y="hit.y - lineGap * 1.6"
              :width="lineGap * 2"
              :height="lineGap * 3.2"
              fill="transparent"
              :data-note-id="hit.id"
              @pointerdown.stop.prevent="onHitPointerDown($event, hit)" />
          </g>
        </svg>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
/**
 * 编辑器画布：**双谱表大谱表**。
 *
 * 为什么不是「自己再画一套大谱表」：谱号、大括号、符头比例/倾角、线条粗细、字体、
 * 行距比例、viewBox 缩放口径都在 ScorePage.vue + layoutScore 里调过（对着原谱 PDF
 * 反算的），复制一份必然慢慢漂移。这里改成「复用渲染 + 独立交互层」：
 *
 *  1. `editorNotesToScore()`（editorScoreBridge.ts）把编辑器的扁平 `ScoreNote[]`
 *     派生成分谱表的结构化 `Score`——派生，不写回，真值仍在 useScore；
 *  2. `<SvgScorePage>` 原样渲染（只传 score / highlighted，不传 dynamics）；
 *  3. 同 viewBox 的透明 `<svg>` 叠在上面：用同一份 `layoutScore(derivedScore)` 算
 *     每个音符的屏幕坐标，命中区做选中 / 竖拖改音高 / 横拖换序。
 *
 * 竖拖改音高**必须按音符所在谱表的谱号反算**（`staffStepToMidi`）：低音谱表最下面
 * 一条线是 G2，同一个线间距在低音谱表上是另一个音。旧实现按「100 高 viewBox 里
 * 每半音 = heightPercent/10」换算，在双谱表下会把音高改错。
 *
 * 反算用的谱号是 `placement.clefSpec`（完整谱号，含八度偏移），所以现在也覆盖
 * 8va / 8vb 与 alto / tenor：八度谱号的底线比基谱号高/低 7 个全音阶步进，只拿
 * 字形种类（`placement.clef`）反算会整体差一个八度。
 */
import { DEFAULT_LAYOUT, layoutScore, mergeGrandStaffSystems } from '@/composables/render/scoreLayout';
import type { ClefLike } from '@/composables/scoreModel';
import { editorNotesToScore, fractionToDurationName } from '@/composables/editorScoreBridge';
import { documentToScore, isSimpleDocument } from '@/composables/editor/editorDocument';
import { midiOfStep } from '@/composables/render/clefMapping';
import { computeVoltaSpans } from '@/composables/repeatNavigation';
import type { NoteDuration, RepeatMark } from '@/composables/score';
import { useScore } from '@/composables/useScore';
import { playNote, useTonePreview } from '@/composables/audio/useTonePreview';

const { notes, marks, bpm, document, selectedId, select, setNoteMidi, moveNote } = useScore();
const { currentNoteId } = useTonePreview();
const { t } = useI18n();

/**
 * 每个谱表的谱号（可选入口）。
 *
 * 默认空对象 = 桥接层沿用钢琴惯例（上 treble / 下 bass），所以不传这个 prop 时
 * 渲染结果与改动前完全一致。传了才走非常规 / 八度谱号。
 */
const props = withDefaults(
  defineProps<{
    clefMap?: { up?: ClefLike; down?: ClefLike };
    /**
     * 逐小节谱号（最小谱号入口）。
     *
     * 与 Score 的数据结构**完全一致**：`offset` 为 0（或省略）时写进
     * `Measure.clef`（并成为后续小节的起始谱号），`offset` 在 (0, 小节长度) 内
     * 写进 `Measure.clefChange` / `Measure.clefChanges`。桥接层负责把它折算成
     * 真正的 `Measure` 字段，这里只做透传。
     *
     * 支持 treble / bass / alto / tenor 四种基谱号，以及 8va（octaveShift: +1）
     * 与 8vb（octaveShift: -1）变体；常规谱号也可以直接写裸字符串。
     */
    measureClefs?: EditorMeasureClef[];
  }>(),
  { clefMap: () => ({}), measureClefs: () => [] }
);

/**
 * 编辑器侧的「某小节某谱表在某偏移处用什么谱号」。
 *
 * 字段与 `editorScoreBridge.BridgeClefChange` 一一对应（`part` + `measureIndex` +
 * `offset` + `clef`），所以可以直接透传给 `editorNotesToScore`，最终落到
 * `Measure.clef` / `clefChange` / `clefChanges` —— 与 Score 同一套数据结构。
 */
interface EditorMeasureClef {
  /** 哪个谱表：up = 上（默认 treble），down = 下（默认 bass）。 */
  part: 'up' | 'down';
  /** 0-based 小节序号。 */
  measureIndex: number;
  /** 小节内偏移（tick）；省略 = 0（小节起点，写进 `Measure.clef`）。 */
  offset?: number;
  /** 谱号：裸字符串（treble/bass/alto/tenor）或 `{ kind, octaveShift }`（8va/8vb）。 */
  clef: ClefLike;
}

/** 与 ScorePage 完全一致的排版参数（对齐的关键：不是"像"，是同一份常量）。 */
const lineGap = DEFAULT_LAYOUT.lineGap;
const width = DEFAULT_LAYOUT.systemWidth;

/**
 * 页顶留白：ScorePage 里是 `lineGap * 11`（标题区高度，所有页都按它预留）。
 * 编辑器的谱表必须落在同一基线上，否则「样式对齐」就是一句空话。
 */
const topOffset = lineGap * 11;

/** 派生乐谱：编辑器状态 -> 结构化大谱表。computed，永远是派生值。 */
const derivedScore = computed(() => {
  // 简单谱（单音 / 五档时值 / 无记号）继续走旧桥接：输出与改动前逐字节一致。
  if (isSimpleDocument(document.value)) {
    return editorNotesToScore(notes.value, bpm.value, {
      clefMap: props.clefMap,
      clefChanges: props.measureClefs
    });
  }
  // 有和弦 / 休止 / 附点 / 连音 / 倚音 / slur / 演奏法 / 力度 / 换谱号 / 多声部：
  // 直接由文档排版（同一套 ScorePage 渲染），谱号仍按当前视图的 clefMap 覆盖。
  return documentToScore(document.value, { clefs: props.clefMap });
});

/** 与 ScorePage 相同的排版调用。 */
const layout = computed(() => layoutScore(derivedScore.value, DEFAULT_LAYOUT));

/** 合并成「一行大谱表」（上下两个声部的事件并到同一批小节里）。 */
const systems = computed(() => mergeGrandStaffSystems(layout.value.systems.up, layout.value.systems.down));

/** 编辑器没有分页：一次显示全部系统（systemsPerPage 给足）。 */
const systemCount = computed(() => Math.max(1, systems.value.length));

/** viewBox 高度：与 ScorePage 的公式逐项对齐。 */
const viewBoxHeight = computed(() => systems.value.length * layout.value.systemHeight + lineGap * 3 + topOffset);
const viewBox = computed(() => `0 0 ${width} ${viewBoxHeight.value}`);

/** 播放高亮：沿用编辑器原有的 useTonePreview.currentNoteId。 */
const highlighted = computed<string[]>(() => (currentNoteId.value ? [currentNoteId.value] : []));

/** 一个音符在屏幕坐标系里的位置（含页顶留白与系统位移）。 */
interface NoteGeometry {
  id: string;
  /** 谱面中心 x（系统内坐标，就是渲染用的 x）。 */
  x: number;
  /** 谱面中心 y（已含 topOffset）。 */
  y: number;
  midi: number;
  /** 该音符所在谱表里生效的谱号（含八度偏移；竖拖反算用）。 */
  clef: ClefLike;
  /** 当前谱表步进（拖动起点）。 */
  step: number;
  staff: number;
  systemIndex: number;
  duration: NoteDuration;
}

/** 系统序号 -> 大谱表上下两条边界（反复小节线跨整个大谱表）。 */
function staffSpan(systemIndex: number): { top: number; bottom: number } {
  const system = systems.value[systemIndex];
  if (!system) return { top: topOffset, bottom: topOffset };
  return {
    top: system.staffLines.upper[0]! + topOffset,
    bottom: system.staffLines.lower[4]! + topOffset
  };
}

/** 全音阶步进 -> 系统内 y（与 ScorePage 的 staffY 同一个公式）。 */
function stepY(staffLines: number[], step: number): number {
  return staffLines[0]! + (8 - step) * (lineGap / 2);
}

/**
 * 所有可交互音符的位置表。
 *
 * 顺序 = 派生乐谱里的事件顺序 = 编辑器 notes 的顺序（单调音符流，一个事件一个音），
 * 所以 `index` 可以直接用来做「左移 / 右移」的换序目标。
 */
const geometries = computed<NoteGeometry[]>(() => {
  const out: NoteGeometry[] = [];
  systems.value.forEach((system, systemIndex) => {
    for (const measure of system.measures) {
      for (const placement of measure.events) {
        if (placement.event.kind !== 'note') continue;
        const lines = system.staffLines[placement.staff === 0 ? 'upper' : 'lower'];
        for (const pitch of placement.pitches) {
          out.push({
            id: placement.event.id,
            x: placement.x,
            y: stepY(lines, pitch.step) + topOffset,
            midi: pitch.midi,
            clef: placement.clefSpec,
            step: pitch.step,
            staff: placement.staff,
            systemIndex,
            duration: fractionToDurationName(placement.event.duration)
          });
        }
      }
    }
  });
  return out;
});

const selectedGeometry = computed<NoteGeometry | null>(
  () => geometries.value.find(hit => hit.id === selectedId.value) ?? null
);

/**
 * 一个事件一个锚点（和弦的多个音高共用同一位置）。
 *
 * 反复记号 / 房子 / 文字记号都按「第 index 个发声事件之前」锚定，去重后才能和
 * `notes.value`（每个事件一项）的 index 对齐。
 */
const noteGeometries = computed<NoteGeometry[]>(() => {
  const seen = new Set<string>();
  const out: NoteGeometry[] = [];
  for (const hit of geometries.value) {
    if (seen.has(hit.id)) continue;
    seen.add(hit.id);
    out.push(hit);
  }
  return out;
});

/**
 * 记号锚点（「第 index 个音符之前」）-> 屏幕坐标 + 所在系统。
 *
 * 与旧画布同一套语义，只是坐标从 layoutScore 来：锚在第一个音之前就放到它左边，
 * 锚在末尾就放到最后一个音右边，锚在中间就落在相邻两个音的中点；跨系统时贴到
 * 后者所在系统的行首侧。
 */
function anchorFor(index: number): { x: number; systemIndex: number } | null {
  const list = noteGeometries.value;
  if (!list.length) {
    // 空谱面上也要能标出「第 0 个音之前」的反复记号：锚在行首内容右侧。
    const system = systems.value[0];
    if (!system) return null;
    return { x: DEFAULT_LAYOUT.headerWidth + (DEFAULT_LAYOUT.headerPadding ?? 0) + lineGap, systemIndex: 0 };
  }
  const count = list.length;
  const target = Math.max(0, Math.min(count, index));
  if (target <= 0) return { x: list[0]!.x - lineGap * 2.2, systemIndex: list[0]!.systemIndex };
  if (target >= count) {
    const last = list[count - 1]!;
    return { x: last.x + lineGap * 2.2, systemIndex: last.systemIndex };
  }
  const before = list[target - 1]!;
  const after = list[target]!;
  if (before.systemIndex === after.systemIndex) {
    return { x: (before.x + after.x) / 2, systemIndex: after.systemIndex };
  }
  return { x: after.x - lineGap * 2.2, systemIndex: after.systemIndex };
}

/** ‖: / :‖ 的位置与跨度。 */
const repeatBars = computed<
  Array<{ id: string; kind: 'repeatStart' | 'repeatEnd'; x: number; top: number; bottom: number }>
>(() => {
  const out: Array<{ id: string; kind: 'repeatStart' | 'repeatEnd'; x: number; top: number; bottom: number }> = [];
  for (const mark of marks.value) {
    if (mark.type !== 'repeatStart' && mark.type !== 'repeatEnd') continue;
    const anchor = anchorFor(mark.index);
    if (!anchor) continue;
    const span = staffSpan(anchor.systemIndex);
    out.push({ id: mark.id, kind: mark.type, x: anchor.x, top: span.top, bottom: span.bottom });
  }
  return out;
});

/** 房子括号（1. / 2.）：从房子起点画到下一个房子 / :‖。 */
const voltaBrackets = computed<Array<{ id: string; d: string; x1: number; y: number; text: string }>>(() => {
  const out: Array<{ id: string; d: string; x1: number; y: number; text: string }> = [];
  for (const span of computeVoltaSpans(notes.value.length, marks.value)) {
    if (span.end <= span.start) continue;
    const start = anchorFor(span.start);
    const end = anchorFor(span.end);
    if (!start || !end) continue;
    const top = staffSpan(start.systemIndex).top;
    const y = top - lineGap * 1.1;
    const hook = lineGap * 0.8;
    out.push({
      id: span.mark.id,
      d: `M ${start.x} ${y + hook} L ${start.x} ${y} L ${end.x} ${y} L ${end.x} ${y + hook}`,
      x1: start.x,
      y,
      text: t('score.voltaNumber', { number: span.mark.value ?? 1 })
    });
  }
  return out;
});

/** 旧的 100 高 viewBox 里一「线间距」= 2.5 单位，这里按它把老记号的 path 放大到新几何。 */
const glyphScale = lineGap / 2.5;

const segnoGlyph = computed<{ x: number; y: number } | null>(() => {
  const mark = marks.value.find((item): item is RepeatMark => item.type === 'segno');
  if (!mark) return null;
  const anchor = anchorFor(mark.index);
  if (!anchor) return null;
  return { x: anchor.x, y: staffSpan(anchor.systemIndex).top - lineGap * 1.9 };
});

const codaGlyph = computed<{ x: number; y: number } | null>(() => {
  const mark = marks.value.find((item): item is RepeatMark => item.type === 'coda');
  if (!mark) return null;
  const anchor = anchorFor(mark.index);
  if (!anchor) return null;
  return { x: anchor.x, y: staffSpan(anchor.systemIndex).top - lineGap * 1.9 };
});

type LabelTone = 'stop' | 'jump';

/** 文字记号（Fine / To Coda / D.C. / D.S.）。同一位置多个记号向上错行。 */
const textLabels = computed<Array<{ id: string; x: number; y: number; text: string; tone: LabelTone; anchor: string }>>(
  () => {
    const raw: Array<{ id: string; index: number; text: string; tone: LabelTone }> = [];
    const endingText = (mark: RepeatMark): string => {
      if (mark.ending === 'fine') return ` ${t('score.alFine')}`;
      if (mark.ending === 'coda') return ` ${t('score.alCoda')}`;
      return '';
    };
    for (const mark of marks.value) {
      if (mark.type === 'fine') raw.push({ id: mark.id, index: mark.index, text: t('score.fine'), tone: 'stop' });
      else if (mark.type === 'toCoda')
        raw.push({ id: mark.id, index: mark.index, text: t('score.toCoda'), tone: 'jump' });
      else if (mark.type === 'dc')
        raw.push({ id: mark.id, index: mark.index, text: `${t('score.dc')}${endingText(mark)}`, tone: 'jump' });
      else if (mark.type === 'ds')
        raw.push({ id: mark.id, index: mark.index, text: `${t('score.ds')}${endingText(mark)}`, tone: 'jump' });
    }

    const rows = new Map<number, number>();
    const out: Array<{ id: string; x: number; y: number; text: string; tone: LabelTone; anchor: string }> = [];
    for (const item of raw.sort((a, b) => a.index - b.index)) {
      const row = rows.get(item.index) ?? 0;
      rows.set(item.index, row + 1);
      const anchor = anchorFor(item.index);
      if (!anchor) continue;
      out.push({
        id: item.id,
        x: anchor.x,
        y: staffSpan(anchor.systemIndex).top - lineGap * 1.4 - row * lineGap * 1.6,
        text: item.text,
        tone: item.tone,
        anchor: 'middle'
      });
    }
    return out;
  }
);

/** 拖动状态。用 window 级监听而不是绑定在命中块上：越过分谱表线时命中块会被重渲染。 */
interface DragState {
  id: string;
  /** 拖动开始时的谱号（含八度偏移；固定：谱号在拖动过程中不变，映射才单调可预测）。 */
  clef: ClefLike;
  /** 拖动开始时的谱表步进。 */
  startStep: number;
  /** 起点所在的原始音符（用于横拖换序时定位 index）。 */
  startClientX: number;
  startClientY: number;
  /** 上一次触发换序的 clientX（用于连续移动）。 */
  lastClientX: number;
  lastMidi: number;
  duration: NoteDuration;
}

const drag = ref<DragState | null>(null);

/** 交互层 SVG 元素（px -> viewBox 单位换算的基准）。 */
const overlayElement = ref<SVGSVGElement | null>(null);

/** 命中块在 SVG 用户单位里的尺寸基准（px -> 单位换算）。 */
function unitsPerPixel(): number {
  const element = overlayElement.value;
  if (!element) return 1;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0) return 1;
  // preserveAspectRatio="meet" + 容器与 viewBox 同宽高比：横向比例即唯一比例。
  return width / rect.width;
}

/** 横拖换序阈值（像素）：沿用旧 Note.vue 的 40px。 */
const MOVE_THRESHOLD_PX = 40;

function onHitPointerDown(event: PointerEvent, hit: NoteGeometry): void {
  select(hit.id);
  drag.value = {
    id: hit.id,
    clef: hit.clef,
    startStep: hit.step,
    startClientX: event.clientX,
    startClientY: event.clientY,
    lastClientX: event.clientX,
    lastMidi: hit.midi,
    duration: hit.duration
  };
  window.addEventListener('pointermove', onWindowPointerMove);
  window.addEventListener('pointerup', onWindowPointerUp, { once: true });
  window.addEventListener('pointercancel', onWindowPointerUp, { once: true });
}

function onWindowPointerMove(event: PointerEvent): void {
  const state = drag.value;
  if (!state) return;

  // 竖向：一个线间距（lineGap/2）在谱面上是**一个全音阶步进**，不是半音。
  const scale = unitsPerPixel();
  const deltaSteps = Math.round((state.startClientY - event.clientY) / scale / (lineGap / 2));
  const nextMidi = midiOfStep(state.startStep + deltaSteps, state.clef);
  const clamped = Math.max(0, Math.min(127, nextMidi));
  if (clamped !== state.lastMidi) {
    state.lastMidi = clamped;
    setNoteMidi(state.id, clamped);
    playNote(clamped, state.duration);
  }

  // 横向：每拖过阈值触发一次换序（与旧画布一致）。
  const dx = event.clientX - state.lastClientX;
  if (Math.abs(dx) >= MOVE_THRESHOLD_PX) {
    const index = notes.value.findIndex(note => note.id === state.id);
    if (index >= 0) moveNote(state.id, index + (dx > 0 ? 1 : -1));
    state.lastClientX = event.clientX;
  }
}

function onWindowPointerUp(): void {
  drag.value = null;
  window.removeEventListener('pointermove', onWindowPointerMove);
}

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onWindowPointerMove);
  window.removeEventListener('pointerup', onWindowPointerUp);
  window.removeEventListener('pointercancel', onWindowPointerUp);
});
</script>

<style lang="scss" scoped>
.editorGrandStaff {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  // 与 /score 同一张暖灰画布：白纸（score-page 自带 #fff 背景）浮在上面。
  background: var(--bg);
}

.editorGrandStaff__paper {
  flex: 1;
  min-height: 0;
  overflow: auto;
  // 与 score.vue 的 .paper 完全相同的一张「纸」：边距 / 圆角 / 投影都同一套令牌
  margin: 1rem 1.25rem 1.5rem;
  padding: 1.75rem 2rem;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-2);
}

.editorGrandStaff__canvas {
  position: relative;
  width: 100%;
}

.editorGrandStaff__overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  // 默认不吃事件：只有命中块自己打开 pointer-events，谱面其余部分不拦截。
  pointer-events: none;
}

.editorGrandStaff__hit {
  cursor: grab;
  touch-action: none;
}

.editorGrandStaff__hit rect {
  pointer-events: all;
}

.editorGrandStaff__overlay.is-dragging .editorGrandStaff__hit {
  cursor: grabbing;
}

.editorGrandStaff__mark {
  font-family: 'Times New Roman', serif;
  font-weight: 700;
  fill: #000;
  user-select: none;
  pointer-events: none;

  &--stop {
    fill: #c92a2a;
    font-style: italic;
  }

  &--jump {
    fill: #1864ab;
  }
}
</style>
