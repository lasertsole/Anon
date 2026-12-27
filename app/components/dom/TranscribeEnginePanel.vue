<template>
  <div
    ref="rootEl"
    class="engine">
    <button
      class="toolbar__btn engine__chip"
      :data-state="engineState"
      data-test="score-engine-chip"
      :aria-expanded="open"
      :title="t(stateKey)"
      @click="toggle">
      <span class="engine__dot"></span>
      {{ t('scorePage.engine') }}
    </button>

    <div
      v-if="open"
      class="engine__panel"
      :class="{ 'engine__panel--right': alignRight }"
      data-test="score-engine-panel"
      @click.stop>
      <div class="engine__head">
        <span
          class="engine__state"
          :data-state="engineState"
          >{{ t(stateKey) }}</span
        >
        <button
          v-if="engineState !== 'ready'"
          class="ui-btn ui-btn--primary engine__action"
          data-test="score-engine-start"
          :disabled="Boolean(busy) || engineState === 'starting'"
          @click="onStart">
          {{ t('scorePage.engineStart') }}
        </button>
        <button
          v-else
          class="ui-btn engine__action"
          data-test="score-engine-stop"
          :disabled="Boolean(busy)"
          @click="onStop">
          {{ t('scorePage.engineStop') }}
        </button>
      </div>

      <p
        v-if="status?.error && status.error !== 'hf-token-missing'"
        class="engine__err">
        {{ status.error }}
      </p>

      <!-- 模型：选规格 -> 看落盘情况 -> 一键下载（gated 权重，需要 token） -->
      <div class="engine__row">
        <select
          v-model="model"
          class="ui-select engine__select"
          data-test="score-engine-model">
          <option
            v-for="item in models"
            :key="item.size"
            :value="item.size">
            {{ MODEL_LABELS[item.size] }}{{ item.downloaded ? ' ✓' : '' }}
          </option>
        </select>
        <button
          class="ui-btn engine__action"
          data-test="score-engine-download"
          :disabled="Boolean(busy) || currentModel?.downloaded || downloadRunning"
          @click="onDownload">
          {{ downloadRunning ? t('scorePage.engineDownloading') : t('scorePage.engineDownload') }}
        </button>
      </div>

      <div
        v-if="download && download.state !== 'idle'"
        class="engine__progress">
        <div class="engine__bar">
          <span :style="{ width: `${percent ?? 0}%` }"></span>
        </div>
        <span
          class="engine__bytes"
          data-test="score-engine-progress">
          {{ formatBytes(download.bytes)
          }}<template v-if="download.total > 0"> / {{ formatBytes(download.total) }}</template>
          <template v-if="percent !== null"> · {{ percent }}%</template>
        </span>
      </div>
      <p
        v-if="download?.state === 'error'"
        class="engine__err">
        {{ download.error }}
      </p>

      <!-- token + 镜像：CC BY-NC 4.0 gated，必须有 HF token；国内直连下载常超时，可填镜像 -->
      <div class="engine__row">
        <input
          v-model="token"
          class="ui-select engine__token"
          type="password"
          autocomplete="off"
          spellcheck="false"
          data-test="score-engine-token"
          :placeholder="status?.token.present ? status.token.masked : t('scorePage.engineTokenPlaceholder')" />
        <input
          v-model="endpoint"
          class="ui-select engine__token"
          type="text"
          autocomplete="off"
          spellcheck="false"
          data-test="score-engine-endpoint"
          :placeholder="status?.endpoint || t('scorePage.engineEndpointPlaceholder')" />
        <button
          class="ui-btn engine__action"
          data-test="score-engine-config-save"
          :disabled="Boolean(busy) || (!token.trim() && !endpoint.trim())"
          @click="onSaveConfig">
          {{ t('scorePage.engineTokenSave') }}
        </button>
      </div>

      <p class="engine__hint">
        {{ t('scorePage.engineTokenHint') }}
        <a
          class="engine__link"
          href="https://huggingface.co/MuScriptor/muscriptor-medium"
          target="_blank"
          rel="noreferrer">
          huggingface.co/MuScriptor
        </a>
      </p>
      <p class="engine__hint">{{ t('scorePage.engineEndpointHint') }}</p>
      <p
        v-if="status?.modelsRoot"
        class="engine__path"
        data-test="score-engine-models-root"
        :title="status.modelsRoot">
        {{ t('scorePage.modelDir', { path: status.modelsRoot }) }}
      </p>
      <p
        v-if="status && !status.tools.uvx"
        class="engine__err">
        {{ t('scorePage.engineNoUv') }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 转谱引擎面板：把「本机 MuScriptor」变成 Anon 里的一个状态点。
 *
 * 交互只有三件事：启动/停止服务、下载模型权重、填 HuggingFace token。
 * 面板收在工具栏的一个小胶囊里，默认不展开，避免又变成一排设置项。
 */
import type { ModelSize } from '~~/server/utils/muscriptor-engine';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useTranscribeEngine } from '@/composables/useTranscribeEngine';
import {
  MODEL_LABELS,
  downloadPercent,
  engineStateKey,
  formatBytes,
  shouldPoll
} from '@/composables/transcribeEngineView';

