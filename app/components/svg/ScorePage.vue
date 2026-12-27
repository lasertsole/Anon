<template>
  <svg
    class="score-page"
    :viewBox="`0 0 ${width} ${height}`"
    preserveAspectRatio="xMidYMin meet"
    role="img"
    :aria-label="ariaLabel">
    <!-- 标题区（只画在第一页第一行上方） -->
    <g
      v-if="showTitle"
      class="title-block">
      <text
        :x="width / 2"
        :y="lineGap * 3.2"
        text-anchor="middle"
        :font-size="lineGap * 2.9"
        class="title">
        {{ score.title }}
      </text>
      <text
        v-if="score.subtitle"
        :x="width / 2"
        :y="lineGap * 5.6"
        text-anchor="middle"
        :font-size="lineGap * 1.35">
        {{ score.subtitle }}
      </text>
      <text
        v-if="movementLabel"
        :x="headerWidth"
        :y="lineGap * 8.4"
        :font-size="lineGap * 1.5"
        class="piece">
        {{ movementLabel }}
      </text>
      <text
        v-if="tempoLabel"
        :x="headerWidth + lineGap * 6.4"
        :y="lineGap * 8.4"
        :font-size="lineGap * 1.5"
        class="tempo-word">
        {{ tempoLabel }}
      </text>
      <text
        v-if="score.composer"
        :x="width - marginRight"
        :y="lineGap * 7.2"
        text-anchor="end"
        :font-size="lineGap * 1.35">
        {{ score.composer }}
      </text>
      <text
        v-if="score.opus"
        :x="width - marginRight"
        :y="lineGap * 9"
        text-anchor="end"
        :font-size="lineGap * 1.35">
        {{ score.opus }}
      </text>
    </g>

    <!-- 系统：一行大谱表 -->
    <g
      v-for="system in systems"
      :key="`sys-${system.index}`"
      :transform="`translate(0 ${topOffset - baseY})`">
      <!-- 五线谱（上 / 下） -->
      <line
        v-for="y in system.staffLines.upper"
        :key="`ul-${system.index}-${y}`"
        :x1="headerWidth"
        :x2="width - marginRight"
        :y1="y"
        :y2="y"
        stroke="#000"
        :stroke-width="lineStroke" />
      <line
        v-for="y in system.staffLines.lower"
        :key="`ll-${system.index}-${y}`"
        :x1="headerWidth"
        :x2="width - marginRight"
        :y1="y"
        :y2="y"
        stroke="#000"
        :stroke-width="lineStroke" />

      <!-- 行首竖线 + 大括号 -->
      <line
        :x1="headerWidth"
        :x2="headerWidth"
        :y1="system.staffLines.upper[0]"
        :y2="system.staffLines.lower[4]"
        stroke="#000"
        :stroke-width="lineStroke * 1.6" />
      <path
        :d="bracePath(system)"
        fill="none"
        stroke="#000"
        :stroke-width="lineStroke * 1.4" />

      <!-- 谱号（行首用本系统实际生效的谱号：换谱号后上谱表可能是低音谱号）
           尺寸与位置全部由 clefGeometry 的锚点规则给出：高音谱号螺旋中心压在 G 线、
           低音谱号两圆点中点在 F 线上。`preserveAspectRatio="none"` 让正方形 viewBox
           按给定的宽高（相等，所以不变形）铺开，而不是被 `meet` 按窄的一边缩小。 -->
      <image
        v-if="system.showsClef"
        :href="clefUrl(system.clefSpecs.upper)"
        :x="clefX(system.clefSpecs.upper, headerWidth + lineGap * 0.75)"
        :y="clefY(system.clefSpecs.upper, system.staffLines.upper)"
        :width="clefSize(system.clefSpecs.upper)"
        :height="clefSize(system.clefSpecs.upper)"
        preserveAspectRatio="none" />
      <image
        v-if="system.showsClef"
        :href="clefUrl(system.clefSpecs.lower)"
        :x="clefX(system.clefSpecs.lower, headerWidth + lineGap * 0.75)"
        :y="clefY(system.clefSpecs.lower, system.staffLines.lower)"
        :width="clefSize(system.clefSpecs.lower)"
        :height="clefSize(system.clefSpecs.lower)"
        preserveAspectRatio="none" />

      <!-- 八度谱号的小 8：8va 在谱号上方，8vb 在下方（字形本身与基谱号相同） -->
      <text
        v-for="(mark, markIndex) in octaveMarksOf(system)"
        :key="`clef8-${system.index}-${markIndex}`"
        :x="mark.x"
        :y="mark.y"
        class="glyph clef-octave"
        :font-size="lineGap * 1.15">
        {{ mark.text }}
      </text>

      <!-- 调号（3 个降号，上下谱表各写一次） -->
      <template
        v-for="(glyph, index) in keySignatureGlyphs(system)"
        :key="`ks-${system.index}-${index}`">
        <text
          :x="headerWidth + lineGap * 4.2 + glyph.column * lineGap * 0.7"
          :y="glyph.y"
          class="glyph"
          :font-size="lineGap * 2.3">
          {{ glyph.char }}
        </text>
      </template>

      <!-- 拍号 2/2（只在第一行行首；原谱后续各行只有调号） -->
      <template v-if="system.showsTimeSignature">
        <template
          v-for="staff in [0, 1]"
          :key="`ts-${system.index}-${staff}`">
          <text
            :x="headerWidth + lineGap * 8.1"
            :y="system.staffLines[staff === 0 ? 'upper' : 'lower'][1] + lineGap * 0.15"
            class="glyph time"
            :font-size="lineGap * 1.9">
            {{ system.timeSignature.num }}
          </text>
          <text
            :x="headerWidth + lineGap * 8.1"
            :y="system.staffLines[staff === 0 ? 'upper' : 'lower'][3] + lineGap * 0.55"
            class="glyph time"
            :font-size="lineGap * 1.9">
            {{ system.timeSignature.den }}
          </text>
        </template>
      </template>

      <!-- 小节线与小节号 -->
      <g
        v-for="measure in system.measures"
        :key="`m-${measure.index}`">
        <!-- 小节中途 / 小节起点的换谱号（谱号图形 + 需要时的小 8） -->
        <template
          v-for="(glyph, glyphIndex) in measure.clefGlyphs"
          :key="`clef-${measure.index}-${glyphIndex}`">
          <image
            :href="clefUrl(glyph.clefSpec)"
            :x="clefX(glyph.clefSpec, glyph.x)"
            :y="clefY(glyph.clefSpec, system.staffLines[glyph.staff === 1 ? 'lower' : 'upper'])"
            :width="clefSize(glyph.clefSpec)"
            :height="clefSize(glyph.clefSpec)"
            preserveAspectRatio="none" />
          <template
            v-for="(mark, markIndex) in octaveMarksOfGlyph(glyph, system)"
            :key="`clef8-${measure.index}-${glyphIndex}-${markIndex}`">
            <text
              :x="mark.x"
              :y="mark.y"
              class="glyph clef-octave"
              :font-size="lineGap * 1.15">
              {{ mark.text }}
            </text>
          </template>
        </template>
        <line
          :x1="measure.barlineX"
          :x2="measure.barlineX"
          :y1="system.staffLines.upper[0]"
          :y2="system.staffLines.lower[4]"
          stroke="#000"
          :stroke-width="measure.barlineRight === 'final' ? lineStroke * 3 : lineStroke" />
        <line
          v-if="measure.barlineRight === 'final'"
          :x1="measure.barlineX - lineGap * 0.55"
          :x2="measure.barlineX - lineGap * 0.55"
          :y1="system.staffLines.upper[0]"
          :y2="system.staffLines.lower[4]"
          stroke="#000"
          :stroke-width="lineStroke * 1.4" />
        <text
          v-if="showMeasureNumbers && measure.index === system.measures[0]?.index && measure.index > 0"
          :x="measure.numberX"
          :y="system.staffLines.upper[0] - lineGap * 0.9"
          class="measure-number"
          :font-size="lineGap * 1.05">
          {{ measure.index }}
        </text>
      </g>

      <!-- 符杠（把同拍相邻的八分/十六分连起来，组内的音符不再画符尾） -->
      <g
        v-for="measure in system.measures"
        :key="`beamgroup-${system.index}-${measure.index}`">
        <line
          v-for="(segment, segmentIndex) in beamSegments(measure, system)"
          :key="`beam-${system.index}-${measure.index}-${segmentIndex}`"
          :x1="segment.x1"
          :x2="segment.x2"
          :y1="segment.y"
          :y2="segment.y"
          stroke="#000"
          :stroke-width="lineGap * (segment.primary ? 0.42 : 0.33)" />
      </g>

      <!-- 音符（上谱表） -->
      <g
        v-for="part in [0, 1]"
        :key="`part-${system.index}-${part}`">
        <template
          v-for="measure in system.measures"
          :key="`ev-${system.index}-${part}-${measure.index}`">
          <g
            v-for="placement in eventsOf(measure, part)"
            :key="`${placement.event.id}-${placement.staff}`">
            <!-- 加线（和弦里任一音高需要就画） -->
            <line
              v-for="ledger in ledgersOf(placement)"
              :key="`led-${placement.event.id}-${ledger}`"
              :x1="placement.x - lineGap * 1.15"
              :x2="placement.x + lineGap * 1.15"
              :y1="staffY(placement.staff, ledger, system)"
              :y2="staffY(placement.staff, ledger, system)"
              stroke="#000"
              :stroke-width="lineStroke" />
            <!-- 休止符 -->
            <template v-if="placement.event.kind === 'rest'">
              <path
                :d="restPath(placement, system)"
                fill="#000"
                stroke="none" />
            </template>
            <!-- 音符 -->
            <template v-else>
              <template
                v-for="pitch in placement.pitches"
                :key="`p-${placement.event.id}-${pitch.midi}`">
                <ellipse
                  :cx="placement.x"
                  :cy="staffY(placement.staff, pitch.step, system)"
                  :rx="lineGap * NOTEHEAD_RX_RATIO"
                  :ry="lineGap * NOTEHEAD_RY_RATIO"
                  :fill="
                    symbolOf(placement.event).hollow ? '#fff' : isHighlighted(placement.event.id) ? '#1971c2' : '#000'
                  "
                  :stroke="isHighlighted(placement.event.id) ? '#1971c2' : '#000'"
                  :stroke-width="
                    symbolOf(placement.event).hollow
                      ? lineStroke * HOLLOW_NOTEHEAD_STROKE_RATIO
                      : lineStroke * SOLID_NOTEHEAD_STROKE_RATIO
                  "
                  :transform="`rotate(${NOTEHEAD_TILT_DEG} ${placement.x} ${staffY(placement.staff, pitch.step, system)})`" />
                <!-- 临时记号 -->
                <text
                  v-if="pitch.accidental"
                  :x="placement.x - lineGap * 1.5"
                  :y="staffY(placement.staff, pitch.step, system) + lineGap * 0.55"
                  class="glyph accidental"
                  :font-size="lineGap * 1.75">
                  {{ accidentalGlyph(pitch.accidental) }}
                </text>
              </template>

              <!-- 符干 + 符尾（和弦共用一根符干） -->
              <line
                v-if="stemOf(placement, system).needed"
                :x1="stemOf(placement, system).x"
                :x2="stemOf(placement, system).x"
                :y1="stemOf(placement, system).y1"
                :y2="stemOf(placement, system).y2"
                :stroke="isHighlighted(placement.event.id) ? '#1971c2' : '#000'"
                :stroke-width="lineStroke * 1.2" />
              <path
                v-for="flag in stemOf(placement, system).flags"
                :key="`flag-${placement.event.id}-${flag}`"
                :d="flag"
                fill="none"
                :stroke="isHighlighted(placement.event.id) ? '#1971c2' : '#000'"
                :stroke-width="lineStroke * 1.4" />

              <!-- 附点 -->
              <circle
                v-for="dotIndex in symbolOf(placement.event).dots"
                :key="`dot-${placement.event.id}-${dotIndex}`"
                :cx="placement.x + lineGap * 1.05"
                :cy="
                  staffY(placement.staff, placement.pitches[0]?.step ?? 4, system) -
                  (dotIndex % 2 === 1 ? lineGap * 0.5 : 0)
                "
                :r="lineGap * 0.16"
                fill="#000" />

              <!-- 连音数字（3 / 5 / 7） -->
              <text
                v-if="placement.event.tuplet"
                :x="placement.x"
                :y="staffY(placement.staff, 8, system) - lineGap * 0.85"
                class="glyph tuplet"
                :font-size="lineGap * 1.15"
                text-anchor="middle">
                {{ tupletNumber(placement.event.tuplet) }}
              </text>

              <!-- 装饰音 -->
              <template v-if="placement.event.grace">
                <ellipse
                  v-for="(grace, graceIndex) in placement.event.grace.pitches"
                  :key="`grace-${placement.event.id}-${graceIndex}`"
                  :cx="placement.x - lineGap * (1.9 + graceIndex * 1.15)"
                  :cy="staffY(placement.staff, stepOfMidi(grace.midi, placement), system)"
                  :rx="lineGap * GRACE_NOTEHEAD_RX_RATIO"
                  :ry="lineGap * GRACE_NOTEHEAD_RY_RATIO"
                  fill="#000" />
              </template>

              <!-- 延音线 -->
              <path
                v-if="tiePath(placement, system)"
                :d="tiePath(placement, system)"
                fill="none"
                stroke="#000"
                :stroke-width="lineStroke * 1.2" />
            </template>
          </g>
        </template>
      </g>

      <!-- 连音线（slur）：同一系统内画一条弧，跨系统时在行尾/行首各画半条 -->
      <path
        v-for="(arc, arcIndex) in slurArcs(system)"
        :key="`slur-${system.index}-${arcIndex}`"
        :d="arc"
        fill="none"
        stroke="#000"
        :stroke-width="lineStroke * 1.15" />

      <!-- 力度记号 -->
      <text
        v-for="(dynamic, index) in dynamicsIn(system)"
        :key="`dyn-${system.index}-${index}`"
        :x="dynamic.x"
        :y="dynamic.y"
        class="glyph dynamic"
        :font-size="lineGap * 1.5"
        :text-anchor="dynamic.anchor">
        {{ dynamic.text }}
      </text>
    </g>
  </svg>
