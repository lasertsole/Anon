<template>
    <div class="staffPaperWrap">
        <svg class="staffPaper" ref="staffPaper" viewBox="0 0 100 100" preserveAspectRatio="none">
            <template v-for="value in staffNumOfcurrentPage" :key="value">
                <SvgStaff
                    :heightPercent = "heightPercent"
                    :translateY = "paddingY + ((value-1) * baisPerStaff)"
                ></SvgStaff>
            </template>

            <!-- 连音线：画在音符下方，连接相邻同音高音符 -->
            <path
                v-for="arc in tieArcs"
                :key="arc.id"
                :d="arc.d"
                fill="none"
                stroke="#1971c2"
                stroke-width="0.25"
                stroke-linecap="round"
            ></path>

            <!-- 反复小节线 ‖: / :‖ -->
            <g v-for="bar in repeatBars" :key="bar.id">
                <template v-if="bar.kind === 'repeatStart'">
                    <rect :x="bar.x - 0.9" :y="staffTop" :width="0.42" :height="staffHeight" fill="#000"></rect>
                    <line
                        :x1="bar.x - 0.22" :x2="bar.x - 0.22"
                        :y1="staffTop" :y2="staffBottom"
                        stroke="#000" stroke-width="0.12"
                    ></line>
                    <ellipse :cx="bar.x + 0.62" :cy="staffTop + staffHeight / 3" rx="0.3" ry="0.34" fill="#000"></ellipse>
                    <ellipse :cx="bar.x + 0.62" :cy="staffTop + staffHeight * 2 / 3" rx="0.3" ry="0.34" fill="#000"></ellipse>
                </template>
                <template v-else>
                    <ellipse :cx="bar.x - 0.62" :cy="staffTop + staffHeight / 3" rx="0.3" ry="0.34" fill="#000"></ellipse>
                    <ellipse :cx="bar.x - 0.62" :cy="staffTop + staffHeight * 2 / 3" rx="0.3" ry="0.34" fill="#000"></ellipse>
                    <line
                        :x1="bar.x + 0.22" :x2="bar.x + 0.22"
                        :y1="staffTop" :y2="staffBottom"
                        stroke="#000" stroke-width="0.12"
                    ></line>
                    <rect :x="bar.x + 0.48" :y="staffTop" :width="0.42" :height="staffHeight" fill="#000"></rect>
                </template>
            </g>

            <!-- 反复跳跃房子 1. / 2. 的括号 -->
            <path
                v-for="span in voltaBrackets"
                :key="span.id"
                :d="span.d"
                fill="none"
                stroke="#333"
                stroke-width="0.2"
                stroke-linejoin="round"
            ></path>

            <!-- 𝄋 Segno -->
            <g v-if="segnoGlyph" :transform="`translate(${segnoGlyph.x} ${segnoGlyph.y})`">
                <path
                    d="M -1.1 -1.5 C 1.35 -1.5 1.35 -0.1 0 -0.1 C -1.35 -0.1 -1.35 1.3 1.1 1.3"
                    fill="none" stroke="#000" stroke-width="0.24" stroke-linecap="round"
                ></path>
                <line x1="-1.55" y1="1.75" x2="1.55" y2="-1.75" stroke="#000" stroke-width="0.18"></line>
            </g>

            <!-- 𝄌 Coda -->
            <g v-if="codaGlyph" :transform="`translate(${codaGlyph.x} ${codaGlyph.y})`">
                <ellipse rx="0.95" ry="1.05" fill="none" stroke="#000" stroke-width="0.24"></ellipse>
                <line x1="0" y1="-1.95" x2="0" y2="1.95" stroke="#000" stroke-width="0.22"></line>
            </g>

            <!-- 谱面音符：共享 store，支持拖动改音高/换序、点击选中 -->
            <SvgNote
                v-for="(note, index) in notes"
                :key="note.id"
                :x="noteX(index)"
                :y="noteY(note.midi)"
                :midi="note.midi"
                :duration="note.duration"
                :highlighted="currentNoteId === note.id"
                :selected="selectedId === note.id"
                :svg-el="staffPaper"
                :height-percent="heightPercent"
                @select="select(note.id)"
                @change-midi="setNoteMidi(note.id, $event)"
                @move="onMove(note.id, index, $event)"
            ></SvgNote>
        </svg>

        <!-- 文字类记号用 HTML 层渲染：SVG 是 preserveAspectRatio="none" 的非等比拉伸，文字放进 SVG 会变形 -->
        <div class="staffPaper__labels">
            <span
                v-for="label in textLabels"
                :key="label.id"
                class="staffPaper__label"
                :class="`staffPaper__label--${label.tone}`"
                :style="{
                    left: `${label.x}%`,
                    top: `${label.y}%`,
                    transform: label.transform,
                }"
            >{{ label.text }}</span>
        </div>
    </div>
