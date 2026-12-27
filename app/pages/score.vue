<template>
  <div class="score-view">
    <header class="toolbar">
      <div class="toolbar__row">
        <button
          class="toolbar__btn toolbar__btn--primary"
          data-test="score-play"
          :disabled="isTabView"
          @click="toggle">
          {{ isPlaying ? t('player.stop') : t('player.play') }}
        </button>
        <!-- 播放模式：单次（播到结尾停）/ 循环（播到结尾从头继续）；播放中锁定 -->
        <select
          class="toolbar__select"
          data-test="score-loop-mode"
          v-model="loopModeProxy"
          :disabled="isPlaying"
          :title="t('player.loopMode')">
          <option value="once">{{ t('player.loopOnce') }}</option>
          <option value="loop">{{ t('player.loopLoop') }}</option>
        </select>
        <!-- 视图切换：钢琴大谱表 / 吉他六线谱（两套渲染完全独立） -->
        <div
          class="toolbar__switch"
          role="group">
          <button
            class="toolbar__btn"
            :class="{ 'is-active': !isTabView }"
            data-test="score-view-piano"
            @click="showPiano">
            {{ t('tab.pianoView') }}
          </button>
          <button
            class="toolbar__btn"
            :class="{ 'is-active': isTabView }"
            data-test="score-view-tab"
            @click="showTab">
            {{ t('tab.guitarView') }}
          </button>
        </div>
        <span class="toolbar__item">{{ tempoLabel }}</span>
        <span class="toolbar__item">{{ t('scorePage.bars', { count: measureTotal }) }}</span>
        <span class="toolbar__item">{{ t('scorePage.dynamics', { count: dynamicMarkCount }) }}</span>
        <span class="toolbar__spacer"></span>
        <span
          class="toolbar__notice"
          :class="`toolbar__notice--${noticeKind}`"
          role="status"
          aria-live="polite">
          {{ noticeText }}
        </span>
      </div>
      <div class="toolbar__row toolbar__row--actions">
        <span
          v-if="currentFileName"
          class="toolbar__item toolbar__item--file"
          >{{ t('scorePage.fileSource', { name: currentFileName }) }}</span
        >
        <button
          class="toolbar__btn"
          data-test="score-save-file"
          :disabled="status !== 'ready'"
          @click="saveCurrentFile">
          {{ t('scorePage.saveCurrentFile') }}
        </button>
        <button
          class="toolbar__btn"
          data-test="score-export-midi"
          :disabled="status !== 'ready'"
          :title="t('scorePage.exportMidiHint')"
          @click="exportCurrentMidi">
          {{ t('scorePage.exportMidi') }}
        </button>
        <button
          class="toolbar__btn"
          data-test="score-import-midi"
          title="MIDI"
          @click="pickMidiFile">
          {{ t('scorePage.importMidi') }}
        </button>
        <input
          ref="midiInput"
          class="toolbar__file-input"
          type="file"
          accept=".mid,.midi,audio/midi"
          data-test="score-midi-input"
          @change="onMidiFileChange" />
        <!-- 音频转谱：录音 -> 本机 MuScriptor -> MIDI -> 同一条 importMidi 链路 -->
        <button
          class="toolbar__btn"
          data-test="score-transcribe-audio"
          :disabled="transcribing"
          :title="t('scorePage.transcribeHint')"
          @click="pickAudioFile">
          {{ transcribing ? t('scorePage.transcribing') : t('scorePage.transcribeAudio') }}
        </button>
        <input
          ref="audioInput"
          class="toolbar__file-input"
          type="file"
          :accept="AUDIO_FILE_ACCEPT"
          data-test="score-audio-input"
          @change="onAudioFileChange" />
        <!-- 转谱引擎：状态点 + 启停/模型下载/token，收起在胶囊里 -->
        <DomTranscribeEnginePanel />
        <!-- 乐器分轨：六轨/四轨拆分，产物可试听、可一键转谱 -->
        <DomStemsPanel
          :transcribing="transcribing"
          @transcribe="onStemTranscribe" />
        <NuxtLink
          class="toolbar__btn toolbar__link"
          to="/scores"
          >{{ t('scorePage.navLibrary') }}</NuxtLink
        >
        <div class="toolbar__pager">
          <button
            class="toolbar__btn"
            data-test="score-first-page"
            :title="t('scorePage.firstPage')"
            :disabled="page <= 1"
            @click="goPage(1)">
            «
          </button>
          <button
            class="toolbar__btn"
            :disabled="page <= 1"
            @click="goPage(page - 1)">
            ‹
          </button>
          <div
            ref="jumperRef"
            class="page-jumper">
            <button
              class="toolbar__item page-jumper__trigger"
              data-test="score-page-jumper"
              :aria-expanded="jumperOpen"
              aria-haspopup="listbox"
              @click="jumperOpen = !jumperOpen">
              {{ t('scorePage.page', { current: page, total: totalPages }) }} ▾
            </button>
            <div
              v-show="jumperOpen"
              class="page-jumper__panel"
              role="listbox">
              <button
                v-for="n in totalPages"
                :key="n"
                class="page-jumper__item"
                :class="{ 'is-current': n === page }"
                role="option"
                :aria-selected="n === page"
                :data-test="`score-page-option-${n}`"
                @click="selectPage(n)">
                {{ n }}
              </button>
            </div>
          </div>
          <button
            class="toolbar__btn"
            :disabled="page >= totalPages"
            @click="goPage(page + 1)">
            ›
          </button>
          <button
            class="toolbar__btn"
            data-test="score-last-page"
            :title="t('scorePage.lastPage')"
            :disabled="page >= totalPages"
            @click="goPage(totalPages)">
            »
          </button>
        </div>
      </div>
    </header>

    <p
      v-if="status === 'loading'"
      class="hint">
      {{ t('scorePage.loading') }}
    </p>
    <p
      v-else-if="status === 'failed'"
      class="hint hint--error">
      {{ t(feedback.key) }}
    </p>
    <!-- 吉他谱：独立的六线谱页，与钢琴大谱表互不干扰（排在前面，切到吉他视图时优先生效） -->
    <div
      v-else-if="isTabView && tabScore"
      class="paper">
      <SvgTabPage
        :score="tabScore"
        :from-system="(page - 1) * systemsPerPage"
        :systems-per-page="systemsPerPage" />
    </div>
    <div
      v-else-if="score"
      class="paper">
      <SvgScorePage
        :score="score"
        :from-system="(page - 1) * systemsPerPage"
        :systems-per-page="systemsPerPage"
        :dynamics="dynamicPlacements"
        :highlighted="highlighted" />
    </div>
    <!-- 吉他谱的最简录入口（选弦 / 品位 / 拍位，落到 tabModel.addTabFret） -->
    <DomTabEditor
      v-if="isTabView && tabScore"
      :score="tabScore"
      :measure-index="(page - 1) * measuresPerPage"
      @add="onTabAdd"
      @remove="onTabRemove" />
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
import { importTranscribedMidi } from '@/composables/import/transcribedScore';
import { ensureEngineReady } from '@/composables/useTranscribeEngine';
import type { StemFile } from '@/composables/useStems';
import {
  AUDIO_FILE_ACCEPT,
  TranscribeError,
  transcribeAudioToMidi,
  type TranscribeFailureKind
} from '@/composables/import/audioTranscribe';
import { exportMidi } from '@/composables/import/midiExporter';
import {
  applyClefMarks,
  applySpellingMarks,
  type ClefMarkInput,
  type SpellingMarkInput
} from '@/composables/import/lyNotation';
import { applyNotations, type NotationInput } from '@/composables/import/articulations';
import { buildPlaybackPlan, type PlaybackPlan } from '@/composables/audio/playbackPlan';
import { createDynamicShape, countDynamicMarks, type DynamicMarkFile } from '@/composables/dynamics';
import { useTonePlayback, type PlaybackLoopMode } from '@/composables/audio/useTonePlayback';
import { measureTimings } from '@/composables/scoreTimeline';
import { initialBpm, type Score } from '@/composables/scoreModel';
import {
  addTabFret,
  createDemoTabScore,
  removeTabNote,
  type TabScore,
  type TabString
} from '@/composables/tab/tabModel';
import {
  buildScoreFileName,
  createConcertScoreFile,
  deriveScoreStats,
  isScoreFilePath,
  parseScoreFile,
  serializeScoreFile
} from '@/composables/scoreFile';
import { downloadBinaryFile, downloadTextFile } from '@/composables/downloadFile';
import dynamicsFile from '@/assets/data/pathetique-dynamics.json';
import notationFile from '@/assets/data/pathetique-notation.json';

