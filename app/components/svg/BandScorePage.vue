<template>
  <svg
    class="band-score-page"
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
        :y="lineGap * 3.4"
        text-anchor="middle"
        :font-size="lineGap * 2.6"
        class="title">
        {{ bandScore.title }}
      </text>
      <text
        v-if="bandScore.subtitle"
        :x="width / 2"
        :y="lineGap * 5.6"
        text-anchor="middle"
        :font-size="lineGap * 1.35">
        {{ bandScore.subtitle }}
      </text>
      <text
        v-if="bandScore.composer"
        :x="width - marginRight"
        :y="lineGap * 7.2"
        text-anchor="end"
        :font-size="lineGap * 1.35">
        {{ bandScore.composer }}
      </text>
    </g>

    <g
      v-for="system in systems"
      :key="`sys-${system.index}`"
      :transform="`translate(0 ${pageOffsetY})`">
      <!-- 五线谱：N 行谱表（下标 = 全局谱表号） -->
      <template
        v-for="(lines, staff) in system.staves"
        :key="`staff-${system.index}-${staff}`">
        <line
          v-for="y in lines"
          :key="`line-${system.index}-${staff}-${y}`"
          :x1="headerWidth"
          :x2="width - marginRight"
          :y1="y"
          :y2="y"
          stroke="#000"
          :stroke-width="lineStroke" />
        <!-- 行首竖线（每张谱表左端） -->
        <line
          :x1="headerWidth"
          :x2="headerWidth"
          :y1="lines[0]!"
          :y2="lines[4]!"
          stroke="#000"
          :stroke-width="lineStroke * 1.4" />
      </template>

      <!-- 系统左侧方括号：把本系统的所有乐器谱表框在一起 -->
      <path
        :d="bracketPath(system)"
        fill="none"
        stroke="#000"
        :stroke-width="lineStroke * 1.6" />

      <!-- 花括号：只在两谱表以上的乐器（键盘类）上画 -->
      <template
        v-for="group in system.groups.filter(item => item.brace)"
        :key="`brace-${system.index}-${group.partId}`">
        <path
          :d="bracePath(system, group)"
          fill="none"
          stroke="#000"
          :stroke-width="lineStroke * 1.4" />
      </template>

      <!-- 乐器名（总谱惯例：写在谱表左侧的边距里） -->
      <text
        v-for="info in system.staffInfo"
        :key="`name-${system.index}-${info.globalStaff}`"
        :x="headerWidth - lineGap * 2.2"
        :y="midLineY(system, info.globalStaff)"
        text-anchor="end"
        dominant-baseline="middle"
        :font-size="lineGap * 1.15"
        class="instrument-name">
        {{ instrumentName(system, info.globalStaff) }}
      </text>

      <!-- 行首谱号 / 调号 / 拍号（总谱惯例：每张谱表都画） -->
      <template
        v-for="(clef, staff) in system.clefs"
        :key="`clef-${system.index}-${staff}`">
        <template v-if="glyphKindOf(clef) === 'percussion'">
          <line
            v-for="(bar, index) in percussionClefBars(system, staff)"
            :key="`perc-${system.index}-${staff}-${index}`"
            :x1="bar.x1"
            :x2="bar.x2"
            :y1="bar.y1"
            :y2="bar.y2"
            stroke="#000"
            :stroke-width="lineGap * 0.32"
            stroke-linecap="butt" />
        </template>
        <image
          v-else
          :href="clefUrl(clef)"
          :x="clefBox(system, staff).x"
          :y="clefBox(system, staff).y"
          :width="clefBox(system, staff).width"
          :height="clefBox(system, staff).height"
          preserveAspectRatio="none" />

        <!-- 调号 -->
        <text
          v-for="glyph in keySignatureGlyphs(system, staff)"
          :key="`key-${system.index}-${staff}-${glyph.step}`"
          :x="glyph.x"
          :y="stepY(system, staff, glyph.step)"
          text-anchor="middle"
          dominant-baseline="middle"
          :font-size="lineGap * 1.9">
          {{ glyph.char }}
        </text>

        <!-- 拍号 -->
        <template v-if="system.showsTimeSignature">
          <text
            :x="timeSignatureX"
            :y="system.staves[staff]![1]!"
            text-anchor="middle"
            dominant-baseline="middle"
            :font-size="lineGap * 1.85">
            {{ system.timeSignature.num }}
          </text>
          <text
            :x="timeSignatureX"
            :y="system.staves[staff]![3]!"
            text-anchor="middle"
            dominant-baseline="middle"
            :font-size="lineGap * 1.85">
            {{ system.timeSignature.den }}
          </text>
        </template>
      </template>

      <!-- 小节 -->
      <template
        v-for="measure in system.measures"
        :key="`measure-${system.index}-${measure.index}`">
        <!-- 小节线（每张谱表各一段，但 x 完全相同 = 纵向对齐） -->
        <line
          v-for="(lines, staff) in system.staves"
          :key="`bar-${system.index}-${measure.index}-${staff}`"
          :x1="measure.barlineX"
          :x2="measure.barlineX"
          :y1="lines[0]!"
          :y2="lines[4]!"
          stroke="#000"
          :stroke-width="measure.barlineRight === 'final' ? lineStroke * 2.4 : lineStroke" />

        <!-- 小节号：写在最上面一张谱表的上方 -->
        <text
          v-if="measure.index % 4 === 0"
          :x="measure.numberX"
          :y="system.staves[0]![0]! - lineGap * 0.6"
          :font-size="lineGap * 1.05">
          {{ measure.index + 1 }}
        </text>

        <!-- 整小节无声的谱表：全休止符（挂在第四线下方） -->
        <rect
          v-for="staff in measure.restStaves"
          :key="`rest-${system.index}-${measure.index}-${staff}`"
          :x="measure.x + measure.width / 2 - lineGap * 0.7"
          :y="system.staves[staff]![1]!"
          :width="lineGap * 1.4"
          :height="lineGap * 0.45"
          fill="#000" />

        <!-- 音符 -->
        <template
          v-for="(staffMeasure, staff) in measure.staves"
          :key="`events-${system.index}-${measure.index}-${staff}`">
          <g
            v-for="event in staffMeasure.events"
            :key="event.event.id">
            <!-- 加线 -->
            <line
              v-for="ledger in event.pitches.flatMap(pitch => pitch.ledgers)"
              :key="`ledger-${event.event.id}-${ledger}`"
              :x1="event.x - lineGap * 0.95"
              :x2="event.x + lineGap * 0.95"
              :y1="stepY(system, staff, ledger)"
              :y2="stepY(system, staff, ledger)"
              stroke="#000"
              :stroke-width="lineStroke * 1.3" />

            <!-- 符干 -->
            <line
              v-if="hasStem(event)"
              :x1="stemX(event)"
              :x2="stemX(event)"
              :y1="stemRange(event, system, staff).y0"
              :y2="stemRange(event, system, staff).y1"
              stroke="#000"
              :stroke-width="lineStroke * 1.2" />

            <!-- 符头：鼓实心、镲 × -->
            <template
              v-for="(pitch, pitchIndex) in event.pitches"
              :key="`pitch-${event.event.id}-${pitchIndex}`">
              <g v-if="pitch.head === 'x'">
                <line
                  :x1="event.x - lineGap * 0.5"
                  :x2="event.x + lineGap * 0.5"
                  :y1="stepY(system, staff, pitch.step) - lineGap * 0.5"
                  :y2="stepY(system, staff, pitch.step) + lineGap * 0.5"
                  stroke="#000"
                  :stroke-width="lineStroke * 1.6" />
                <line
                  :x1="event.x - lineGap * 0.5"
                  :x2="event.x + lineGap * 0.5"
                  :y1="stepY(system, staff, pitch.step) + lineGap * 0.5"
                  :y2="stepY(system, staff, pitch.step) - lineGap * 0.5"
                  stroke="#000"
                  :stroke-width="lineStroke * 1.6" />
              </g>
              <ellipse
                v-else
                :cx="event.x"
                :cy="stepY(system, staff, pitch.step)"
                :rx="lineGap * 0.62"
                :ry="lineGap * 0.45"
                :fill="hollowOf(event) ? '#fff' : '#000'"
                stroke="#000"
                :stroke-width="lineStroke" />
              <!-- 临时记号 -->
              <text
                v-if="pitch.accidental"
                :x="event.x - lineGap * 1.4"
                :y="stepY(system, staff, pitch.step)"
                text-anchor="middle"
                dominant-baseline="middle"
                :font-size="lineGap * 1.6">
                {{ accidentalGlyph(pitch.accidental) }}
              </text>
            </template>
          </g>

          <!-- 符杠 -->
          <line
            v-for="beam in staffMeasure.beams.flatMap(item => beamSegments(item, staff, system))"
            :key="beam.key"
            :x1="beam.x1"
            :x2="beam.x2"
            :y1="beam.y"
            :y2="beam.y"
            stroke="#000"
            :stroke-width="lineStroke * 2.2" />
        </template>
      </template>
    </g>
  </svg>