const { t } = useI18n();
const { status, busy, refresh, start, stop, download: startDownload, saveConfig } = useTranscribeEngine();

const rootEl = ref<HTMLElement | null>(null);
const open = ref(false);
const token = ref('');
const endpoint = ref('');
const model = ref<ModelSize>('medium');
/** 胶囊靠右时面板往左展开，否则会顶出视口（窄屏必踩）。 */
const alignRight = ref(false);

const models = computed(() => status.value?.models ?? []);
const engineState = computed(() => status.value?.state ?? 'stopped');
const stateKey = computed(() => engineStateKey(engineState.value, status.value?.error ?? ''));
const currentModel = computed(() => models.value.find(item => item.size === model.value));
/** 引擎侧上报的下载任务（进度条用它）。 */
const download = computed(() => status.value?.download ?? null);
const downloadRunning = computed(() => download.value?.state === 'running');
const percent = computed(() => downloadPercent(download.value));

let timer: ReturnType<typeof setInterval> | null = null;

/** 面板开着或引擎正在启动/下载时保持轮询，其余情况不打扰后端。 */
function kickPolling(): void {
  if (timer) return;
  timer = setInterval(() => {
    if (!open.value && !shouldPoll(status.value)) return;
    void refresh();
  }, 2000);
}

/** 面板宽约 24rem：右侧放不下就改成贴右边展开。 */
function updateAlign(): void {
  const el = rootEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const panel = Math.min(24 * 16, window.innerWidth * 0.88);
  alignRight.value = rect.left + panel > window.innerWidth - 8;
}

function toggle(): void {
  open.value = !open.value;
  if (open.value) {
    updateAlign();
    void refresh().then(() => {
      if (status.value?.model) model.value = status.value.model;
    });
  }
}

async function onStart(): Promise<void> {
  await start(model.value);
}

async function onStop(): Promise<void> {
  await stop();
}

async function onDownload(): Promise<void> {
  await startDownload(model.value);
}

async function onSaveConfig(): Promise<void> {
  const patch: { token?: string; endpoint?: string } = {};
  if (token.value.trim()) patch.token = token.value.trim();
  if (endpoint.value.trim()) patch.endpoint = endpoint.value.trim();
  if (!patch.token && !patch.endpoint) return;
  const ok = await saveConfig(patch);
  if (ok) {
    token.value = '';
    endpoint.value = '';
  }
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
    if (status.value?.model) model.value = status.value.model;
  });
  kickPolling();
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
.engine {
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

  &__chip[data-state='ready'] &__dot {
    background: var(--ok);
  }

  &__chip[data-state='starting'] &__dot {
    background: var(--accent);
    animation: engine-pulse 1.4s ease-in-out infinite;
  }

  &__chip[data-state='error'] &__dot {
    background: var(--danger);
  }

  &__panel {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 30;
    width: min(24rem, 88vw);
    padding: 0.7rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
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

    &[data-state='ready'] {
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
    flex-wrap: wrap;
  }

  &__select {
    flex: 1 1 9rem;
    min-width: 0;
  }

  &__token {
    flex: 1 1 10rem;
    min-width: 0;
  }

  &__action {
    flex: 0 0 auto;
  }

  &__progress {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  &__bar {
    position: relative;
    flex: 1 1 auto;
    height: 6px;
    border-radius: 999px;
    background: var(--line);
    overflow: hidden;

    span {
      display: block;
      height: 100%;
      width: 0;
      background: var(--accent);
      transition: width 0.3s ease;
    }
  }

  &__bytes {
    font-size: 0.72rem;
    color: var(--ink-3);
    white-space: nowrap;
  }

  &__err {
    margin: 0;
    font-size: 0.72rem;
    color: var(--danger);
    word-break: break-word;
  }

  &__hint {
    margin: 0;
    font-size: 0.72rem;
    color: var(--ink-3);
    line-height: 1.4;
  }

  &__path {
    margin: 0;
    font-size: 0.68rem;
    color: var(--ink-4, #ada79c);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__link {
    color: var(--accent);
    text-decoration: none;

    &:hover {
      text-decoration: underline;
    }
  }
}

@keyframes engine-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .engine__chip[data-state='starting'] .engine__dot {
    animation: none;
  }
}
</style>