// 不保活：210 小节 / 2375 音的谱面与播放计划常驻会长期占用内存。
definePageMeta({ keepalive: false });

const { t } = useI18n();
const route = useRoute();
const { isPlaying, currentEventIds, activeMeasure, play, stop, loopMode, setLoopMode } = useTonePlayback();

/** 每页 4 个系统 × 每系统 4 小节 = 16 小节（与原谱 PDF 的「一行 4 小节」一致，全曲 14 页）。 */
const systemsPerPage = 4;
const measuresPerPage = systemsPerPage * 4;

/**
 * 页面反馈的唯一状态源。
 *
 * 以前 `status`（加载态）、`errorKey`（失败文案）、`notice`（保存/加载即时提示）
 * 三套状态各改各的，失败路径有的只改 status、有的只改 notice，提示不一致。
 * 现在所有路径只写 `feedback`，模板从它派生 status / noticeKind / noticeText。
 */
type FeedbackKind = 'loading' | 'ready' | 'load-error' | 'save-success' | 'save-error';

interface Feedback {
  kind: FeedbackKind;
  /** i18n 词条 key；loading / ready 时为空。 */
  key: string;
  params?: Record<string, string>;
  /** 机器可读的失败细节（同时写进 console，便于排查）。 */
  detail?: string;
}

