<template>
    <div class="file-bar" :class="{ 'file-bar--collapsed': collapsed }">
        <div class="file-bar__title" @click="collapsed = !collapsed">
            {{ t('scorePage.filePanel') }}
            <span class="file-bar__count">{{ t('scorePage.fileKindEditor') }}</span>
            <span class="file-bar__fold">{{ collapsed ? '▸' : '▾' }}</span>
        </div>

        <div v-show="!collapsed" class="file-bar__body">
            <label class="file-bar__row">
                <span>{{ t('scorePage.titleLabel') }}</span>
                <input v-model="title" type="text" maxlength="60" :placeholder="t('scorePage.editorTitleDefault')" />
            </label>

            <div class="file-bar__actions">
                <button class="file-bar__btn" data-test="score-file-save" @click="save">{{ t('scorePage.saveFile') }}</button>
                <button class="file-bar__btn" data-test="score-file-open" @click="pickFile">{{ t('scorePage.openFile') }}</button>
            </div>

            <!-- 打开谱文件：浏览器原生文件选择器，只挑 JSON -->
            <input
                ref="fileInput"
                class="file-bar__input"
                type="file"
                accept=".json,application/json"
                data-test="score-file-input"
                @change="onFileChange"
            />

            <p class="file-bar__status" :class="`file-bar__status--${status.kind}`" role="status" aria-live="polite">
                {{ statusText }}
                <span v-if="detail" class="file-bar__detail">({{ detail }})</span>
            </p>
        </div>
    </div>
</template>

<script lang="ts" setup>
/**
 * 编辑器谱的「保存 / 打开」面板。
 *
 * - 保存：`useScore.snapshot()` -> `kind:'editor'` 谱文件 -> Blob 下载（`.anon.json`）；
 * - 打开：`<input type="file">` -> `parseScoreFile()` -> editor 谱 restore 回编辑器；
 *   concert 谱没有对应的本地路径，不能在编辑器里打开，所以给一条明确的错误提示
 *   （而不是「静默失败」或跳一个不存在的 `?file=` 路径）。
 *
 * 所有文案走中央四语字典，状态行用 `role="status"` + `aria-live="polite"` 播报。
 */
import { useScore } from '@/composables/useScore';
import {
    buildScoreFileName,
    createEditorScoreFile,
    parseScoreFile,
    serializeScoreFile,
} from '@/composables/scoreFile';
import { downloadTextFile } from '@/composables/downloadFile';

const { t } = useI18n();
const { snapshot, restore } = useScore();

/** 面板折叠状态（谱面是整屏画布，面板会挡住谱，可收起）。 */
const collapsed = ref<boolean>(false);
/** 保存时使用的谱名（也是文件名的前缀）。 */
const title = ref<string>('');
const fileInput = ref<HTMLInputElement | null>(null);

/** 状态：idle 不显示文本，success / error 都显示。 */
const status = ref<{ kind: 'idle' | 'success' | 'error'; key: string; params: Record<string, string> }>({
    kind: 'idle',
    key: '',
    params: {},
});
/** 解析失败的机器可读细节（例如 `version-unsupported`），只在出错时显示。 */
const detail = ref<string>('');

/** 状态行文本（语言切换时跟着重算）。 */
const statusText = computed<string>(() =>
    status.value.key ? t(status.value.key, status.value.params) : '',
);

/** 保存当前编辑器谱为 `.anon.json` 并下载。 */
function save(): void {
    const name = title.value.trim() || t('scorePage.editorTitleDefault');
    const file = createEditorScoreFile(snapshot(), { title: name, source: 'editor' });
    const fileName = buildScoreFileName(name);
    const ok = downloadTextFile(serializeScoreFile(file), fileName);
    detail.value = '';
    status.value = ok
        ? { kind: 'success', key: 'scorePage.saveSuccess', params: { name: fileName } }
        : { kind: 'error', key: 'scorePage.saveFailed', params: {} };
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
        status.value = { kind: 'error', key: 'scorePage.restoreFailed', params: {} };
        return;
    }

    const parsed = parseScoreFile(text);
    if (!parsed.ok) {
        detail.value = parsed.detail ? `${parsed.error}: ${parsed.detail}` : parsed.error;
        status.value = { kind: 'error', key: 'scorePage.invalidFile', params: {} };
        return;
    }

    // 完整乐谱属于 `/score` 页面（那里有排版与播放），编辑器页面不能装作打开成功。
    if (parsed.file.kind === 'concert') {
        detail.value = '';
        status.value = { kind: 'error', key: 'scorePage.concertNeedsScorePage', params: {} };
        return;
    }

    const ok = restore(parsed.file.editor);
    detail.value = '';
    status.value = ok
        ? { kind: 'success', key: 'scorePage.restoreSuccess', params: { title: parsed.file.title } }
        : { kind: 'error', key: 'scorePage.restoreFailed', params: {} };
    if (ok) title.value = parsed.file.title;
}
</script>

<style lang="scss" scoped>
.file-bar {
    position: fixed;
    right: 1rem;
    top: 1rem;
    width: 14.5rem;
    padding: 0.6rem 0.7rem 0.7rem;
    background: rgba(255, 255, 255, 0.95);
    border: 1px solid #ccc;
    border-radius: 0.75rem;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
    font-size: 0.75rem;
    color: #212529;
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
        font-weight: 700;
        margin-bottom: 0.45rem;
        cursor: pointer;
        user-select: none;
    }

    &__count {
        font-weight: 400;
        color: #868e96;
        font-size: 0.68rem;
    }

    &__fold {
        margin-left: auto;
        color: #868e96;
    }

    &__row {
        display: grid;
        gap: 0.25rem;
        margin-bottom: 0.45rem;
        color: #495057;

        input[type="text"] {
            width: 100%;
            padding: 0.22rem 0.35rem;
            border: 1px solid #ced4da;
            border-radius: 0.35rem;
            font-size: 0.72rem;
        }
    }

    &__actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 0.3rem;
        margin-bottom: 0.4rem;
    }

    &__btn {
        padding: 0.3rem 0.35rem;
        border: 1px solid #ced4da;
        border-radius: 0.45rem;
        background: #fff;
        cursor: pointer;
        font-size: 0.7rem;
        color: #343a40;

        &:hover {
            border-color: #1971c2;
            color: #1971c2;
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
        line-height: 1.35;
        color: #495057;

        &--success {
            color: #2b8a3e;
        }

        &--error {
            color: #c92a2a;
        }
    }

    &__detail {
        font-family: ui-monospace, monospace;
        font-size: 0.62rem;
        color: #868e96;
        word-break: break-all;
    }
}
</style>