</template>

<script lang="ts" setup>
/**
 * 一页乐谱（双谱表）：小节线 / 谱号 / 调号 / 拍号 / 和弦 / 休止 / 附点 /
 * 连音数字 / 加线 / 延音线 / 装饰音 / 力度记号。
 *
 * 所有几何都来自 render/scoreLayout.ts（纯函数、已被单测覆盖），组件只负责
 * 把数字画成 SVG。旧渲染层（staffPaper.vue）继续服务编辑器，两者互不影响。
 */
import trebleClefUrl from '@/assets/images/treble_clef.svg?url';
import bassClefUrl from '@/assets/images/bass_clef.svg?url';
import cClefUrl from '@/assets/images/c_clef.svg?url';
import {
  DEFAULT_LAYOUT,
  betweenStavesDynamicY,
  layoutScore,
  mergeGrandStaffSystems,
  type EventPlacement,
  type GrandStaffSystem,
  type SystemPlacement
} from '@/composables/render/scoreLayout';
import { noteSymbol, type ClefLike, type NoteEvent, type Score, type TupletMark } from '@/composables/scoreModel';
import { clefAnchorLineIndex, clefBox, clefBoxHeight } from '@/composables/render/clefGeometry';
import { glyphKindOf, keySignatureSteps, octaveMarkOf, stepOf } from '@/composables/render/clefMapping';
import {
  GRACE_NOTEHEAD_RX_RATIO,
  GRACE_NOTEHEAD_RY_RATIO,
  HOLLOW_NOTEHEAD_STROKE_RATIO,
  NOTEHEAD_RX_RATIO,
  NOTEHEAD_RY_RATIO,
  NOTEHEAD_TILT_DEG,
  SOLID_NOTEHEAD_STROKE_RATIO
} from '@/composables/render/noteheadGeometry';