</template>

<script lang="ts" setup>
import { midiToStaffY, type RepeatMark } from '@/composables/score';
import { computeVoltaSpans } from '@/composables/repeatNavigation';
import { useScore } from '@/composables/useScore';
import { useTonePreview } from '@/composables/audio/useTonePreview';

const staffConfigInstance: StaffConfig = StaffConfig.getInstance();//DM服务实例
const paddingY: Ref<number> = staffConfigInstance.getPaddingY();
const heightPercent: Ref<number> = staffConfigInstance.getHeightPercent();
const staffNumOfcurrentPage: ComputedRef<number> = staffConfigInstance.getStaffNumOfcurrentPage();
const baisPerStaff = staffConfigInstance.getBaisPerStaff();

const staffPaper: Ref<SVGSVGElement | undefined> = ref<SVGSVGElement | undefined>();

const { notes, marks, selectedId, select, setNoteMidi, moveNote } = useScore();
const { currentNoteId } = useTonePreview();

/**
 * 谱面上的文字记号（Fine / To Coda / D.C. / D.S. / al Fine / al Coda / 房号）也走四语字典：
 * 这些是乐理术语，多数语言里写法相同，但词条化之后切换语言即可整体替换，不必改代码。
 */
const { t } = useI18n();

/** 音符横向分布的左右边界（viewBox 单位）。 */
const STAFF_LEFT = 12;
const STAFF_RIGHT = 96;

/** 音符横向均分布在谱纸宽度内（留左右边距）。 */
function noteX(index: number): number {
    const step = notes.value.length > 1 ? (STAFF_RIGHT - STAFF_LEFT) / (notes.value.length - 1) : 0;
    return STAFF_LEFT + index * step;
}

/** 音符纵向位置：第一行五线谱的基准 + 音高映射。 */
function noteY(midi: number): number {
    return paddingY.value + midiToStaffY(midi, heightPercent.value);
}

/** 五线谱第一条线的 y（五条线画在 paddingY + lineGap*1..5）。 */
const staffTop = computed<number>(() => paddingY.value + heightPercent.value / 5);
/** 五线谱最后一条线的 y。 */
const staffBottom = computed<number>(() => paddingY.value + heightPercent.value);
const staffHeight = computed<number>(() => staffBottom.value - staffTop.value);

/**
 * 记号锚点 -> 谱面 x 坐标。
 * 记号表示「第 index 个音符之前」，所以落在相邻两音符之间。
 */
function positionX(index: number): number {
    const count = notes.value.length;
    if (count === 0) return STAFF_LEFT;
    if (index <= 0) return Math.max(0.6, noteX(0) - 2.4);
    if (index >= count) return Math.min(99.4, noteX(count - 1) + 2.4);
    return (noteX(index - 1) + noteX(index)) / 2;
}

function onMove(id: string, index: number, direction: -1 | 1): void {
    moveNote(id, index + direction);
}

/** 连音线弧线：从起点符头右侧画到终点符头左侧，向下弯。 */
const tieArcs = computed<Array<{ id: string; d: string }>>(() => {
    const result: Array<{ id: string; d: string }> = [];
    notes.value.forEach((note, index) => {
        const next = notes.value[index + 1];
        if (!note.tieToNext || !next || next.midi !== note.midi) return;
        const x1 = noteX(index);
        const x2 = noteX(index + 1);
        const y = noteY(note.midi) + 1.1;
        const lift = 1.6;
        result.push({
            id: note.id,
            d: `M ${x1} ${y} Q ${(x1 + x2) / 2} ${y + lift} ${x2} ${y}`,
        });
    });
    return result;
});

/** ‖: / :‖ 的横坐标。 */
const repeatBars = computed<Array<{ id: string; x: number; kind: 'repeatStart' | 'repeatEnd' }>>(() =>
    marks.value
        .filter((m) => m.type === 'repeatStart' || m.type === 'repeatEnd')
        .map((m) => ({
            id: m.id,
            x: positionX(m.index),
            kind: m.type as 'repeatStart' | 'repeatEnd',
        })),
);

