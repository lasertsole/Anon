<template>
  <div
    class="file-bar"
    :class="{ 'file-bar--collapsed': collapsed }">
    <div
      class="file-bar__title"
      @click="collapsed = !collapsed">
      {{ t('scorePage.filePanel') }}
      <span
        class="file-bar__count"
        data-test="score-file-kind"
        >{{ kindText }}</span
      >
      <span class="file-bar__fold">{{ collapsed ? '▸' : '▾' }}</span>
    </div>

    <div
      v-show="!collapsed"
      class="file-bar__body">
      <label class="file-bar__row">
        <span>{{ t('scorePage.titleLabel') }}</span>
        <input
          v-model="title"
          type="text"
          maxlength="60"
          :placeholder="t('scorePage.editorTitleDefault')" />
      </label>

      <div class="file-bar__actions">
        <button
          class="file-bar__btn"
          data-test="score-file-save"
          @click="save">
          {{ t('scorePage.saveFile') }}
        </button>
        <button
          class="file-bar__btn"
          data-test="score-file-open"
          @click="pickFile">
          {{ t('scorePage.openFile') }}
        </button>
      </div>

      <div class="file-bar__actions">
        <button
          class="file-bar__btn"
          data-test="score-file-export-midi"
          :disabled="props.instrument === 'drum' || props.viewMode === 'tab'"
          :title="t('scorePage.exportMidiHint')"
          @click="exportMidiFile">
          {{ t('scorePage.exportMidi') }}
        </button>
      </div>

      <!-- 打开谱文件：浏览器原生文件选择器，只挑 JSON -->
      <input
        ref="fileInput"
        class="file-bar__input"
        type="file"
        accept=".json,application/json"
        data-test="score-file-input"
        @change="onFileChange" />

      <p
        class="file-bar__status"
        :class="`file-bar__status--${status.kind}`"
        role="status"
        aria-live="polite">
        {{ statusText }}
        <span
          v-if="detail"
          class="file-bar__detail"
          >({{ detail }})</span
        >
      </p>
    </div>
  </div>
</template>

<script lang="ts" setup>
/**
 * 编辑器谱的「保存 / 打开」面板。
 *
 * - 保存：钢琴视图 `useScore.snapshot()` -> `kind:'editor'`；吉他视图
 *   `createTabScoreFile(tabScore)` -> `kind:'tab'`；都走 Blob 下载（`.anon.json`）；
 * - 打开：`<input type="file">` -> `parseScoreFile()` -> 按 kind 分流：
 *   `editor` restore 回编辑器并切回钢琴视图；`tab` 抛给页面层装进吉他视图并切过去；
 *   `concert` 没有对应的本地路径，给一条明确的错误提示
 *   （而不是「静默失败」或跳一个不存在的 `?file=` 路径）。
 *
 * 所有文案走中央四语字典，状态行用 `role="status"` + `aria-live="polite"` 播报。
 */
import { watch, type PropType } from 'vue';
import { useScore } from '@/composables/useScore';
import { documentToScore } from '@/composables/editor/editorDocument';
import { exportMidi } from '@/composables/import/midiExporter';
import {
  buildScoreFileName,
  createDrumScoreFile,
  createEditorScoreFile,
  createTabScoreFile,
  parseScoreFile,
  serializeScoreFile,
  type ScoreFileInstrument
} from '@/composables/scoreFile';
import type { DrumScore } from '@/composables/drum/drumModel';
import type { TabScore } from '@/composables/tab/tabModel';
import { downloadBinaryFile, downloadTextFile } from '@/composables/downloadFile';

const props = defineProps({
  /** 当前编辑器视图；决定保存哪一种 kind 的文件。 */
  viewMode: { type: String as PropType<'piano' | 'tab'>, default: 'piano' },
  /** 当前乐器档位（贝斯复用 editor 文件，鼓用独立的 drum 文件）。 */
  instrument: { type: String as PropType<ScoreFileInstrument>, default: 'piano' },
  /** 吉他视图的工作副本（非吉他视图下为 null）。 */
  tabScore: { type: Object as PropType<TabScore | null>, default: null },
  /** 鼓视图的工作副本（非鼓视图下为 null）。 */
  drumScore: { type: Object as PropType<DrumScore | null>, default: null }
});

const emit = defineEmits<{
  /** 打开了一份 `kind: 'tab'` 文件：交给页面层装进吉他视图。 */
  tabFile: [tab: TabScore];
  /** 打开了一份 `kind: 'drum'` 文件：交给页面层装进鼓视图。 */
  drumFile: [drum: DrumScore];
  /** 恢复了一份 `kind: 'editor'` 文件：请页面层切回对应乐器视图。 */
  editorFile: [fileInstrument: 'piano' | 'bass'];
}>();