const props = defineProps({
  /** 要显示的乐谱。 */
  score: { type: Object as PropType<Score>, required: true },
  /** 从第几个系统开始显示。 */
  fromSystem: { type: Number, default: 0 },
  /** 一页显示几个系统。 */
  systemsPerPage: { type: Number, default: 4 },
  /** 绝对 tick -> 力度记号文本（来自 dynamics.ts）。`part` 决定画在上/下谱表之间还是下方。 */
  dynamics: {
    type: Array as PropType<Array<{ tick: number; text: string; part?: 'up' | 'down' }>>,
    default: () => []
  },
  /** 当前高亮的事件 id。 */
  highlighted: { type: Array as PropType<string[]>, default: () => [] },
  /** 是否显示小节号。 */
  showMeasureNumbers: { type: Boolean, default: true }
});

const { t } = useI18n();

const trebleClef = trebleClefUrl;
const bassClef = bassClefUrl;
const cClef = cClefUrl;

/**
 * 谱号 -> SVG 资源。
 *
 * 四种基谱号都要有自己的字形：以前这里只判断 `clef === 'bass'`，其余一律回退高音
 * 谱号，于是 alto / tenor 会被画成高音谱号（位置还按 C 谱号的锚点算），`clefGeometry`
 * 那边更是直接 `undefined`。现在按 `glyphKindOf` 分发，未知值才回退高音谱号。
 *
 * 8va / 8vb 与基谱号**同形**（只是旁边多一个小 8），所以这里先归一到字形种类。
 */