</template>

<script lang="ts" setup>
/**
 * 乐队总谱渲染：N 行谱表 + 方括号 / 花括号 + 打击谱号 + 鼓件符头。
 *
 * 只负责把 `layoutBandScore()` 算好的坐标画成 SVG（与 `ScorePage.vue` 同一分工）。
 * 记谱规范里"画在哪儿"的部分全部在排版层：
 *  - 乐器顺序、括号、谱号、移调、鼓件位置/符头都来自 `BandLayout`；
 *  - 本组件不自己判断"该不该画花括号"或"鼓画在哪个间"，只按 layout 给的标记画。
 */
import { computed, type PropType } from 'vue';
import trebleClefUrl from '@/assets/images/treble_clef.svg?url';
import bassClefUrl from '@/assets/images/bass_clef.svg?url';
import cClefUrl from '@/assets/images/c_clef.svg?url';
import { useI18n } from 'vue-i18n';
import {
  DEFAULT_BAND_LAYOUT,
  layoutBandScore,
  type BandEventPlacement,
  type BandLayoutOptions,
  type BandSystemGroup,
  type BandSystemPlacement,
  type BeamPlacement
} from '@/composables/render/scoreLayout';
import { noteSymbol, type BandScore, type BandShowMode, type ClefLike } from '@/composables/scoreModel';
import { clefAnchorLineIndex, clefBox as clefGlyphBox } from '@/composables/render/clefGeometry';
import { glyphKindOf, keySignatureSteps, toClefSpec } from '@/composables/render/clefMapping';

