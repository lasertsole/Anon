<template>
    <div class="score-view">
        <header class="toolbar">
            <button class="toolbar__btn" data-test="score-play" @click="toggle">
                {{ isPlaying ? t('player.stop') : t('player.play') }}
            </button>
            <span class="toolbar__item">{{ tempoLabel }}</span>
            <span class="toolbar__item">{{ t('scorePage.bars', { count: measureTotal }) }}</span>
            <span class="toolbar__item">{{ t('scorePage.dynamics', { count: dynamicMarkCount }) }}</span>
            <span v-if="currentFileName" class="toolbar__item">{{ t('scorePage.fileSource', { name: currentFileName }) }}</span>
            <span class="toolbar__spacer"></span>
            <span class="toolbar__notice" :class="`toolbar__notice--${notice.kind}`" role="status" aria-live="polite">
                {{ noticeText }}
            </span>
            <button class="toolbar__btn" data-test="score-save-file" :disabled="status !== 'ready'" @click="saveCurrentFile">
                {{ t('scorePage.saveCurrentFile') }}
            </button>
            <NuxtLink class="toolbar__btn toolbar__link" to="/scores">{{ t('scorePage.navLibrary') }}</NuxtLink>
            <button class="toolbar__btn" :disabled="page <= 1" @click="goPage(page - 1)">‹</button>
            <span class="toolbar__item">{{ t('scorePage.page', { current: page, total: totalPages }) }}</span>
            <button class="toolbar__btn" :disabled="page >= totalPages" @click="goPage(page + 1)">›</button>
        </header>

        <p v-if="status === 'loading'" class="hint">{{ t('scorePage.loading') }}</p>
        <p v-else-if="status === 'failed'" class="hint hint--error">{{ t(errorKey) }}</p>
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
 * 两条加载路径共用同一个「装填」函数 `applyScore()`：
 *   1) 默认（无 `?file=`）：fetch(/scores/pathetique-3.mid)
 *        importMidi()         —— 210 小节 / 2375 音 / 和弦 / 休止 / 装饰音
 *        applyClefMarks()     —— 从 .ly 抽出的换谱号
 *        applySpellingMarks() —— 从 .ly 抽出的等音拼写
 *        applyNotations()     —— 断奏 / 延长记号
 *        createDynamicShape() —— 69 个力度记号 -> velocity 曲线
 *   2) `?file=/scores/xxx.anon.json`：fetch + parseScoreFile()
 *        concert 文件自带 velocity；若同时带 `dynamics`，仍用它重建力度曲线
 *        （这样谱面下方的力度记号文本不会丢）。
 *   之后都是 buildPlaybackPlan() -> useTonePlayback()（Tone Transport + Part + Sampler）。
 */
import { importMidi } from '@/composables/import/midiImporter';
import { applyClefMarks, applySpellingMarks, type ClefMarkInput, type SpellingMarkInput } from '@/composables/import/lyNotation';
import { applyNotations, type NotationInput } from '@/composables/import/articulations';
import { buildPlaybackPlan, type PlaybackPlan } from '@/composables/audio/playbackPlan';
import { createDynamicShape, countDynamicMarks, type DynamicMarkFile } from '@/composables/dynamics';
import { useTonePlayback } from '@/composables/audio/useTonePlayback';
import { measureTimings } from '@/composables/scoreTimeline';
import { initialBpm, type Score } from '@/composables/scoreModel';
import {
    buildScoreFileName,
    createConcertScoreFile,
    deriveScoreStats,
    isScoreFilePath,
    parseScoreFile,
    serializeScoreFile,
} from '@/composables/scoreFile';
import { downloadTextFile } from '@/composables/downloadFile';
import dynamicsFile from '@/assets/data/pathetique-dynamics.json';
import notationFile from '@/assets/data/pathetique-notation.json';

const { t } = useI18n();
const route = useRoute();
const { isPlaying, currentEventId, activeMeasure, play, stop } = useTonePlayback();

/** 每页 4 个系统 × 每系统 2 小节 = 8 小节（第 1 页正好是 PDF 第 1 页的前 8 小节）。 */
const systemsPerPage = 4;
const measuresPerPage = systemsPerPage * 2;

const status = ref<'loading' | 'ready' | 'failed'>('loading');
const score = ref<Score | null>(null);
const plan = ref<PlaybackPlan | null>(null);
const page = ref(1);
const dynamicPlacements = ref<Array<{ tick: number; text: string }>>([]);
const dynamicMarkCount = ref(0);
/** 从谱文件加载时显示文件名（默认 MIDI 路径为空）。 */
const currentFileName = ref('');
/** 当前谱所用的力度记号文件（保存当前谱时一并写进文件）。 */
const currentDynamics = ref<DynamicMarkFile | null>(null);
/** 加载失败时要显示的错误词条（`?file=` 与默认路径失败原因不同）。 */
const errorKey = ref('scorePage.failed');
/** 保存 / 加载的即时反馈。 */
const notice = ref<{ kind: 'idle' | 'success' | 'error'; key: string; params: Record<string, string> }>({
    kind: 'idle',
    key: '',
    params: {},
});

const noticeText = computed<string>(() => (notice.value.key ? t(notice.value.key, notice.value.params) : ''));

const measureTotal = computed(() => score.value?.parts[0]?.measures.length ?? 0);
const totalPages = computed(() => Math.max(1, Math.ceil(measureTotal.value / measuresPerPage)));
const tempoLabel = computed(() => {
    const bpm = score.value ? initialBpm(score.value) : 0;
    return `♩=${bpm.toFixed(0)}`;
});
const highlighted = computed<string[]>(() => (currentEventId.value ? [currentEventId.value] : []));