function clefUrl(clef: ClefLike): string {
  const kind = glyphKindOf(clef);
  if (kind === 'bass') return bassClef;
  if (kind === 'alto' || kind === 'tenor') return cClef;
  return trebleClef;
}

/**
 * 谱号图形高度（= 宽度，正方形 viewBox 不能拉变形）。
 *
 * 尺寸不是拍脑袋的：高音谱号墨迹 7.57 个线间距、低音谱号两圆点间距 1 个线间距、
 * C 谱号墨迹 4.6 个线间距，都由 `clefGeometry` 从原谱 PDF 与 SVG path 反算出来。
 */
function clefSize(clef: ClefLike): number {
  return clefBoxHeight(glyphKindOf(clef), lineGap.value);
}

/** 把谱号**墨迹**左边缘放到 `inkLeftX`，返回 `<image>` 的 x（正方形 viewBox 左侧有空白）。 */
function clefX(clef: ClefLike, inkLeftX: number): number {
  return clefBox(glyphKindOf(clef), lineGap.value, 0, inkLeftX).x;
}

/**
 * 谱号盒子的 y：使锚点精确落在该谱表对应的线上
 * （高音 = 螺旋中心压 G 线、低音 = 两圆点中点压 F 线、C 谱号 = 中臂尖点压 C 线）。
 */
function clefY(clef: ClefLike, staffLines: number[]): number {
  const kind = glyphKindOf(clef);
  const target = staffLines[clefAnchorLineIndex(kind)]!;
  return clefBox(kind, lineGap.value, target, 0).y;
}

/**
 * 八度谱号的小 8 标记（8va 画在谱号上方、8vb 画在下方）。
 *
 * 位置跟着**谱号盒子**走：x 取谱号墨迹右缘再留一点空隙，y 在盒子上/下沿外面半个
 * 线间距，这样无论哪个谱号、哪个锚点都不会和谱号本体或谱线撞上。
 */
function octaveMark(
  clef: ClefLike,
  staffLines: number[],
  inkLeftX: number
): { x: number; y: number; text: string } | null {
  const mark = octaveMarkOf(clef);
  if (!mark) return null;
  const kind = glyphKindOf(clef);
  const box = clefBox(kind, lineGap.value, staffLines[clefAnchorLineIndex(kind)]!, inkLeftX);
  const up = mark === '8va';
  return {
    x: box.inkRight + lineGap.value * 0.15,
    y: up ? box.inkTop - lineGap.value * 0.35 : box.inkBottom + lineGap.value * 1.05,
    text: '8'
  };
}

/**
 * 行首两个谱号的小 8 标记（没有八度偏移就不产出）。
 *
 * 模板里不能写 TS 的非空断言，所以这里统一返回数组：`v-for` 天然跳过空数组。
 */
function octaveMarksOf(system: Pick<SystemPlacement, 'staffLines' | 'clefSpecs'>): Array<{
  x: number;
  y: number;
  text: string;
}> {
  const out: Array<{ x: number; y: number; text: string }> = [];
  for (const staff of ['upper', 'lower'] as const) {
    const mark = octaveMark(
      system.clefSpecs[staff],
      system.staffLines[staff],
      headerWidth.value + lineGap.value * 0.75
    );
    if (mark) out.push(mark);
  }
  return out;
}

/** 小节内换谱号图形的小 8 标记（跟着该图形的 x 走）。 */
function octaveMarksOfGlyph(
  glyph: { clefSpec: ClefLike; x: number; staff?: number },
  system: Pick<SystemPlacement, 'staffLines'>
): Array<{ x: number; y: number; text: string }> {
  const lines = system.staffLines[glyph.staff === 1 ? 'lower' : 'upper'];
  const mark = octaveMark(glyph.clefSpec, lines, glyph.x);
  return mark ? [mark] : [];
}

