<template>
    <svg class="staffPaper" ref="staffPaper" viewBox="0 0 100 100" preserveAspectRatio="none">
        <template v-for="value in staffNumOfcurrentPage">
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
</template>

<script lang="ts" setup>
import { midiToStaffY } from '@/composables/score';
import { useScore } from '@/composables/useScore';
import { usePianoPlayer } from '@/composables/usePianoPlayer';

const staffConfigInstance: StaffConfig = StaffConfig.getInstance();//DM服务实例
const paddingY: Ref<number> = staffConfigInstance.getPaddingY();
const heightPercent: Ref<number> = staffConfigInstance.getHeightPercent();
const staffNumOfcurrentPage: ComputedRef<number> = staffConfigInstance.getStaffNumOfcurrentPage();
const baisPerStaff = staffConfigInstance.getBaisPerStaff();

const staffPaper: Ref<SVGSVGElement | undefined> = ref<SVGSVGElement | undefined>();

const { notes, selectedId, select, setNoteMidi, moveNote } = useScore();
const { currentNoteId } = usePianoPlayer();

/** 音符横向均分布在谱纸宽度内（留左右边距）。 */
function noteX(index: number): number {
    const left = 12;
    const right = 96;
    const step = notes.value.length > 1 ? (right - left) / (notes.value.length - 1) : 0;
    return left + index * step;
}

/** 音符纵向位置：第一行五线谱的基准 + 音高映射。 */
function noteY(midi: number): number {
    return paddingY.value + midiToStaffY(midi, heightPercent.value);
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
</script>

<style lang="scss" scoped>
    @use "sass:math";
    @use "@/common.scss" as common;

    .staffPaper{
        @include common.fullViewWindow;
    }
</style>
