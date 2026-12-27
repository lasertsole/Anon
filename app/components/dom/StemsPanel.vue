<template>
  <div
    ref="rootEl"
    class="stems">
    <button
      class="toolbar__btn stems__chip"
      :data-state="state"
      data-test="score-stems-chip"
      :aria-expanded="open"
      :title="t('scorePage.stemsHint')"
      @click="toggle">
      <span class="stems__dot"></span>
      {{ t('scorePage.stems') }}
    </button>

    <div
      v-if="open"
      class="stems__panel"
      :class="{ 'stems__panel--right': alignRight }"
      data-test="score-stems-panel"
      @click.stop>
      <div class="stems__head">
        <span
          class="stems__state"
          :data-state="state"
          >{{ stateText }}</span
        >
        <button
          v-if="running"
          class="ui-btn stems__action"
          data-test="score-stems-stop"
          :disabled="Boolean(busy)"
          @click="onStop">
          {{ t('scorePage.stemsStop') }}
        </button>
      </div>

      <!-- 模型：六轨（含吉他/钢琴）默认，四轨细分为备选 -->
      <div class="stems__row">
        <select
          v-model="model"
          class="ui-select stems__select"
          data-test="score-stems-model"
          :disabled="running">
          <option
            v-for="item in models"
            :key="item.id"
            :value="item.id">
            {{ item.id }}
          </option>
        </select>
        <button
          class="ui-btn ui-btn--primary stems__action"
          data-test="score-stems-pick"
          :disabled="running || Boolean(busy)"
          @click="pickFile">
          {{ t('scorePage.stemsPick') }}
        </button>
      </div>
      <p class="stems__hint">{{ currentModel?.note ?? '' }}</p>

      <!-- 权重：下没下、占多大、去哪下（项目目录里，不进版本库） -->
      <div class="stems__weights">
        <span
          class="stems__weights-text"
          data-test="score-stems-weights">
          {{
            currentModel?.downloaded
              ? t('scorePage.stemsWeightsReady', { size: formatBytes(currentModel?.bytes ?? 0) })
              : t('scorePage.stemsWeightsMissing')
          }}
        </span>
        <button
          v-if="!currentModel?.downloaded"
          class="ui-btn stems__mini"
          data-test="score-stems-download"
          :disabled="running || downloadRunning || Boolean(busy)"
          @click="onDownload">
          {{ downloadRunning ? t('scorePage.stemsDownloading') : t('scorePage.stemsDownload') }}
        </button>
      </div>
      <p
        v-if="status?.modelsRoot"
        class="stems__path"
        :title="status.modelsRoot">
        {{ t('scorePage.modelDir', { path: status.modelsRoot }) }}
      </p>
      <input
        ref="fileInput"
        class="stems__input"
        type="file"
        :accept="STEM_FILE_ACCEPT"
        data-test="score-stems-input"
        @change="onFileChange" />

      <!-- 权重下载的进度条：字节数 / 仓库总字节 -->
      <div
        v-if="downloadRunning"
        class="stems__progress"
        data-test="score-stems-download-progress">
        <div
          class="stems__bar"
          :class="{ 'stems__bar--indeterminate': downloadPercentValue === 0 }">
          <span :style="{ width: `${downloadPercentValue === 0 ? 30 : downloadPercentValue}%` }"></span>
        </div>
        <span class="stems__elapsed">
          {{ formatBytes(download?.bytes ?? 0)
          }}<template v-if="(download?.total ?? 0) > 0"> / {{ formatBytes(download?.total ?? 0) }}</template> ·
          <template v-if="downloadPercentValue > 0">
            {{ t('scorePage.stemsPhaseDownload', { percent: downloadPercentValue }) }}
          </template>
          <template v-else>{{ t('scorePage.stemsDownloading') }}</template>
        </span>
        <span class="stems__log">{{ downloadLog }}</span>
      </div>
      <p
        v-if="download?.state === 'error' && download.error && download.error !== 'cancelled'"
        class="stems__err">
        {{ download.error }}
      </p>

      <div
        v-if="running"
        class="stems__progress">
        <div class="stems__bar">
          <span :style="{ width: `${progress}%` }"></span>
        </div>
        <span class="stems__elapsed">{{ elapsedText }} · {{ phaseText }}</span>
        <span class="stems__log">{{ lastLog }}</span>
      </div>
      <p
        v-if="job?.state === 'error'"
        class="stems__err">
        {{ job.error }}
      </p>
      <p
        v-if="status && !status.tools.uvx"
        class="stems__err">
        {{ t('scorePage.stemsNoUvx') }}
      </p>

      <!-- 结果：每轨一条，可试听 / 下载 / 送去转谱 -->
      <ul
        v-if="stems.length"
        class="stems__list"
        data-test="score-stems-list">
        <li
          v-for="item in stems"
          :key="item.stem"
          class="stems__item">
          <span class="stems__label">{{ item.label }}</span>
          <span class="stems__size">{{ formatBytes(item.bytes) }}</span>
          <audio
            class="stems__audio"
            :src="item.url"
            controls
            preload="none"></audio>
          <button
            class="ui-btn stems__mini"
            :data-test="`score-stems-transcribe-${item.stem}`"
            :disabled="Boolean(busy) || transcribing"
            @click="emit('transcribe', item)">
            {{ t('scorePage.stemsTranscribe') }}
          </button>
        </li>
      </ul>
      <p
        v-else-if="job?.state === 'done'"
        class="stems__hint">
        {{ t('scorePage.stemsEmpty') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 乐器分轨面板：工具栏上一个胶囊，展开后选模型、选音频、看进度、试听各轨。
 *
 * 分轨本身在服务端跑（demucs 一次性进程），这里只管上传和轮询；
 * 「转谱」按钮把 stem 的 URL 抛给父组件，由它走既有的音频转谱链路。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { downloadPercent, formatBytes } from '@/composables/transcribeEngineView';
import { STEM_FILE_ACCEPT, stemsShouldPoll, useStems, type StemFile } from '@/composables/useStems';

const emit = defineEmits<{ transcribe: [file: StemFile] }>();
defineProps<{ transcribing?: boolean }>();

const { t } = useI18n();
const { status, busy, refresh, separate, downloadWeights, stop } = useStems();

const rootEl = ref<HTMLElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const open = ref(false);
const model = ref('htdemucs_6s');
const alignRight = ref(false);
/** 上传失败的本地提示（服务端 400/413 的原文）。 */
const localError = ref('');

const models = computed(() => status.value?.models ?? []);
const currentModel = computed(() => models.value.find(item => item.id === model.value));
const job = computed(() => status.value?.job ?? null);
const stems = computed(() => status.value?.stems ?? []);
const running = computed(() => job.value?.state === 'running');
const state = computed(() => {
  if (localError.value) return 'error';
  return job.value?.state ?? 'idle';
});
const stateText = computed(() => {
  if (localError.value) return t('scorePage.stemsFailed');
  if (!job.value) return t('scorePage.stems');
  if (job.value.state === 'running') return t('scorePage.stemsRunning');
  if (job.value.state === 'error') return t('scorePage.stemsFailed');
  return t('scorePage.stemsDone', { name: job.value.source });
});
const lastLog = computed(() => job.value?.logs?.slice(-1)[0] ?? '');
const progress = computed(() => job.value?.progress ?? 0);
const phaseText = computed(() => {
  const percent = progress.value;
  const phase = job.value?.phase ?? 'separate';
  return phase === 'download'
    ? t('scorePage.stemsPhaseDownload', { percent })
    : t('scorePage.stemsPhaseSeparate', { percent });
});
/** 权重下载任务（进度条用它，和分轨任务分开）。 */
const download = computed(() => status.value?.download ?? null);
const downloadRunning = computed(() => download.value?.state === 'running');
const downloadPercentValue = computed(() => downloadPercent(download.value));
/** 下载日志最后一行（hf 的警告/报错都在这里，比一直空着好）。 */
const downloadLog = computed(() => download.value?.logs?.slice(-1)[0] ?? '');
const elapsedText = computed(() => {
  const start = job.value?.startedAt ?? 0;
  return start ? `${Math.max(0, Math.round((now.value - start) / 1000))}s` : '';
});

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

function updateAlign(): void {
  const el = rootEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const panel = Math.min(26 * 16, window.innerWidth * 0.9);
  alignRight.value = rect.left + panel > window.innerWidth - 8;
}

function toggle(): void {
  open.value = !open.value;
  if (open.value) {
    updateAlign();
    void refresh().then(() => {
      const preferred = status.value?.models?.[0]?.id;
      if (preferred && !job.value) model.value = preferred;
    });
  }
}

function pickFile(): void {
  if (running.value) return;
  localError.value = '';
  fileInput.value?.click();
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  localError.value = '';
  const result = await separate(file, model.value);
  if (!result.ok) localError.value = result.error;
}

async function onStop(): Promise<void> {
  await stop();
}

async function onDownload(): Promise<void> {
  localError.value = '';
  const result = await downloadWeights(model.value);
  if (!result.ok) localError.value = result.error;
  await refresh();
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!open.value) return;
  const target = event.target as Node | null;
  if (target && rootEl.value?.contains(target)) return;
  open.value = false;
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') open.value = false;
}

onMounted(() => {
  window.document.addEventListener('pointerdown', onDocumentPointerDown);
  window.document.addEventListener('keydown', onDocumentKeydown);
  window.addEventListener('resize', updateAlign);
  void refresh().then(() => {
    const preferred = status.value?.models?.[0]?.id;
    if (preferred && !job.value) model.value = preferred;
  });
  timer = setInterval(() => {
    now.value = Date.now();
    if (!open.value && !stemsShouldPoll(status.value)) return;
    void refresh();
  }, 2000);
});

onBeforeUnmount(() => {
  window.document.removeEventListener('pointerdown', onDocumentPointerDown);
  window.document.removeEventListener('keydown', onDocumentKeydown);
  window.removeEventListener('resize', updateAlign);
  if (timer) clearInterval(timer);
  timer = null;
});
</script>

<style scoped lang="scss">
.stems {
  position: relative;
  display: inline-flex;

  &__chip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }

  &__dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ink-4, #ada79c);
    flex: 0 0 auto;
  }

  &__chip[data-state='running'] &__dot {
    background: var(--accent);
    animation: stems-pulse 1.4s ease-in-out infinite;
  }

  &__chip[data-state='done'] &__dot {
    background: var(--ok);
  }

  &__chip[data-state='error'] &__dot {
    background: var(--danger);
  }

  &__panel {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 30;
    width: min(26rem, 90vw);
    padding: 0.7rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-md, 10px);
    box-shadow: var(--shadow-2, 0 10px 28px rgb(0 0 0 / 12%));

    &--right {
      left: auto;
      right: 0;
    }
  }

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  &__state {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;

    &[data-state='done'] {
      color: var(--ok);
    }

    &[data-state='error'] {
      color: var(--danger);
    }
  }

  &__row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  &__select {
    flex: 1 1 10rem;
    min-width: 0;
  }

  &__action {
    flex: 0 0 auto;
  }

  &__input {
    display: none;
  }

  &__hint {
    margin: 0;
    font-size: 0.72rem;
    color: var(--ink-3);
    line-height: 1.4;
    word-break: break-word;
  }

  &__weights {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
  }

  &__weights-text {
    font-size: 0.72rem;
    color: var(--ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__path {
    margin: 0;
    font-size: 0.68rem;
    color: var(--ink-4, #ada79c);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__progress {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: 0.72rem;
    color: var(--ink-3);
  }

  &__bar {
    position: relative;
    height: 6px;
    border-radius: 999px;
    background: var(--line);
    overflow: hidden;

    span {
      display: block;
      height: 100%;
      background: var(--accent);
      transition: width 0.3s ease;
    }
  }

  &__elapsed {
    font-variant-numeric: tabular-nums;
  }

  /* 百分比还算不出来时（刚连上、总字节未知）让条子缓慢滑，别像卡住 */
  &__bar--indeterminate span {
    animation: stems-slide 1.4s ease-in-out infinite;
  }

  &__log {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0.85;
  }

  &__err {
    margin: 0;
    font-size: 0.72rem;
    color: var(--danger);
    word-break: break-word;
  }

  &__list {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  &__item {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  &__label {
    flex: 0 0 2.8rem;
    font-size: 0.76rem;
    color: var(--ink-2);
  }

  &__size {
    flex: 0 0 auto;
    font-size: 0.68rem;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }

  &__audio {
    flex: 1 1 auto;
    min-width: 0;
    height: 28px;
  }

  &__mini {
    flex: 0 0 auto;
    font-size: 0.72rem;
    padding: 0.15rem 0.45rem;
  }
}

@keyframes stems-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

@keyframes stems-slide {
  0% {
    margin-left: 0;
  }
  50% {
    margin-left: 70%;
  }
  100% {
    margin-left: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .stems__chip[data-state='running'] .stems__dot {
    animation: none;
  }
}
</style>