const layout = computed(() => layoutScore(props.score, DEFAULT_LAYOUT));
const lineGap = computed(() => DEFAULT_LAYOUT.lineGap);
const lineStroke = computed(() => DEFAULT_LAYOUT.lineGap / 12);
const headerWidth = computed(() => DEFAULT_LAYOUT.headerWidth);
const marginRight = computed(() => 12);
const width = computed(() => DEFAULT_LAYOUT.systemWidth);
/**
 * 取这一页的系统，并把上下两个声部的事件合并到同一批小节框里。
 *
 * layoutScore 会为每个声部各算一次排版（几何完全一致，因为小节长度相同），
 * 渲染时只需要一份几何 + 两份事件，否则下谱表的音符根本不会被画出来。
 * 合并（含「行首谱号各取一个声部」）由 scoreLayout 的 mergeGrandStaffSystems
 * 负责，这样纯逻辑能直接被 Node 测试覆盖。
 */
const systems = computed<GrandStaffSystem[]>(() => {
  const from = props.fromSystem;
  const to = from + props.systemsPerPage;
  return mergeGrandStaffSystems(layout.value.systems.up.slice(from, to), layout.value.systems.down.slice(from, to));
});
/**
 * 页顶留白：**所有页**都按标题区的高度预留，保证翻页时首行谱表落在同一基线上。
 *
 * 曾经非首页只留 `lineGap`，导致第 2 页起整页上移 10 个线间距（首条谱线从 108
 * 掉到 18），viewBox 也随之变矮、`meet` 缩放变大，翻页时谱面既上跳又放大。
 * 首页本来就从 11 个线间距开始，保持该值不变即不改变首页；标题文字只画在首页，
 * 后续页只是留出同样的空白。
 */
const topOffset = computed(() => lineGap.value * 11);
const height = computed(() => systems.value.length * layout.value.systemHeight + lineGap.value * 3 + topOffset.value);
/** 标题区只在第一页（从第 0 行开始）画。 */
const showTitle = computed(() => props.fromSystem === 0);
/**
 * 本页第一个系统的全局基线 Y。排版里每个系统的 y 是全局累计的（系统 28 → 28×H），
 * 而本页只 slice 出 4 个系统；若不减掉这个基线，非首页系统会带着全局 Y 落到 viewBox 之外，
 * 造成整页白屏。首页 fromSystem=0、baseY=0，位移退化为原来的 topOffset，不受影响。
 */
const baseY = computed(() => systems.value[0]?.y ?? 0);

/**
 * 标题区的两个起始文字：乐章名（`piece`，原谱写作 "Rondo"）与速度记号（"Allegro"）。
 *
 * `Allegro` 在 `.ly` 里是附在第一小节上的 `\markup \bold "Allegro"`，导入后落在
 * `dynamics.marks` 的 `kind: 'text'` 里；标题区把它提到第一行上方显示（与原谱一致），
 * 谱面上就不再重复画一遍（见 `dynamicsIn`）。
 */
const movementLabel = computed(() => (props.score.piece ? props.score.piece.toUpperCase() : ''));
const tempoLabel = computed(() => {
  const words = props.dynamics.filter(mark => /^[A-Z][a-z]+$/.test(mark.text.trim()));
  return words[0]?.text.trim() ?? '';
});
const ariaLabel = computed(() => t('scorePage.aria', { from: props.fromSystem + 1 }));

/** 小节号 -> 起始 tick（用于定位力度记号）。 */
const measureStarts = computed<number[]>(() => {
  const starts: number[] = [];
  let tick = 0;
  for (const measure of props.score.parts[0]?.measures ?? []) {
    starts.push(tick);
    tick += measure.lengthTicks;
  }
  return starts;
});

/** 取某小节里某个声部的事件（staff 0 = 上谱表，1 = 下谱表）。 */
function eventsOf(measure: { events: EventPlacement[] }, staff: number): EventPlacement[] {
  return measure.events.filter(placement => placement.staff === staff);
}

/** 一个事件需要的全部加线（和弦取并集，避免同一位置重复画）。 */
function ledgersOf(placement: EventPlacement): number[] {
  const steps = new Set<number>();
  for (const pitch of placement.pitches) for (const step of pitch.ledgers) steps.add(step);
  return [...steps].sort((a, b) => a - b);
}

/** 全音阶步进 -> 系统内的 y 坐标。 */
function staffY(staff: number, step: number, system: SystemPlacement): number {
  const top = system.staffLines[staff === 0 ? 'upper' : 'lower'][0]!;
  return top + (8 - step) * (lineGap.value / 2);
}

/** 事件 id -> 它所在的符杠组（渲染符干时要延伸到杠上）。 */
const beamIndex = computed(() => {
  const map = new Map<
    string,
    { beam: import('@/composables/render/scoreLayout').BeamPlacement; system: SystemPlacement }
  >();
  for (const system of systems.value) {
    for (const measure of system.measures) {
      for (const beam of measure.beams) {
        for (const item of beam.events) map.set(item.eventId, { beam, system });
      }
    }
  }
  return map;
});

/**
 * 符杠线段：主杠横跨整组，第二根杠只覆盖组内的十六分音符。
 * 坐标用「符干尖端」而不是符头中心，视觉上才像连在一起。
 */
