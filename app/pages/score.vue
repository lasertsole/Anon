<template>
    <div class="score-view">
        <header class="toolbar">
            <button class="toolbar__btn" data-test="score-play" @click="toggle">
                {{ isPlaying ? t('player.stop') : t('player.play') }}
            </button>
            <span class="toolbar__item">{{ tempoLabel }}</span>
            <span class="toolbar__item">{{ t('scorePage.bars', { count: measureTotal }) }}</span>
            <span class="toolbar__item">{{ t('scorePage.dynamics', { count: dynamicMarkCount }) }}</span>
            <span class="toolbar__spacer"></span>
            <button class="toolbar__btn" :disabled="page <= 1" @click="goPage(page - 1)">‹</button>
            <span class="toolbar__item">{{ t('scorePage.page', { current: page, total: totalPages }) }}</span>
            <button class="toolbar__btn" :disabled="page >= totalPages" @click="goPage(page + 1)">›</button>
        </header>

        <p v-if="status === 'loading'" class="hint">{{ t('scorePage.loading') }}</p>
        <p v-else-if="status === 'failed'" class="hint hint--error">{{ t('scorePage.failed') }}</p>
        <div v-else class="paper">
            <SvgScorePage
                :score="score!"
                :from-system="(page - 1) * systemsPerPage"
                :systems-per-page="systemsPerPage"
                :dynamics="dynamicPlacements"
                :highlighted="highlighted"
            />
        </div>
    </div>
</template>

<script lang="ts" setup>
/**
 * 真实乐谱视图：导入 pathetique-3.mid -> Score 模型 -> 双谱表排版 + 216 BPM 演奏。
 *
 * 数据链路：
 *   1) fetch(/scores/pathetique-3.mid)
 *   2) importMidi()         —— 210 小节 / 2375 音 / 和弦 / 休止 / 装饰音
 *   3) applyNotations()     —— 从 .ly 抽出的断奏 / 延长记号
 *   4) createDynamicShape() —— 55 个力度记号 -> velocity 曲线
 *   5) buildPlaybackPlan()  —— tick -> 秒，合并延音线，断奏缩短
 *   6) useScorePlayback()   —— AudioContext 前瞻调度
 */
import { importMidi } from '@/composables/import/midiImporter';
import { applyClefMarks, applySpellingMarks, type ClefMarkInput, type SpellingMarkInput } from '@/composables/import/lyNotation';
import { applyNotations, type NotationInput } from '@/composables/import/articulations';
import { buildPlaybackPlan, type PlaybackPlan } from '@/composables/audio/scoreScheduler';
import { createDynamicShape, countDynamicMarks, type DynamicMarkFile } from '@/composables/dynamics';
import { useScorePlayback } from '@/composables/audio/useScorePlayback';
import { measureTimings } from '@/composables/scoreTimeline';
import { initialBpm, type Score } from '@/composables/scoreModel';
import dynamicsFile from '@/assets/data/pathetique-dynamics.json';
import notationFile from '@/assets/data/pathetique-notation.json';

const { t } = useI18n();
const { isPlaying, currentEventId, activeMeasure, play, stop } = useScorePlayback();

/** 每页 4 个系统 × 每系统 2 小节 = 8 小节（第 1 页正好是 PDF 第 1 页的前 8 小节）。 */
const systemsPerPage = 4;
const measuresPerPage = systemsPerPage * 2;

const status = ref<'loading' | 'ready' | 'failed'>('loading');
const score = ref<Score | null>(null);
const plan = ref<PlaybackPlan | null>(null);
const page = ref(1);
const dynamicPlacements = ref<Array<{ tick: number; text: string }>>([]);
const dynamicMarkCount = ref(0);