const { t } = useI18n();
const { snapshot, restore, document: scoreDocument } = useScore();

/** 面板折叠状态（谱面是整屏画布，面板会挡住谱，可收起）。 */
const collapsed = ref<boolean>(false);
/** 保存时使用的谱名（也是文件名的前缀）。 */
const title = ref<string>('');
const fileInput = ref<HTMLInputElement | null>(null);

/** 状态：idle 不显示文本，success / error 都显示。 */
const status = ref<{ kind: 'idle' | 'success' | 'error'; key: string; params: Record<string, string> }>({
  kind: 'idle',
  key: '',
  params: {}
});
/** 解析失败的机器可读细节（例如 `version-unsupported`），只在出错时显示。 */
const detail = ref<string>('');

/** 谱名默认为当前工作副本的标题（保存出来的文件名才有意义）。 */
watch(
  () => props.drumScore?.title ?? props.tabScore?.title,
  next => {
    if (!title.value.trim() && next) title.value = next;
  },
  { immediate: true }
);

/** 面板标题右侧的种类标签：与保存出来的文件 kind 一致。 */
const kindText = computed<string>(() => {
  if (props.instrument === 'drum') return t('scorePage.fileKindDrum');
  if (props.instrument === 'bass') return t('tab.bassView');
  if (props.viewMode === 'tab') return t('tab.guitarView');
  return t('scorePage.fileKindEditor');
});

/** 状态行文本（语言切换时跟着重算）。 */
const statusText = computed<string>(() => (status.value.key ? t(status.value.key, status.value.params) : ''));

/** 保存当前乐器视图的谱为 `.anon.json` 并下载。 */
function save(): void {
  const isDrum = props.instrument === 'drum';
  const isGuitar = props.viewMode === 'tab' && props.instrument === 'guitar';
  const fallback = isDrum
    ? (props.drumScore?.title ?? '')
    : isGuitar
      ? (props.tabScore?.title ?? '')
      : t('scorePage.editorTitleDefault');
  const name = title.value.trim() || fallback;
  if ((isDrum && !props.drumScore) || (isGuitar && !props.tabScore)) {
    detail.value = '';
    status.value = { kind: 'error', key: 'scorePage.saveFailed', params: {} };
    return;
  }
  const file = isDrum
    ? createDrumScoreFile(props.drumScore as DrumScore, { title: name, source: 'editor-drum' })
    : isGuitar
      ? createTabScoreFile(props.tabScore as TabScore, { title: name, source: 'editor-tab' })
      : createEditorScoreFile(snapshot(), {
          title: name,
          source: 'editor',
          ...(props.instrument === 'bass' ? { instrument: 'bass' as const } : {})
        });
  const fileName = buildScoreFileName(name);
  const ok = downloadTextFile(serializeScoreFile(file), fileName);
  detail.value = '';
  status.value = ok
    ? { kind: 'success', key: 'scorePage.saveSuccess', params: { name: fileName } }
    : { kind: 'error', key: 'scorePage.saveFailed', params: {} };
}

/** 把当前钢琴/贝斯视图的编辑文档导出为标准 MIDI 文件（记谱语义按 MIDI 边界丢弃）。 */
function exportMidiFile(): void {
  if (props.instrument === 'drum' || props.viewMode === 'tab') return;
  const name = title.value.trim() || t('scorePage.editorTitleDefault');
  const fileName = `${name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'anon-score'}.mid`;
  const score = documentToScore(scoreDocument.value);
  const ok = downloadBinaryFile(exportMidi(score, { title: name }), fileName);
  detail.value = '';
  status.value = ok
    ? { kind: 'success', key: 'scorePage.exportMidiSuccess', params: { name: fileName } }
    : { kind: 'error', key: 'scorePage.exportMidiFailed', params: {} };
}

/** 触发文件选择器。 */
function pickFile(): void {
  fileInput.value?.click();
}