const props = defineProps({
  /** 要画的总谱。 */
  bandScore: {
    type: Object as PropType<BandScore>,
    required: true
  },
  /** 显示模式：concert（实际音高）/ transposed（记谱音高）。 */
  mode: {
    type: String as PropType<BandShowMode>,
    default: 'concert'
  },
  /** 从第几个系统开始（分页）。 */
  fromSystem: {
    type: Number,
    default: 0
  },
  /** 每页几个系统。 */
  systemsPerPage: {
    type: Number,
    default: 3
  },
  /** 覆盖排版参数（一般不传）。 */
  layoutOptions: {
    type: Object as PropType<Partial<BandLayoutOptions> | null>,
    default: null
  }
});

const { t } = useI18n();

const options = computed<BandLayoutOptions>(() => ({
  ...DEFAULT_BAND_LAYOUT,
  ...(props.layoutOptions ?? {}),
  mode: props.mode
}));
const layout = computed(() => layoutBandScore(props.bandScore, options.value));
const lineGap = computed(() => options.value.lineGap);
const lineStroke = computed(() => options.value.lineGap / 12);
const headerWidth = computed(() => options.value.headerWidth);
const marginRight = computed(() => 12);
const width = computed(() => layout.value.width);
const systems = computed(() =>
  layout.value.systems.slice(props.fromSystem, props.fromSystem + Math.max(1, props.systemsPerPage))
);
/** 全曲系统数：页面用它判断「还有没有下一页」，避免翻出空白页。 */
const systemCount = computed(() => layout.value.systems.length);
defineExpose({ systemCount });
const topOffset = computed(() => (props.fromSystem === 0 ? lineGap.value * 11 : lineGap.value * 2));
/**
 * 本页整体的纵向平移。
 *
 * 排版层的 `system.y` 是全曲绝对坐标（第 N 个系统 = N × systemHeight），分页后
 * 第 2 页的第一个系统 y 早已远大于本页高度；这里以「本页第一个系统」为基准
 * 平移到 `topOffset`，页内的系统间距保持不变。
 */