function beamSegments(
  measure: { beams: Array<import('@/composables/render/scoreLayout').BeamPlacement> },
  system: SystemPlacement
): Array<{ x1: number; x2: number; y: number; primary: boolean }> {
  const out: Array<{ x1: number; x2: number; y: number; primary: boolean }> = [];
  for (const beam of measure.beams) {
    if (beam.events.length < 2) continue;
    const stemX = (x: number): number => x + (beam.direction === 'up' ? lineGap.value * 0.6 : -lineGap.value * 0.6);
    const y = staffY(beam.staff, beam.step, system);
    const xs = beam.events.map(item => stemX(item.x));
    out.push({ x1: Math.min(...xs), x2: Math.max(...xs), y, primary: true });
    for (let index = 1; index < beam.flags; index += 1) {
      const inner = beam.events.filter(item => item.flags > index);
      if (!inner.length) continue;
      const innerXs = inner.map(item => stemX(item.x));
      out.push({
        x1: Math.min(...innerXs),
        x2: Math.max(...innerXs),
        y: y + (beam.direction === 'up' ? lineGap.value * 0.75 * index : -lineGap.value * 0.75 * index),
        primary: false
      });
    }
  }
  return out;
}

/**
 * 音高 -> 步进（装饰音用）。
 *
 * 必须用**这个事件自己的有效谱号**（`placement.clefSpec`）：以前这里取的是
 * `layout.clefs.up/down`（声部**初始**谱号），小节中途换谱号之后，装饰音的符头会
 * 按旧谱号定位，和主音符错开若干线/间。8va/8vb 也在 `clefSpec` 里，同样不会再错。
 */
function stepOfMidi(midi: number, placement: EventPlacement): number {
  const fifths = props.score.parts[placement.staff === 0 ? 0 : 1]?.measures[0]?.keySignature ?? 0;
  return stepOf(midi, placement.clefSpec, fifths);
}

/** 时值 -> 符头 / 符尾信息。 */
function symbolOf(event: NoteEvent) {
  return noteSymbol(event.duration, event.tuplet);
}

/** 临时记号 -> 字符。 */
function accidentalGlyph(accidental: string): string {
  switch (accidental) {
    case 'flat':
      return '♭';
    case 'sharp':
      return '♯';
    case 'double-flat':
      return '𝄫';
    case 'double-sharp':
      return '𝄪';
    default:
      return '♮';
  }
}

/** 连音数字。 */
function tupletNumber(tuplet: TupletMark): string {
  return tuplet.num === 2 ? '3' : String(tuplet.den);
}

/**
 * 调号：按**本系统实际生效的谱号**在正确的线/间上排列升降号。
 *
 * 位置表的唯一来源是 `clefMapping.keySignatureSteps()`：
 *  - treble / bass 用与原谱 PDF 对位校准过的固定表（改动会直接破坏可见谱面）；
 *  - alto / tenor 由 treble 表按「底线差」整体平移得到（与 `stepOf` 同一套全音阶表）；
 *  - 8va / 8vb 再整体减 / 加 7 个步进，方向与 `stepOf` 的八度偏移一致。
 */
function keySignatureGlyphs(system: SystemPlacement): Array<{ y: number; column: number; char: string }> {
  const fifths = system.keySignature;
  if (fifths === 0) return [];
  const count = Math.min(7, Math.abs(fifths));
  const char = fifths > 0 ? '♯' : '♭';
  const out: Array<{ y: number; column: number; char: string }> = [];
  for (let staff = 0; staff < 2; staff += 1) {
    // 换谱号后行首的调号必须按本系统实际的谱号排位置（低音谱号的高音谱表是真实存在的）
    const clef = staff === 0 ? system.clefSpecs.upper : system.clefSpecs.lower;
    const steps = keySignatureSteps(clef, fifths, count);
    for (let index = 0; index < steps.length; index += 1) {
      out.push({
        y: staffY(staff, steps[index]!, system) + lineGap.value * 0.72,
        column: index,
        char
      });
    }
  }
  return out;
}

/** 符干与符尾（方向在排版阶段按音高/声部算好；被连杠的音符不画符尾，符干伸到杠上）。 */
function stemOf(placement: EventPlacement, system: SystemPlacement) {
  const symbol = symbolOf(placement.event);
  if (symbol.name === 'whole') return { needed: false, x: 0, y1: 0, y2: 0, flags: [] as string[] };
  const steps = placement.pitches.map(pitch => pitch.step);
  const highest = steps.length ? Math.max(...steps) : 4;
  const lowest = steps.length ? Math.min(...steps) : 4;
  const beamed = beamIndex.value.get(placement.event.id);
  // 连杠组用组内统一方向，其余用排版阶段按音高/声部判定的方向
  const down = beamed ? beamed.beam.direction === 'down' : placement.stem === 'down';
  const x = placement.x + (down ? -lineGap.value * 0.6 : lineGap.value * 0.6);
  const stemLength = lineGap.value * 3.2;
  const anchorStep = down ? highest : lowest;
  const y1 = staffY(placement.staff, anchorStep, system);
  // 连杠时符干必须够到杠所在的位置
  const y2 = beamed ? staffY(placement.staff, beamed.beam.step, system) : down ? y1 + stemLength : y1 - stemLength;
  const flags: string[] = [];
  if (!beamed) {
    for (let index = 0; index < symbol.flags; index += 1) {
      const offset = index * lineGap.value * 0.62;
      const tipY = down ? y2 + offset : y2 - offset;
      const direction = down ? 1 : -1;
      flags.push(
        `M ${x} ${tipY} C ${x + lineGap.value * direction * 0.9} ${tipY + lineGap.value * direction * 0.5}, ${x + lineGap.value * direction * 0.8} ${tipY + lineGap.value * direction * 1.5}, ${x + lineGap.value * direction * 0.15} ${tipY + lineGap.value * direction * 1.7}`
      );
    }
  }
  return { needed: true, x, y1, y2, flags };
}