const feedback = ref<Feedback>({ kind: 'loading', key: 'scorePage.loading' });
const score = ref<Score | null>(null);
/** 导入 MIDI 的隐藏文件输入。 */
const midiInput = ref<HTMLInputElement | null>(null);
/** 音频转谱的隐藏文件输入与进行中状态。 */
const audioInput = ref<HTMLInputElement | null>(null);
/** 转谱阶段：先拉引擎，再转写（提示条按阶段换文案）。 */
const transcribeStage = ref<'idle' | 'engine' | 'transcribing'>('idle');
const transcribing = computed(() => transcribeStage.value !== 'idle');
/** 正在进行的那次转写请求（换文件时取消上一次）。 */
let transcribeAbort: AbortController | null = null;

/**
 * 视图模式：钢琴大谱表 / 吉他六线谱。
 *
 * 两套数据互斥地挂在同一个页面上，但**钢琴谱的加载、排版、播放状态完全不重构**：
 * 切到吉他视图只是换一个渲染组件，`score` / `plan` / `page` 原样保留，切回来即恢复。
 */
const viewMode = ref<'piano' | 'tab'>('piano');
const isTabView = computed(() => viewMode.value === 'tab');
/** 吉他谱（懒初始化：第一次切到吉他视图时装入示例数据）。 */
const tabScore = ref<TabScore | null>(null);
const plan = ref<PlaybackPlan | null>(null);
const page = ref(1);
const dynamicPlacements = ref<Array<{ tick: number; text: string; part?: 'up' | 'down' }>>([]);
const dynamicMarkCount = ref(0);
/** 从谱文件加载时显示文件名（默认 MIDI 路径为空）。 */
const currentFileName = ref('');
/** 当前谱所用的力度记号文件（保存当前谱时一并写进文件）。 */
const currentDynamics = ref<DynamicMarkFile | null>(null);

/** 页面加载态：只有 loading / failed 会挡住谱面，保存失败不影响已加载的谱。 */
const status = computed<'loading' | 'ready' | 'failed'>(() => {
  if (feedback.value.kind === 'loading') return 'loading';
  if (feedback.value.kind === 'load-error') return 'failed';
  return 'ready';
});

/** 工具栏提示的视觉类型（保存成功 / 任意失败 / 转写进行中）。 */
const noticeKind = computed<'idle' | 'success' | 'error' | 'busy'>(() => {
  if (transcribing.value) return 'busy';
  if (feedback.value.kind === 'save-success') return 'success';
  if (feedback.value.kind === 'load-error' || feedback.value.kind === 'save-error') return 'error';
  return 'idle';
});

const noticeText = computed<string>(() => {
  if (transcribeStage.value === 'engine') return t('scorePage.engineStartingHint');
  if (transcribeStage.value === 'transcribing') return t('scorePage.transcribing');
  return noticeKind.value === 'idle' ? '' : t(feedback.value.key, feedback.value.params ?? {});
});