const measureTotal = computed(() => score.value?.parts[0]?.measures.length ?? 0);
const totalPages = computed(() => Math.max(1, Math.ceil(measureTotal.value / measuresPerPage)));
const tempoLabel = computed(() => {
    const bpm = score.value ? initialBpm(score.value) : 0;
    return `♩=${bpm.toFixed(0)}`;
});
const highlighted = computed<string[]>(() => (currentEventId.value ? [currentEventId.value] : []));

/** 力度记号文本（画在谱表下方）：只画档位与文字记号，突强跟着音符走。 */
function buildDynamicLayer(current: Score, file: DynamicMarkFile) {
    const starts: number[] = [];
    let tick = 0;
    for (const measure of current.parts[0]?.measures ?? []) {
        starts.push(tick);
        tick += measure.lengthTicks;
    }
    const shape = createDynamicShape(file.marks, {
        ticksPerQuarter: current.ticksPerQuarter,
        measureStartTicks: starts,
    });
    dynamicPlacements.value = shape.placements
        .filter((placement) => placement.kind !== 'accent')
        .map((placement) => ({ tick: placement.tick, text: placement.text }));
    dynamicMarkCount.value = countDynamicMarks(file);
    return shape;
}

onMounted(async () => {
    try {
        const response = await fetch('/scores/pathetique-3.mid');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        const { score: imported } = importMidi(bytes, { title: 'Beethoven Op.13 III' });
        // 谱号 / 拼写真值来自 .ly（MIDI 不表达这两样）
        const notation = notationFile as { clefs?: ClefMarkInput[]; spellings?: SpellingMarkInput[] };
        applyClefMarks(imported, notation.clefs ?? []);
        applySpellingMarks(imported, notation.spellings ?? []);
        applyNotations(imported, (dynamicsFile as DynamicMarkFile & { notations?: NotationInput[] }).notations ?? []);
        const shape = buildDynamicLayer(imported, dynamicsFile as DynamicMarkFile);

        const starts: number[] = [];
        let tick = 0;
        for (const measure of imported.parts[0]?.measures ?? []) {
            starts.push(tick);
            tick += measure.lengthTicks;
        }
        plan.value = buildPlaybackPlan(imported, {
            velocityAt: (measureIndex, offset) => shape.velocityFor(starts[measureIndex]! + offset),
        });
        score.value = imported;
        status.value = 'ready';
    } catch {
        status.value = 'failed';
    }
});

/** 播放 / 停止。播放从当前页的第一个小节开始，方便对照谱面听。 */
function toggle(): void {
    if (isPlaying.value) {
        stop();
        return;
    }
    if (!plan.value || !score.value) return;
    const timings = measureTimings(score.value);
    const firstMeasure = (page.value - 1) * measuresPerPage;
    const startSec = timings[Math.min(firstMeasure, timings.length - 1)]?.startSec ?? 0;
    play(plan.value, startSec);
}

function goPage(next: number): void {
    page.value = Math.min(totalPages.value, Math.max(1, next));
}

/** 播放跨页时自动翻页，谱面始终跟着音乐走。 */
watch(activeMeasure, (measure) => {
    if (measure === null || !isPlaying.value) return;
    const next = Math.floor(measure / measuresPerPage) + 1;
    if (next !== page.value) page.value = Math.min(totalPages.value, next);
});
</script>

<style lang="scss" scoped>
.score-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: #f4f4f4;
}

.toolbar {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 1rem;
    background: #fff;
    border-bottom: 1px solid #ddd;

    &__btn {
        padding: 0.25rem 0.7rem;
        border: 1px solid #bbb;
        border-radius: 0.4rem;
        background: #fff;
        cursor: pointer;

        &:disabled {
            opacity: 0.45;
            cursor: default;
        }
    }

    &__item {
        font-size: 0.85rem;
        color: #333;
    }

    &__spacer {
        flex: 1;
    }
}

.hint {
    padding: 1rem;
    color: #555;

    &--error {
        color: #b02a37;
    }
}

.paper {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 0.5rem 1rem 2rem;
}
</style>