/** 读取并恢复用户选择的谱文件。 */
async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // 清空 value：否则连续两次选同一个文件不会再触发 change
  input.value = '';
  if (!file) return;

  let text: string;
  try {
    text = await file.text();
  } catch {
    // 读文件失败：清掉上一次的解析细节，避免状态行显示过期信息
    detail.value = '';
    status.value = { kind: 'error', key: 'scorePage.restoreFailed', params: {} };
    return;
  }

  const parsed = parseScoreFile(text);
  if (!parsed.ok) {
    detail.value = parsed.detail ? `${parsed.error}: ${parsed.detail}` : parsed.error;
    status.value = { kind: 'error', key: 'scorePage.invalidFile', params: {} };
    return;
  }

  // 六线谱文件：装进吉他视图（页面层负责切视图），钢琴的 notes 一点不动。
  if (parsed.file.kind === 'tab') {
    detail.value = '';
    emit('tabFile', parsed.file.tab);
    title.value = parsed.file.title;
    status.value = { kind: 'success', key: 'scorePage.restoreSuccess', params: { title: parsed.file.title } };
    return;
  }

  // 鼓谱文件：装进鼓视图，钢琴 / 吉他的工作副本互不影响。
  if (parsed.file.kind === 'drum') {
    detail.value = '';
    emit('drumFile', parsed.file.drum);
    title.value = parsed.file.title;
    status.value = { kind: 'success', key: 'scorePage.restoreSuccess', params: { title: parsed.file.title } };
    return;
  }

  // 完整乐谱属于 `/score` 页面（那里有排版与播放），编辑器页面不能装作打开成功。
  if (parsed.file.kind === 'concert') {
    detail.value = '';
    status.value = { kind: 'error', key: 'scorePage.concertNeedsScorePage', params: {} };
    return;
  }

  // 乐队总谱属于 `/band` 页面（多乐器排版与齐奏播放），编辑器页面不能装作打开成功。
  if (parsed.file.kind === 'band') {
    detail.value = '';
    status.value = { kind: 'error', key: 'scorePage.bandNeedsBandPage', params: {} };
    return;
  }

  const ok = restore(parsed.file.editor);
  detail.value = '';
  status.value = ok
    ? { kind: 'success', key: 'scorePage.restoreSuccess', params: { title: parsed.file.title } }
    : { kind: 'error', key: 'scorePage.restoreFailed', params: {} };
  if (ok) {
    title.value = parsed.file.title;
    emit('editorFile', parsed.file.editor.instrument ?? 'piano');
  }
}
</script>

<style lang="scss" scoped>
.file-bar {
  // 收进左侧抽屉后改为相对定位、填满面板（原 fixed 右上浮层）。
  // 抽屉面板本身已经是白卡，这里不再叠第二层边框 / 投影。
  position: relative;
  width: 100%;
  padding: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  font-size: 0.78rem;
  color: var(--ink);
  z-index: 20;

  &--collapsed {
    width: auto;

    .file-bar__title {
      margin-bottom: 0;
    }
  }

  &__title {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    margin-bottom: 0.55rem;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-3);
    cursor: pointer;
    user-select: none;
  }

  &__count {
    font-weight: 400;
    color: var(--ink-3);
    font-size: 0.66rem;
    letter-spacing: 0;
    text-transform: none;
  }

  &__fold {
    margin-left: auto;
    color: var(--ink-3);
  }

  &__row {
    display: grid;
    gap: 0.3rem;
    margin-bottom: 0.55rem;
    color: var(--ink-2);

    input[type='text'] {
      width: 100%;
      height: var(--control-h-sm);
      padding: 0 0.4rem;
      border: 1px solid var(--line-strong);
      border-radius: var(--radius-xs);
      background: var(--surface);
      color: var(--ink);
      font-size: 0.78rem;

      &:focus {
        outline: none;
        border-color: var(--accent);
        box-shadow: 0 0 0 3px var(--accent-ring);
      }
    }
  }

  &__actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.35rem;
    margin-bottom: 0.5rem;
  }

  &__btn {
    height: var(--control-h-sm);
    padding: 0 0.4rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-xs);
    background: var(--surface);
    color: var(--ink-2);
    cursor: pointer;
    font-size: 0.72rem;
    font-weight: 500;
    transition:
      background 0.15s var(--ease),
      border-color 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover {
      color: var(--accent);
      background: var(--accent-soft);
      border-color: var(--accent-border);
    }
  }

  // 原生文件输入太丑，用按钮代理；保留在 DOM 里以保证可访问与可测试。
  &__input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }

  &__status {
    margin: 0;
    min-height: 1em;
    line-height: 1.45;
    color: var(--ink-2);

    &--success {
      color: var(--ok);
    }

    &--error {
      color: var(--danger);
    }
  }

  &__detail {
    font-family: ui-monospace, monospace;
    font-size: 0.62rem;
    color: var(--ink-3);
    word-break: break-all;
  }
}
</style>