/** 休止符图形。 */
function restPath(placement: EventPlacement, system: SystemPlacement): string {
  const symbol = symbolOf(placement.event);
  const x = placement.x - lineGap.value * 0.5;
  const midY = staffY(placement.staff, 4, system);
  if (symbol.name === 'whole' || symbol.name === 'half') {
    // 全休止挂在第 4 线下方，二分休止坐在第 3 线上
    const y =
      symbol.name === 'whole'
        ? staffY(placement.staff, 6, system)
        : staffY(placement.staff, 4, system) - lineGap.value * 0.42;
    return `M ${x} ${y} L ${x + lineGap.value} ${y} L ${x + lineGap.value} ${y + lineGap.value * 0.42} L ${x} ${y + lineGap.value * 0.42} Z`;
  }
  // 四分 / 八分 / 十六分：用折线画一个小小的「闪电」
  const height = lineGap.value * 2;
  const top = midY - height * 0.55;
  return `M ${x + lineGap.value * 0.55} ${top} L ${x + lineGap.value * 0.1} ${top + height * 0.45} L ${x + lineGap.value * 0.6} ${top + height * 0.55} L ${x + lineGap.value * 0.15} ${top + height} L ${x + lineGap.value * 0.62} ${top + height * 0.62} L ${x + lineGap.value * 0.25} ${top + height * 0.5} L ${x + lineGap.value * 0.7} ${top} Z`;
}

/** 延音线：连到下一个同音高事件的弧线。 */
function tiePath(placement: EventPlacement, system: SystemPlacement): string | null {
  const tied = placement.pitches.find(pitch => pitch.tieToNext);
  if (!tied) return null;
  const nextX = findNextX(placement, system);
  if (nextX === null) return null;
  const y = staffY(placement.staff, tied.step, system) + (tied.step < 4 ? lineGap.value * 0.9 : -lineGap.value * 0.9);
  const direction = tied.step < 4 ? 1 : -1;
  const x1 = placement.x + lineGap.value * 0.75;
  const x2 = nextX - lineGap.value * 0.75;
  const control = y + direction * lineGap.value * 0.9;
  return `M ${x1} ${y} Q ${(x1 + x2) / 2} ${control} ${x2} ${y}`;
}

/**
 * 找到延音线真正要连到的那个音的 x。
 *
 * 只认「同声部、同音高」的下一个音符：早先的实现直接取同声部的下一个事件，
 * 结果延音线会拉到一个完全不同的音上（甚至隔着两拍），谱面上就成了一条
 * 莫名其妙的横线。finder 找不到（延音线跨到下一行）时退回小节末尾，画半条线。
 */
function findNextX(placement: EventPlacement, system: SystemPlacement): number | null {
  const tiedMidi = placement.pitches.filter(pitch => pitch.tieToNext).map(pitch => pitch.midi);
  const flat = system.measures.flatMap(measure =>
    measure.events.filter(item => item.voice === placement.voice && item.staff === placement.staff)
  );
  const index = flat.findIndex(item => item.event.id === placement.event.id);
  if (index >= 0) {
    for (let i = index + 1; i < flat.length; i += 1) {
      const next = flat[i]!;
      if (next.event.kind !== 'note') continue;
      if (next.pitches.some(pitch => tiedMidi.includes(pitch.midi))) return next.x;
    }
  }
  const measure = system.measures.find(item => item.events.includes(placement));
  return measure ? measure.barlineX : null;
}

/**
 * 连音线（slur）配对：按时间顺序用栈把 slurStart / slurEnd 连起来。
 *
 * 数据里只存「这个音开始/结束一条连音线」（与 `.ly` 的 `(` `)` 对应），
 * 这里配成对，再折算成每个系统内的二次贝塞尔弧线；跨系统的连音线在行尾 /
 * 行首各画半条（原谱也是这样处理的）。
 */