/** 房子括号：从房子起点画到下一个房子 / :‖ 的位置。 */
const voltaBrackets = computed<Array<{ id: string; x1: number; x2: number; d: string }>>(() => {
    const y = staffTop.value - 2.4;
    return computeVoltaSpans(notes.value.length, marks.value)
        .filter((span) => span.end > span.start)
        .map((span) => {
            const x1 = positionX(span.start);
            const x2 = positionX(span.end);
            const hook = 1.2;
            return {
                id: span.mark.id,
                x1,
                x2,
                d: `M ${x1} ${y + hook} L ${x1} ${y} L ${x2} ${y} L ${x2} ${y + hook}`,
            };
        });
});

const segnoMark = computed<RepeatMark | undefined>(() => marks.value.find((m) => m.type === 'segno'));
const codaMark = computed<RepeatMark | undefined>(() => marks.value.find((m) => m.type === 'coda'));

/** 谱表上方的图形记号（𝄋 / 𝄌）位置。 */
const segnoGlyph = computed<{ x: number; y: number } | null>(() =>
    segnoMark.value ? { x: positionX(segnoMark.value.index), y: staffTop.value - 2.9 } : null,
);
const codaGlyph = computed<{ x: number; y: number } | null>(() =>
    codaMark.value ? { x: positionX(codaMark.value.index), y: staffTop.value - 2.9 } : null,
);

type LabelTone = 'stop' | 'jump' | 'volta';

/** 文字记号（Fine / To Coda / D.C. / D.S. / 房号）用 HTML 叠层显示。 */
const textLabels = computed<Array<{
    id: string;
    x: number;
    y: number;
    text: string;
    tone: LabelTone;
    transform: string;
}>>(() => {
    const raw: Array<{ id: string; index: number; text: string; tone: LabelTone; above: number }> = [];

    const endingText = (mark: RepeatMark): string => {
        if (mark.ending === 'fine') return ` ${t('score.alFine')}`;
        if (mark.ending === 'coda') return ` ${t('score.alCoda')}`;
        return '';
    };

    for (const mark of marks.value) {
        if (mark.type === 'fine') raw.push({ id: mark.id, index: mark.index, text: t('score.fine'), tone: 'stop', above: 0 });
        if (mark.type === 'toCoda') raw.push({ id: mark.id, index: mark.index, text: t('score.toCoda'), tone: 'jump', above: 0 });
        if (mark.type === 'dc') raw.push({ id: mark.id, index: mark.index, text: `${t('score.dc')}${endingText(mark)}`, tone: 'jump', above: 0 });
        if (mark.type === 'ds') raw.push({ id: mark.id, index: mark.index, text: `${t('score.ds')}${endingText(mark)}`, tone: 'jump', above: 0 });
        if (mark.type === 'volta') raw.push({ id: mark.id, index: mark.index, text: t('score.voltaNumber', { number: mark.value ?? 1 }), tone: 'volta', above: 1 });
    }

    // 同一位置有多个记号时向上错行，避免叠字
    const rows = new Map<number, number>();
    return raw
        .sort((a, b) => a.index - b.index)
        .map((item) => {
            const row = rows.get(item.index) ?? 0;
            rows.set(item.index, row + 1);
            const x = positionX(item.index) + (item.tone === 'volta' ? 0.8 : 0);
            const y = staffTop.value - 2.9 - item.above * 1.6 - row * 2.3;
            const align = x <= STAFF_LEFT ? '0' : x >= STAFF_RIGHT ? '-100%' : '-50%';
            return {
                id: item.id,
                x,
                y,
                text: item.text,
                tone: item.tone,
                transform: `translate(${align}, -100%)`,
            };
        });
});
</script>

<style lang="scss" scoped>
    @use "sass:math";
    @use "@/common.scss" as common;

    .staffPaperWrap{
        @include common.fullViewWindow;
        position: relative;
        overflow: hidden;
    }

    .staffPaper{
        @include common.fullViewWindow;
        display: block;
    }

    .staffPaper__labels{
        position: absolute;
        inset: 0;
        pointer-events: none;
        overflow: hidden;
    }

    .staffPaper__label{
        position: absolute;
        font-size: 0.72rem;
        line-height: 1;
        white-space: nowrap;
        font-family: "Times New Roman", serif;
        letter-spacing: 0.02em;

        &--stop{ color: #c92a2a; font-weight: 700; font-style: italic; }
        &--jump{ color: #1864ab; font-weight: 700; }
        &--volta{ color: #2b8a3e; font-weight: 700; }
    }
</style>