const pageOffsetY = computed(() => topOffset.value - (systems.value[0]?.y ?? 0));
const height = computed(() => systems.value.length * layout.value.systemHeight + topOffset.value + lineGap.value * 3);
const showTitle = computed(() => props.fromSystem === 0);
const ariaLabel = computed(() => t('band.aria', { count: layout.value.staffCount }));

/** 行首调号之后的位置（拍号写在这里）。 */
const timeSignatureX = computed(() => headerWidth.value + lineGap.value * 8.1);

function clefUrl(clef: ClefLike): string {
  const kind = glyphKindOf(clef);
  if (kind === 'treble') return trebleClefUrl;
  if (kind === 'bass') return bassClefUrl;
  return cClefUrl;
}

/** 行首谱号盒子（锚点线由谱号几何决定，与钢琴谱同一套规则）。 */
function clefBox(system: BandSystemPlacement, staff: number) {
  const spec = toClefSpec(system.clefs[staff]);
  const kind = glyphKindOf(spec);
  const lines = system.staves[staff]!;
  return clefGlyphBox(kind, lineGap.value, lines[clefAnchorLineIndex(kind)]!, headerWidth.value + lineGap.value * 0.75);
}

/** 打击谱号：两条实心斜线（中性谱号），锚点在中线。 */
function percussionClefBars(system: BandSystemPlacement, staff: number) {
  const lines = system.staves[staff]!;
  const center = lines[2]!;
  const top = center - lineGap.value * 1;
  const bottom = center + lineGap.value * 1;
  const x = headerWidth.value + lineGap.value * 1.1;
  const slant = lineGap.value * 0.18;
  return [
    { x1: x, x2: x - slant, y1: top, y2: bottom },
    { x1: x + lineGap.value * 0.62, x2: x + lineGap.value * 0.62 - slant, y1: top, y2: bottom }
  ];
}

/** 调号：按该谱表的谱号取线/间位置（打击谱没有调号）。 */
function keySignatureGlyphs(system: BandSystemPlacement, staff: number) {
  const fifths = system.keySignature;
  const count = Math.min(3, Math.abs(fifths));
  if (fifths === 0 || count === 0) return [];
  const steps = keySignatureSteps(system.clefs[staff], fifths, count);
  return steps.map((step, index) => ({
    step,
    char: fifths > 0 ? '♯' : '♭',
    x: headerWidth.value + lineGap.value * (4.2 + index * 0.97)
  }));
}

/** 全音阶步进 -> y（0 = 最下面一条线，8 = 最上面一条线）。 */
function stepY(system: BandSystemPlacement, staff: number, step: number): number {
  const lines = system.staves[staff]!;
  return lines[0]! + (8 - step) * (lineGap.value / 2);
}

/** 谱表中线 y（乐器名对齐中点）。 */
function midLineY(system: BandSystemPlacement, staff: number): number {
  const lines = system.staves[staff]!;
  return (lines[0]! + lines[4]!) / 2;
}

/** 乐器名：按 i18n key 解析（`InstrumentSpec.name` 存的是 key，不是文案）。 */
function instrumentName(system: BandSystemPlacement, staff: number): string {
  const group = system.groups.find(item => staff >= item.firstStaff && staff <= item.lastStaff);
  return group ? t(group.instrument.name) : '';
}

