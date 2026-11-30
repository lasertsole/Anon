<template>
    <g
        class="note"
        :data-midi="midi"
        :class="{ 'note--active': highlighted, 'note--selected': selected, 'note--dragging': dragging }"
        @pointerdown.stop="onPointerDown"
        @pointermove.stop="onPointerMove"
        @pointerup.stop="onPointerUp"
        @pointercancel.stop="onPointerUp"
    >
        <!-- 命中区域（透明，扩大点击范围） -->
        <rect
            :x="x - 1.6" :y="y - 5" width="3.2" height="7"
            fill="transparent"
        ></rect>

        <!-- 下加一线（低于 E4 的音，如 C4） -->
        <template v-for="offset in ledgerOffsets" :key="offset">
            <line
                :x1="x - 1.3" :x2="x + 1.3"
                :y1="y + offset" :y2="y + offset"
                :stroke="color" stroke-width="0.18"
            ></line>
        </template>

        <!-- 符干（全音符无符干） -->
        <line
            v-if="hasStem"
            :x1="x + 0.65" :x2="x + 0.65"
            :y1="y - 4" :y2="y"
            :stroke="color" stroke-width="0.22"
        ></line>

        <!-- 尾旗：八分一条，十六分两条 -->
        <template v-if="flagCount > 0">
            <path
                v-for="f in flagCount" :key="f"
                :d="flagPath(f)"
                :stroke="color" :stroke-width="0.28" fill="none"
            ></path>
        </template>

        <!-- 符头：全分/二分空心，其余实心 -->
        <ellipse
            :cx="x" :cy="y" rx="0.95" ry="0.7"
            :fill="filled ? color : 'transparent'"
            :stroke="color" stroke-width="0.18"
            transform="rotate(-20)"
            :transform-origin="`${x}px ${y}px`"
        ></ellipse>
    </g>
</template>

<script lang="ts" setup>
import { playNote } from '@/composables/audio/useTonePreview';
import type { NoteDuration } from '@/composables/score';

const props = defineProps({
    x: { type: Number, required: true },
    y: { type: Number, required: true },
    midi: { type: Number, required: true },
    duration: { type: String as () => NoteDuration, default: 'quarter' },
    highlighted: { type: Boolean, default: false },
    selected: { type: Boolean, default: false },
    /** 谱纸 SVG 元素，用于像素->viewBox 换算。 */
    svgEl: { type: Object as () => SVGSVGElement | null, default: null },
    /** 一行五线谱的高度百分比（用于音高换算）。 */
    heightPercent: { type: Number, default: 10 },
});

const emit = defineEmits<{
    (e: 'change-midi', midi: number): void;
    (e: 'move', direction: -1 | 1): void;
    (e: 'select'): void;
}>();

const dragging = ref<boolean>(false);
let dragStartClientY = 0;
let dragStartClientX = 0;
let dragStartMidi = 0;
let lastEmittedMidi = 0;
let lastMoveDir: -1 | 0 | 1 = 0;

const color = computed<string>(() => {
    if (props.highlighted) return '#e8590c'; // 播放高亮
    if (props.selected) return '#1971c2'; // 选中
    return '#000000';
});

const filled = computed<boolean>(() => props.duration !== 'whole' && props.duration !== 'half');
const hasStem = computed<boolean>(() => props.duration !== 'whole');
const flagCount = computed<number>(() => {
    if (props.duration === 'eighth') return 1;
    if (props.duration === 'sixteenth') return 2;
    return 0;
});

/** 下加线：E4=64 在第一线；C4=60 需一条下加线。 */
const ledgerOffsets = computed<number[]>(() => {
    const count = Math.floor((64 - props.midi) / 2);
    return Array.from({ length: count }, (_, i) => (i + 1) * 2);
});

function flagPath(index: number): string {
    const startX = props.x + 0.65;
    const startY = props.y - 4 + (index - 1) * 0.9;
    return `M ${startX} ${startY} q 1.4 0.6 1.1 2.1`;
}

/** 屏幕像素 y -> viewBox 单位（考虑 preserveAspectRatio=none 的拉伸）。 */
function clientYToViewY(clientY: number): number {
    if (!props.svgEl) return props.y;
    const rect = props.svgEl.getBoundingClientRect();
    if (rect.height === 0) return props.y;
    return ((clientY - rect.top) / rect.height) * 100;
}

function onPointerDown(event: PointerEvent): void {
    emit('select');
    dragging.value = true;
    dragStartClientY = event.clientY;
    dragStartClientX = event.clientX;
    dragStartMidi = props.midi;
    lastEmittedMidi = props.midi;
    lastMoveDir = 0;
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
}

function onPointerMove(event: PointerEvent): void {
    if (!dragging.value) return;
    const startViewY = clientYToViewY(dragStartClientY);
    const currentViewY = clientYToViewY(event.clientY);
    // 半音步进：viewBox 中每半音 = lineGap/2 = heightPercent/10
    const halfStepPx = props.heightPercent / 10;
    const deltaSteps = Math.round((startViewY - currentViewY) / halfStepPx);
    const newMidi = dragStartMidi + deltaSteps;
    if (newMidi !== lastEmittedMidi) {
        lastEmittedMidi = newMidi;
        emit('change-midi', newMidi);
        playNote(newMidi, props.duration);
    }

    // 横向每拖过 40px 触发一次换序（左右移动音符在旋律中的位置）
    const dx = event.clientX - dragStartClientX;
    const dir: -1 | 0 | 1 = dx > 40 ? 1 : dx < -40 ? -1 : 0;
    if (dir !== 0 && dir !== lastMoveDir) {
        lastMoveDir = dir;
        emit('move', dir);
        dragStartClientX = event.clientX; // 重置基准，支持连续移动
    } else if (dir === 0) {
        lastMoveDir = 0;
    }
}

function onPointerUp(): void {
    dragging.value = false;
}
</script>

<style lang="scss" scoped>
.note {
    cursor: grab;
    touch-action: none;
    &:hover { opacity: 0.75; }
    &--dragging { cursor: grabbing; }
}
</style>