/** 每个小节（0-based）的起始 tick（两手小节长度一致，取第一只手即可）。 */
function measureStarts(current: Score): number[] {
    const starts: number[] = [];
    let tick = 0;
    for (const measure of current.parts[0]?.measures ?? []) {
        starts.push(tick);
        tick += measure.lengthTicks;
    }
    return starts;
}

/** 力度记号文本（画在谱表下方）：只画档位与文字记号，突强跟着音符走。 */
function buildDynamicLayer(current: Score, file: DynamicMarkFile) {
    const shape = createDynamicShape(file.marks, {
        ticksPerQuarter: current.ticksPerQuarter,
        measureStartTicks: measureStarts(current),
    });
    dynamicPlacements.value = shape.placements
        .filter((placement) => placement.kind !== 'accent')
        .map((placement) => ({ tick: placement.tick, text: placement.text }));
    dynamicMarkCount.value = countDynamicMarks(file);
    return shape;
}

/**
 * 把一份 Score 装填进页面（默认 MIDI 路径与谱文件路径共用）。
 *
 * `dynamics` 有值时重建力度曲线（谱面下方显示记号文本 + 播放力度跟记号走）；
 * 没有时退回「文件自带的 velocity」——`buildPlaybackPlan` 在不传 `velocityAt` 时
 * 正好读 `event.velocity`，所以自带力度的文件不需要额外处理。
 */
function applyScore(next: Score, dynamics: DynamicMarkFile | null): void {
    const shape = dynamics ? buildDynamicLayer(next, dynamics) : null;
    if (!dynamics) {
        dynamicPlacements.value = [];
        dynamicMarkCount.value = 0;
    }
    const starts = measureStarts(next);
    plan.value = shape
        ? buildPlaybackPlan(next, {
              velocityAt: (measureIndex, offset) => shape.velocityFor(starts[measureIndex]! + offset),
          })
        : buildPlaybackPlan(next);
    score.value = next;
    currentDynamics.value = dynamics;
    page.value = 1;
    status.value = 'ready';
}

/** 默认路径：MIDI + `.ly` 谱号/拼写/演奏法 + 力度记号。 */
async function loadDefaultScore(): Promise<void> {
    const response = await fetch('/scores/pathetique-3.mid');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const { score: imported } = importMidi(bytes, { title: 'Beethoven Op.13 III' });
    // 谱号 / 拼写真值来自 .ly（MIDI 不表达这两样）
    const notation = notationFile as { clefs?: ClefMarkInput[]; spellings?: SpellingMarkInput[] };
    applyClefMarks(imported, notation.clefs ?? []);
    applySpellingMarks(imported, notation.spellings ?? []);
    applyNotations(imported, (dynamicsFile as DynamicMarkFile & { notations?: NotationInput[] }).notations ?? []);
    applyScore(imported, dynamicsFile as DynamicMarkFile);
    currentFileName.value = '';
}

/** `?file=` 路径：只接受 concert 文件。 */
async function loadScoreFile(path: string): Promise<void> {
    // 文件路径失败与「默认 MIDI 导不进」是两件事，提示要分开
    errorKey.value = 'scorePage.fileLoadFailed';
    const response = await fetch(path);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = parseScoreFile(await response.text());
    if (!parsed.ok) {
        errorKey.value = 'scorePage.fileLoadFailed';
        notice.value = {
            kind: 'error',
            key: 'scorePage.fileLoadFailed',
            params: {},
        };
        throw new Error(`${parsed.error}${parsed.detail ? `: ${parsed.detail}` : ''}`);
    }
    // 编辑器谱属于 `/`（那里才有音符编辑器），在乐谱页打开只会是一张空白谱。
    if (parsed.file.kind !== 'concert') {
        errorKey.value = 'scorePage.fileNeedsEditor';
        notice.value = { kind: 'error', key: 'scorePage.fileNeedsEditor', params: {} };
        status.value = 'failed';
        return;
    }
    applyScore(parsed.file.concert.score, parsed.file.concert.dynamics ?? null);
    currentFileName.value = parsed.file.title;
}

/** 保存当前谱为 concert 谱文件（含 score + 力度记号）。 */
function saveCurrentFile(): void {
    if (!score.value) return;
    const title = score.value.title || 'anon-score';
    const file = createConcertScoreFile(
        {
            score: score.value,
            stats: deriveScoreStats(score.value),
            ...(currentDynamics.value ? { dynamics: currentDynamics.value } : {}),
        },
        { title, source: currentFileName.value || 'score-page' },
    );
    const fileName = buildScoreFileName(title);
    const ok = downloadTextFile(serializeScoreFile(file), fileName);
    notice.value = ok
        ? { kind: 'success', key: 'scorePage.saveSuccess', params: { name: fileName } }
        : { kind: 'error', key: 'scorePage.saveFailed', params: {} };
}

onMounted(async () => {
    try {
        const query = route.query.file;
        const requested = Array.isArray(query) ? query[0] : query;
        if (requested !== undefined) {
            // 参数来自 URL：只放行内置谱目录下的 JSON，别的一律当坏参数。
            if (!isScoreFilePath(requested)) {
                errorKey.value = 'scorePage.fileLoadFailed';
                status.value = 'failed';
                return;
            }
            await loadScoreFile(requested);
            return;
        }
        await loadDefaultScore();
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

    &__notice {
        font-size: 0.75rem;
        color: #495057;
        white-space: nowrap;

        &--success {
            color: #2b8a3e;
        }

        &--error {
            color: #c92a2a;
        }
    }

    // NuxtLink 复用了 __btn 的外观，这里只去掉链接下划线
    &__link {
        text-decoration: none;
        color: #212529;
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