/** 系统左侧方括号：竖线 + 上下两个向内的小勾。 */
function bracketPath(system: BandSystemPlacement): string {
  const top = system.staves[0]?.[0] ?? system.y;
  const bottom = system.staves[system.staves.length - 1]?.[4] ?? system.y;
  const x = headerWidth.value - lineGap.value * 1.6;
  const tip = lineGap.value * 0.7;
  return [`M${x + tip} ${top}`, `L${x} ${top}`, `L${x} ${bottom}`, `L${x + tip} ${bottom}`].join(' ');
}

/** 花括号：从分组第一张谱表的上线到分组最后一张谱表的下线。 */
function bracePath(system: BandSystemPlacement, group: BandSystemGroup): string {
  const top = system.staves[group.firstStaff]?.[0] ?? system.y;
  const bottom = system.staves[group.lastStaff]?.[4] ?? system.y;
  const mid = (top + bottom) / 2;
  const x = headerWidth.value - lineGap.value * 0.9;
  const reach = lineGap.value * 0.55;
  return [
    `M${x + reach} ${top}`,
    `C${x - reach} ${top + (mid - top) * 0.35} ${x - reach} ${mid - lineGap.value * 0.4} ${x} ${mid}`,
    `C${x - reach} ${mid + lineGap.value * 0.4} ${x - reach} ${bottom - (bottom - mid) * 0.35} ${x + reach} ${bottom}`
  ].join(' ');
}

/** 是否画符干（全音符不画）。 */
function hasStem(event: BandEventPlacement): boolean {
  return noteSymbol(event.event.duration, event.event.tuplet).name !== 'whole';
}

/** 符头是否空心（二分音符 / 全音符）。 */
function hollowOf(event: BandEventPlacement): boolean {
  return noteSymbol(event.event.duration, event.event.tuplet).hollow;
}

/** 符干 x（符干贴符头右侧 / 左侧）。 */
function stemX(event: BandEventPlacement): number {
  return event.stem === 'up' ? event.x + lineGap.value * 0.6 : event.x - lineGap.value * 0.6;
}

/** 符干两端 y：从符头外缘到标准长度（3.5 个线间距）。 */
function stemRange(event: BandEventPlacement, system: BandSystemPlacement, staff: number) {
  const steps = event.pitches.map(pitch => pitch.step);
  const highest = steps.length > 0 ? Math.max(...steps) : 4;
  const lowest = steps.length > 0 ? Math.min(...steps) : 4;
  if (event.stem === 'up') {
    return { y0: stepY(system, staff, lowest), y1: stepY(system, staff, highest) - lineGap.value * 3.4 };
  }
  return { y0: stepY(system, staff, highest), y1: stepY(system, staff, lowest) + lineGap.value * 3.4 };
}

/** 符杠：把组内相邻符干按 flags 层数连成水平线。 */
function beamSegments(beam: BeamPlacement, staff: number, system: BandSystemPlacement) {
  const out: Array<{ key: string; x1: number; x2: number; y: number }> = [];
  const y = stepY(system, staff, beam.step);
  const stemOffset = beam.direction === 'up' ? lineGap.value * 0.6 : -lineGap.value * 0.6;
  for (let index = 0; index < beam.events.length - 1; index += 1) {
    const left = beam.events[index]!;
    const right = beam.events[index + 1]!;
    const levels = Math.min(left.flags, right.flags);
    for (let level = 0; level < levels; level += 1) {
      out.push({
        key: `${beam.id}-${index}-${level}`,
        x1: left.x + stemOffset,
        x2: right.x + stemOffset,
        y: y + (beam.direction === 'up' ? level : -level) * lineGap.value * 0.55
      });
    }
  }
  return out;
}

/** 临时记号字形。 */
function accidentalGlyph(accidental: string): string {
  if (accidental === 'sharp') return '♯';
  if (accidental === 'flat') return '♭';
  if (accidental === 'double-sharp') return '𝄪';
  if (accidental === 'double-flat') return '𝄫';
  return '♮';
}
</script>