const slurPaths = computed<Record<number, string[]>>(() => {
  interface Node {
    onset: number;
    x: number;
    staff: number;
    step: number;
    voice: number;
    system: number;
    start: boolean;
    end: boolean;
  }
  const nodes: Node[] = [];
  for (const system of systems.value) {
    for (const measure of system.measures) {
      for (const placement of measure.events) {
        const start = placement.event.slurStart === true;
        const end = placement.event.slurEnd === true;
        if (!start && !end) continue;
        const step = placement.pitches.length ? Math.max(...placement.pitches.map(pitch => pitch.step)) : 4;
        nodes.push({
          onset: placement.event.onset,
          x: placement.x,
          staff: placement.staff,
          step,
          voice: placement.voice,
          system: system.index,
          start,
          end
        });
      }
    }
  }
  nodes.sort((a, b) => a.onset - b.onset || a.voice - b.voice || a.x - b.x);

  const out: Record<number, string[]> = {};
  const push = (system: number, path: string): void => {
    (out[system] ??= []).push(path);
  };
  const stack: Node[] = [];
  for (const node of nodes) {
    if (node.start) {
      stack.push(node);
      continue;
    }
    const open = stack.pop();
    if (!open) continue;
    const above = open.voice === 0;
    const yOf = (n: Node): number | undefined => {
      const system = systems.value.find(item => item.index === n.system);
      if (!system) return undefined;
      const lines = system.staffLines[n.staff === 0 ? 'upper' : 'lower'];
      const top = lines[0];
      if (top === undefined) return undefined;
      const base = top + (8 - n.step) * (lineGap.value / 2);
      return base + (above ? -lineGap.value * 1.25 : lineGap.value * 1.25);
    };
    const y1 = yOf(open);
    const y2 = yOf(node);
    if (y1 === undefined || y2 === undefined) continue;
    const lift = lineGap.value * (above ? 1.5 : -1.5);
    if (open.system === node.system) {
      const x1 = open.x + lineGap.value * 0.7;
      const x2 = node.x - lineGap.value * 0.7;
      if (x2 <= x1) continue;
      push(open.system, `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 + lift} ${x2} ${y2}`);
    } else {
      const right = width.value - marginRight.value;
      push(
        open.system,
        `M ${open.x + lineGap.value * 0.7} ${y1} Q ${(open.x + right) / 2} ${y1 + lift} ${right - 2} ${y1 + lift * 0.4}`
      );
      const left = headerWidth.value + 4;
      push(
        node.system,
        `M ${left} ${y2 + lift * 0.4} Q ${(left + node.x) / 2} ${y2 + lift} ${node.x - lineGap.value * 0.7} ${y2}`
      );
    }
  }
  return out;
});

/** 某个系统里要画的连音线路径。 */
function slurArcs(system: SystemPlacement): string[] {
  return slurPaths.value[system.index] ?? [];
}

/** 系统里的力度记号（按 tick 定位到 x；上声部的记号画在两谱表之间，下声部画在下方）。 */
function dynamicsIn(system: SystemPlacement): Array<{ x: number; y: number; text: string; anchor: string }> {
  const starts = measureStarts.value;
  const measures = props.score.parts[0]?.measures ?? [];
  const out: Array<{ x: number; y: number; text: string; anchor: string }> = [];
  for (const mark of props.dynamics) {
    // 速度文字（Allegro）已经提到标题区显示，谱面上不再重复画一遍
    if (tempoLabel.value && mark.text.trim() === tempoLabel.value) continue;
    for (const measure of system.measures) {
      const start = starts[measure.index] ?? 0;
      const length = measures[measure.index]?.lengthTicks ?? 1;
      if (mark.tick < start || mark.tick >= start + length) continue;
      const ratio = (mark.tick - start) / length;
      const betweenStaves = mark.part === 'up' || mark.part === undefined;
      const x = measure.x + DEFAULT_LAYOUT.measurePadding + ratio * (measure.width - DEFAULT_LAYOUT.measurePadding * 2);
      out.push({
        x,
        // 上声部的文字贴上谱表下方，并按附近音符头自动下移避让；下声部保持在低音谱表下方
        y: betweenStaves
          ? betweenStavesDynamicY(measure, system, x, mark.text, lineGap.value)
          : system.staffLines.lower[4] + lineGap.value * 2.2,
        text: mark.text,
        anchor: 'middle'
      });
      break;
    }
  }
  return out;
}

/** 大括号（双谱表左侧的连谱号）。 */
function bracePath(system: SystemPlacement): string {
  const x = headerWidth.value - lineGap.value * 0.9;
  const top = system.staffLines.upper[0]!;
  const bottom = system.staffLines.lower[4]!;
  const middle = (top + bottom) / 2;
  const bulge = lineGap.value * 0.6;
  return `M ${x} ${top} C ${x - bulge} ${top + lineGap.value}, ${x - bulge} ${middle - lineGap.value}, ${x} ${middle} C ${x - bulge} ${middle + lineGap.value}, ${x - bulge} ${bottom - lineGap.value}, ${x} ${bottom}`;
}

/**
 * 高亮事件 id 的 Set 视图：`highlighted` 每个 tick 都可能变化（播放时同时发声的音
 * 是多个），逐音符 `includes()` 是 O(n)；用 Set 把每次查询降到 O(1)。
 */
const highlightedSet = computed(() => new Set(props.highlighted));

/** 是否高亮（当前播放位置）。 */
function isHighlighted(eventId: string): boolean {
  return highlightedSet.value.has(eventId);
}

/** 测试 / 调试用：把排版结果暴露出来。 */
defineExpose({ layout, systems, width, height });
</script>

<style lang="scss" scoped>
.score-page {
  width: 100%;
  height: auto;
  background: #fff;
  display: block;

  .glyph {
    font-family: 'Bravura', 'Segoe UI Symbol', 'DejaVu Serif', serif;
    fill: #000;
    user-select: none;
  }

  .measure-number {
    fill: #888;
    font-family: 'Segoe UI', sans-serif;
    user-select: none;
  }

  .title,
  .piece,
  .tempo-word {
    font-family: 'Times New Roman', serif;
    fill: #000;
    user-select: none;
  }

  .title {
    font-weight: 600;
  }

  .piece,
  .tempo-word {
    font-weight: 700;
    letter-spacing: 0.08em;
  }

  .time {
    font-weight: 600;
    text-anchor: middle;
  }

  .dynamic {
    font-style: italic;
    font-family: 'Times New Roman', serif;
  }

  .tuplet {
    font-style: italic;
  }
}
</style>