/** 当前视图的小节总数（钢琴谱 / 吉他谱各自一套，分页因此各算各的）。 */
const measureTotal = computed(() =>
  isTabView.value ? (tabScore.value?.staves[0]?.measures.length ?? 0) : (score.value?.parts[0]?.measures.length ?? 0)
);
const totalPages = computed(() => Math.max(1, Math.ceil(measureTotal.value / measuresPerPage)));
const tempoLabel = computed(() => {
  const bpm = isTabView.value
    ? bpmOfTempoMap(tabScore.value?.tempoMap ?? [])
    : score.value
      ? initialBpm(score.value)
      : 0;
  return `♩=${bpm.toFixed(0)}`;
});
// 当前时刻所有正在发声的事件（和弦 / 左右手齐奏）；停止时为空数组。
// `slice()` 把 composable 暴露的只读数组还原成可写数组（props 类型要求 string[]）。
const highlighted = computed<string[]>(() => currentEventIds.value.slice());

/** 播放模式下拉：读引擎的 loopMode，写时走 setLoopMode（持久化到 localStorage）。 */
const loopModeProxy = computed<PlaybackLoopMode>({
  get: () => loopMode.value,
  set: value => setLoopMode(value)
});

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

/** 力度记号文本（上声部画在两谱表之间、下声部画在下方）：只画档位与文字记号，突强跟着音符走。 */
function buildDynamicLayer(current: Score, file: DynamicMarkFile) {
  const starts = measureStarts(current);
  const shape = createDynamicShape(file.marks, {
    ticksPerQuarter: current.ticksPerQuarter,
    measureStartTicks: starts
  });
  // 直接从记号文件换算 tick：这样能保留 `part`（决定画在哪一行），
  // 而 shape.placements 只带 (tick, text)。
  dynamicPlacements.value = file.marks
    .filter(mark => mark.kind !== 'accent')
    .map(mark => ({
      tick: (starts[mark.measure - 1] ?? 0) + Math.round(mark.offset * current.ticksPerQuarter),
      text: mark.text,
      part: mark.part
    }))
    .sort((a, b) => a.tick - b.tick);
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
        velocityAt: (measureIndex, offset) => shape.velocityFor(starts[measureIndex]! + offset)
      })
    : buildPlaybackPlan(next);
  score.value = next;
  currentDynamics.value = dynamics;
  page.value = 1;
  feedback.value = { kind: 'ready', key: '' };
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
  const response = await fetch(path);
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${path}`);
  const parsed = parseScoreFile(await response.text());
  if (!parsed.ok) {
    const detail = `${parsed.error}${parsed.detail ? `: ${parsed.detail}` : ''}`;
    feedback.value = { kind: 'load-error', key: 'scorePage.fileLoadFailed', detail };
    throw new Error(detail);
  }
  // 编辑器谱属于 `/`（那里才有音符编辑器），在乐谱页打开只会是一张空白谱。
  if (parsed.file.kind !== 'concert') {
    feedback.value = {
      kind: 'load-error',
      key: 'scorePage.fileNeedsEditor',
      detail: `unexpected file kind: ${parsed.file.kind}`
    };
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
      ...(currentDynamics.value ? { dynamics: currentDynamics.value } : {})
    },
    { title, source: currentFileName.value || 'score-page' }
  );
  const fileName = buildScoreFileName(title);
  const ok = downloadTextFile(serializeScoreFile(file), fileName);
  feedback.value = ok
    ? { kind: 'save-success', key: 'scorePage.saveSuccess', params: { name: fileName } }
    : { kind: 'save-error', key: 'scorePage.saveFailed' };
}

/** 把当前完整乐谱导出为标准 MIDI 文件并下载。 */
function exportCurrentMidi(): void {
  if (!score.value) return;
  const title = score.value.title || 'anon-score';
  const fileName = `${title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'anon-score'}.mid`;
  const ok = downloadBinaryFile(exportMidi(score.value, { title }), fileName);
  feedback.value = ok
    ? { kind: 'save-success', key: 'scorePage.exportMidiSuccess', params: { name: fileName } }
    : { kind: 'save-error', key: 'scorePage.exportMidiFailed' };
}

/** 触发 MIDI 文件选择器。 */
function pickMidiFile(): void {
  midiInput.value?.click();
}

/** 读用户选的 .mid 文件 -> importMidi -> 装填进页面（与默认谱同一条 applyScore 链路）。 */
async function onMidiFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { score: imported } = importMidi(bytes, { title: file.name.replace(/\.midi?$/i, '') });
    applyScore(imported, null);
    currentFileName.value = file.name;
    viewMode.value = 'piano';
    feedback.value = {
      kind: 'save-success',
      key: 'scorePage.importMidiSuccess',
      params: { name: file.name }
    };
  } catch {
    feedback.value = { kind: 'save-error', key: 'scorePage.importMidiFailed' };
  }
}

/** 触发音频文件选择器（转谱入口）。 */
function pickAudioFile(): void {
  if (transcribing.value) return;
  audioInput.value?.click();
}

/** 「转写中」的失败类型 -> 词条 key（细节仍写 `feedback.detail`，便于排查）。 */
const TRANSCRIBE_ERROR_KEYS: Record<TranscribeFailureKind, string> = {
  offline: 'scorePage.transcribeOffline',
  busy: 'scorePage.transcribeBusy',
  rejected: 'scorePage.transcribeRejected',
  empty: 'scorePage.transcribeEmpty',
  unknown: 'scorePage.transcribeFailed'
};

async function onAudioFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || transcribing.value) return;
  await transcribeFile(file);
}

/**
 * 分轨结果 -> 转谱：stem 在服务端是一个 URL，先取回字节再走同一条转谱链路。
 *
 * 这样「分轨 → 挑一轨 → 出谱」不需要用户手动下载再上传一次。
 */
async function onStemTranscribe(stem: StemFile): Promise<void> {
  if (transcribing.value) return;
  try {
    const response = await fetch(stem.url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const name = `${stem.stem}.wav`;
    await transcribeFile(new File([blob], name, { type: blob.type || 'audio/wav' }));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn('[transcribe] stem fetch failed:', detail);
    feedback.value = { kind: 'save-error', key: 'scorePage.transcribeOffline', detail };
  }
}

/**
 * 音频 -> 本机 MuScriptor 转写 -> MIDI 字节 -> 与手动导入完全相同的接管路径。
 *
 * 引擎不再需要用户自己开终端：先 `ensureEngineReady()`（没起就自动拉起，
 * 缺 token / 缺 uvx 会给出对应提示），就绪后才把音频送出去转写。
 */
async function transcribeFile(file: File): Promise<void> {
  transcribeStage.value = 'engine';
  feedback.value = { kind: 'ready', key: '' };
  let controller: AbortController | null = null;
  try {
    const engine = await ensureEngineReady();
    if (!engine.ok) {
      feedback.value = { kind: 'save-error', key: engine.reason };
      return;
    }
    transcribeStage.value = 'transcribing';
    controller = new AbortController();
    transcribeAbort = controller;
    const { bytes, title } = await transcribeAudioToMidi(file, { signal: controller.signal });
    // 转谱结果是演奏型 MIDI，必须先量化再记谱，否则一小节会被拆成好几个声部。
    const { score: imported } = importTranscribedMidi(bytes, { title });
    applyScore(imported, null);
    currentFileName.value = file.name;
    viewMode.value = 'piano';
    feedback.value = {
      kind: 'save-success',
      key: 'scorePage.transcribeSuccess',
      params: { name: file.name }
    };
  } catch (error) {
    const kind = error instanceof TranscribeError ? error.kind : 'unknown';
    const detail = error instanceof Error ? error.message : String(error);
    console.warn('[transcribe] audio -> midi failed:', detail);
    feedback.value = { kind: 'save-error', key: TRANSCRIBE_ERROR_KEYS[kind], detail };
  } finally {
    if (controller && transcribeAbort === controller) transcribeAbort = null;
    transcribeStage.value = 'idle';
  }
}

/** tempo map -> BPM（吉他谱没有 `initialBpm` 的 Part 结构，直接按第一项换算）。 */
function bpmOfTempoMap(tempoMap: Array<{ usPerQuarter: number }>): number {
  const first = tempoMap[0];
  return first && first.usPerQuarter > 0 ? 60_000_000 / first.usPerQuarter : 0;
}

/** 切回钢琴谱：吉他谱的状态原样保留，切回来还能继续编辑。 */
function showPiano(): void {
  viewMode.value = 'piano';
  page.value = Math.min(page.value, totalPages.value);
}

/** 切到吉他谱：第一次进入时装示例数据（不含网络请求，纯本地）。 */
function showTab(): void {
  if (!tabScore.value) tabScore.value = createDemoTabScore();
  viewMode.value = 'tab';
  page.value = Math.min(page.value, totalPages.value);
}

/** 录入一个品位数字（同拍位自动并成和弦，见 tabModel.addTabFret）。 */
function onTabAdd(payload: {
  measureIndex: number;
  string: TabString;
  fret: number;
  offset: number;
  duration: { num: number; den: number };
}): void {
  if (!tabScore.value) return;
  tabScore.value = addTabFret(tabScore.value, payload);
}

/** 删除当前小节里的一个事件。 */
function onTabRemove(payload: { measureIndex: number; noteId: string }): void {
  if (!tabScore.value) return;
  tabScore.value = removeTabNote(tabScore.value, payload.measureIndex, payload.noteId);
}

onMounted(async () => {
  const query = route.query.file;
  const requested = Array.isArray(query) ? query[0] : query;
  try {
    if (requested !== undefined) {
      // 参数来自 URL：只放行内置谱目录下的 JSON，别的一律当坏参数。
      if (!isScoreFilePath(requested)) {
        feedback.value = {
          kind: 'load-error',
          key: 'scorePage.fileLoadFailed',
          detail: `rejected file query: ${String(requested)}`
        };
        console.error('[score] rejected file query', { requested });
        return;
      }
      await loadScoreFile(requested);
      return;
    }
    await loadDefaultScore();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // 具体原因已由 loadScoreFile 写入（fileLoadFailed / fileNeedsEditor）时保留它；
    // 否则用默认词条——默认 MIDI 路径失败与文件路径失败是两件事。
    if (feedback.value.kind !== 'load-error') {
      feedback.value = {
        kind: 'load-error',
        key: requested !== undefined ? 'scorePage.fileLoadFailed' : 'scorePage.failed',
        detail
      };
    }
    console.error('[score] failed to load score', { requested, error });
  }
});

/** 播放 / 停止。播放从当前页的第一个小节开始，方便对照谱面听。 */
function toggle(): void {
  if (isTabView.value) return;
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

/** 页码下拉：点页码弹出全部页，点外部 / ESC 关闭，切页后关闭。 */
const jumperOpen = ref(false);
const jumperRef = ref<HTMLElement | undefined>();

function selectPage(next: number): void {
  goPage(next);
  jumperOpen.value = false;
}

function onDocumentClick(event: MouseEvent): void {
  if (!jumperOpen.value) return;
  const root = jumperRef.value;
  if (root && event.target instanceof Node && !root.contains(event.target)) jumperOpen.value = false;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') jumperOpen.value = false;
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onKeydown);
});

onUnmounted(() => {
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onKeydown);
});

/** 播放跨页时自动翻页，谱面始终跟着音乐走。 */
watch(activeMeasure, measure => {
  if (measure === null || !isPlaying.value) return;
  const next = Math.floor(measure / measuresPerPage) + 1;
  if (next !== page.value) page.value = Math.min(totalPages.value, next);
});
</script>

<style lang="scss" scoped>
.score-view {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto; // 让出 .layout 顶条（导航）高度后再占满剩余空间
  min-height: 0;
  background: var(--bg);
}

.toolbar {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.6rem 1.1rem;
  background: var(--surface);
  border-bottom: 1px solid var(--line);
  font-size: 0.8rem;

  // 两排控制：上排「怎么放/怎么播」，下排「存什么/翻到哪」
  &__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;

    &--actions {
      padding-top: 0.45rem;
      border-top: 1px dashed var(--line);
    }
  }

  &__btn {
    height: var(--control-h);
    padding: 0 0.7rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--ink-2);
    font-size: 0.8rem;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background 0.15s var(--ease),
      border-color 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover:not(:disabled) {
      color: var(--ink);
      background: var(--surface-3);
      border-color: var(--ink-3);
    }

    &:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    // 主操作：播放
    &--primary {
      color: var(--ink-inverse);
      background: var(--accent);
      border-color: var(--accent);
      font-weight: 600;
      box-shadow: 0 1px 2px rgba(47, 95, 168, 0.24);

      &:hover:not(:disabled) {
        color: var(--ink-inverse);
        background: var(--accent-hover);
        border-color: var(--accent-hover);
      }
    }
  }

  // 谱面元信息：浅底胶囊，弱于按钮，不抢视线
  &__item {
    display: inline-flex;
    align-items: center;
    height: var(--control-h-sm);
    padding: 0 0.55rem;
    font-size: 0.72rem;
    color: var(--ink-2);
    background: var(--surface-3);
    border-radius: var(--radius-pill);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;

    &--file {
      max-width: 15rem;
      overflow: hidden;
      text-overflow: ellipsis;
      display: inline-block;
      line-height: var(--control-h-sm);
      background: var(--accent-soft);
      color: var(--accent);
    }
  }

  // MIDI 导入文件输入：隐藏但保留在 DOM，供按钮代理点击与测试定位。
  &__file-input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }

  // 播放模式下拉
  &__select {
    height: var(--control-h);
    padding: 0 0.4rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.78rem;
    cursor: pointer;

    &:hover:not(:disabled) {
      border-color: var(--ink-3);
    }

    &:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
  }

  &__notice {
    font-size: 0.72rem;
    color: var(--ink-3);
    white-space: nowrap;

    &:not(:empty) {
      padding: 0.2rem 0.5rem;
      border-radius: var(--radius-pill);
    }

    &--success {
      color: var(--ok);
      background: var(--ok-soft);
    }

    &--error {
      color: var(--danger);
      background: var(--danger-soft);
    }

    // 转写进行中：用强调色，和「成功/失败」区分开
    &--busy {
      color: var(--accent);
      background: var(--accent-soft);
    }
  }

  // NuxtLink 复用了 __btn 的外观，这里只去掉链接下划线
  &__link {
    display: inline-flex;
    align-items: center;
    text-decoration: none;
    color: var(--ink-2);
  }

  &__spacer {
    flex: 1 1 auto;
    min-width: 0.5rem;
  }

  // 翻页簇：整组不拆行，图标按钮压成胶囊
  &__pager {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    background: var(--surface-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);

    .toolbar__btn {
      height: calc(var(--control-h) - 2px);
      min-width: calc(var(--control-h) - 2px);
      padding: 0 0.35rem;
      background: transparent;
      border-color: transparent;
      border-radius: var(--radius-pill);

      &:hover:not(:disabled) {
        background: var(--surface);
        border-color: var(--line);
      }
    }

    .toolbar__item {
      background: var(--surface);
      height: calc(var(--control-h) - 6px);
    }
  }

  // 钢琴谱 / 吉他谱视图切换：胶囊底座 + 白色滑块
  &__switch {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    background: var(--surface-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);

    .toolbar__btn {
      border-color: transparent;
      background: transparent;
      border-radius: var(--radius-pill);
      height: calc(var(--control-h) - 2px);
      padding: 0 0.75rem;
    }

    .is-active {
      color: var(--accent);
      background: var(--surface);
      border-color: var(--line);
      font-weight: 600;
      box-shadow: var(--shadow-1);
    }
  }
}

.page-jumper {
  position: relative;

  &__trigger {
    cursor: pointer;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--ink);
    font-weight: 500;

    &:hover {
      border-color: var(--ink-3);
      background: var(--surface-3);
    }
  }

  &__panel {
    position: absolute;
    top: calc(100% + 0.35rem);
    left: 50%;
    transform: translateX(-50%);
    z-index: 80;
    display: grid;
    grid-template-columns: repeat(7, 1.8rem);
    gap: 0.2rem;
    max-height: 14rem;
    overflow-y: auto;
    padding: 0.45rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-2);
  }

  &__item {
    height: 1.7rem;
    padding: 0;
    border: none;
    border-radius: var(--radius-xs);
    background: transparent;
    color: var(--ink-2);
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    cursor: pointer;

    &:hover {
      background: var(--surface-3);
      color: var(--ink);
    }

    &.is-current {
      background: var(--accent);
      color: var(--ink-inverse);
      font-weight: 600;
    }
  }
}

.hint {
  padding: 1.5rem 1.1rem;
  color: var(--ink-3);
  font-size: 0.85rem;

  &--error {
    color: var(--danger);
  }
}

// 谱面 = 一张纸：白底、圆角、投影，浮在暖灰画布上
.paper {
  flex: 1;
  min-height: 0;
  overflow: auto;
  margin: 1rem 1.25rem 1.5rem;
  padding: 1.75rem 2rem;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-2);
}
</style>
