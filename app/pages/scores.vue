<template>
  <div class="library">
    <header class="library__head">
      <h1 class="library__title">{{ t('scorePage.libraryTitle') }}</h1>
      <p class="library__subtitle">{{ t('scorePage.librarySubtitle') }}</p>
      <p
        class="library__status"
        role="status"
        aria-live="polite"
        data-test="library-status">
        {{ noticeText }}
      </p>
    </header>

    <div
      class="library__tabs"
      role="tablist"
      :aria-label="t('scorePage.libraryTitle')">
      <button
        v-for="tab in LIBRARY_TABS"
        :key="tab.id"
        class="library__tab"
        :class="{ 'is-active': activeTab === tab.id }"
        role="tab"
        :aria-selected="activeTab === tab.id"
        :data-test="`library-tab-${tab.id}`"
        @click="activeTab = tab.id">
        {{ t(tab.labelKey) }}
      </button>
    </div>

    <p
      v-if="status === 'loading'"
      class="library__hint">
      {{ t('scorePage.libraryLoading') }}
    </p>
    <p
      v-else-if="status === 'failed'"
      class="library__hint library__hint--error">
      {{ t('scorePage.libraryLoadFailed') }}
      <span
        v-if="detail"
        class="library__detail"
        >({{ detail }})</span
      >
    </p>
    <p
      v-else-if="filtered.length === 0"
      class="library__hint">
      {{ t('scorePage.libraryEmpty') }}
    </p>

    <ul
      v-else
      class="library__grid">
      <li
        v-for="entry in filtered"
        :key="entry.id"
        class="library__cell">
        <button
          class="library__card"
          :data-test="`library-${entry.id}`"
          @click="openEntry(entry)">
          <span class="library__badges">
            <span
              class="library__kind"
              :class="`library__kind--${entry.kind}`"
              >{{ kindLabel(entry) }}</span
            >
            <span class="library__builtin">{{ t('scorePage.builtInDemo') }}</span>
          </span>
          <span class="library__name">{{ entry.title }}</span>
          <span
            v-if="entry.composer"
            class="library__composer"
            >{{ entry.composer }}</span
          >
          <span class="library__summary">{{ entrySummary(entry) }}</span>
          <span class="library__action">
            {{ entry.kind === 'concert' ? t('scorePage.openInScore') : t('scorePage.openInEditor') }} →
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>

<script lang="ts" setup>
/**
 * 谱文件库：把 `public/scores/index.json` 里的谱文件列成卡片，点一下就恢复成谱。
 *
 * 为什么要一个「库页面」而不是只靠下载文件：用户的核心诉求是「谱放在 Anon 哪里、
 * 文件点击之后能恢复成谱」。库页面就是那个「放」的地方——内置 demo 与导出的文件
 * 用同一种格式（`.anon.json`），点击即恢复：
 *  - `kind:'editor'`  -> restore 到 useScore 后回编辑器；
 *  - `kind:'concert'` -> 带 `?file=` 打开 `/score`（完整排版 + 216 BPM 演奏）；
 *  - `kind:'tab'`     -> 带 `?tab=` 回编辑器吉他视图（六线谱播放与谱面同源）；
 *  - `kind:'drum'`    -> 带 `?drum=` 回编辑器鼓视图；
 *  - `instrument:'bass'` 的 editor -> 带 `?bass=` 回编辑器贝斯视图。
 *
 * 顶部 Tab 按乐器分档：全部 / 人声 / 钢琴 / 吉他 / 贝斯 / 电子琴 / 架子鼓 / 乐队总谱。
 * 钢琴档包含 `editor` 与 `concert`（不带 bass / vocal 标记），其余档按
 * `kind` + `instrument` 分流。
 */
import { isScoreFilePath, parseScoreFile, parseScoreIndex, type ScoreIndexEntry } from '@/composables/scoreFile';
import { useScore } from '@/composables/useScore';

definePageMeta({ keepalive: true });

const { t } = useI18n();
const { restore } = useScore();

const files = ref<ScoreIndexEntry[]>([]);
const status = ref<'loading' | 'ready' | 'failed'>('loading');
/** 失败细节（解析错误码 / HTTP 状态），不翻译，原样展示便于排查。 */
const detail = ref<string>('');
/** 点卡片时的即时反馈（成功 / 失败都会显示在 role=status 里）。 */
const notice = ref<{ kind: 'idle' | 'success' | 'error'; key: string; params: Record<string, string> }>({
  kind: 'idle',
  key: '',
  params: {}
});

const noticeText = computed<string>(() => (notice.value.key ? t(notice.value.key, notice.value.params) : ''));

/** 库内分档：全部 / 人声 / 钢琴 / 吉他 / 贝斯 / 电子琴 / 架子鼓 / 乐队总谱。 */
type LibraryTab = 'all' | 'vocal' | 'piano' | 'guitar' | 'bass' | 'keyboard' | 'drum' | 'band';

/** Tab 顺序与四语文案 key（运行时拼 key，四语字典必须在，见 i18n 测试）。 */
const LIBRARY_TABS: ReadonlyArray<{ id: LibraryTab; labelKey: string }> = [
  { id: 'all', labelKey: 'scorePage.libraryTabAll' },
  { id: 'vocal', labelKey: 'scorePage.libraryTabVocal' },
  { id: 'piano', labelKey: 'scorePage.libraryTabPiano' },
  { id: 'guitar', labelKey: 'scorePage.libraryTabGuitar' },
  { id: 'bass', labelKey: 'scorePage.libraryTabBass' },
  { id: 'keyboard', labelKey: 'scorePage.libraryTabKeyboard' },
  { id: 'drum', labelKey: 'scorePage.libraryTabDrum' },
  { id: 'band', labelKey: 'scorePage.libraryTabBand' }
];

const activeTab = ref<LibraryTab>('all');

/** 当前 Tab 下的条目（piano 档同时容纳 editor / concert，其余按 instrument 分档）。 */
const filtered = computed<ScoreIndexEntry[]>(() => {
  if (activeTab.value === 'all') return files.value;
  if (activeTab.value === 'vocal') {
    return files.value.filter(entry => entry.instrument === 'vocal');
  }
  if (activeTab.value === 'guitar') {
    return files.value.filter(entry => entry.kind === 'tab' && (entry.instrument ?? 'guitar') === 'guitar');
  }
  if (activeTab.value === 'bass') {
    return files.value.filter(entry => entry.instrument === 'bass');
  }
  if (activeTab.value === 'keyboard') {
    return files.value.filter(entry => entry.instrument === 'keyboard');
  }
  if (activeTab.value === 'drum') {
    return files.value.filter(entry => entry.kind === 'drum' || entry.instrument === 'drum');
  }
  if (activeTab.value === 'band') {
    return files.value.filter(entry => entry.kind === 'band');
  }
  return files.value.filter(
    entry => entry.instrument === undefined || (entry.kind === 'editor' && entry.instrument === 'piano')
  );
});

/** 内置条目的本地化简介（清单里的 summary 只是英文兜底）。 */
const ENTRY_SUMMARY_KEYS: Readonly<Record<string, string>> = {
  'hope-flower-guitar': 'scorePage.libraryHopeFlowerSummary',
  'fate-flower-bass': 'scorePage.libraryFateFlowerBassSummary',
  'fate-flower-keyboard': 'scorePage.libraryFateFlowerKeyboardSummary',
  'fate-flower-drum': 'scorePage.libraryFateFlowerDrumSummary',
  'fate-flower-band': 'scorePage.libraryFateFlowerBandSummary',
  'fate-flower-melody': 'scorePage.libraryFateFlowerMelodySummary',
  'demo-bass': 'scorePage.libraryBassDemoSummary',
  'demo-drum': 'scorePage.libraryDrumDemoSummary'
};

/** 卡片简介：已知内置谱用四语文案，其余用清单里的 summary。 */
function entrySummary(entry: ScoreIndexEntry): string {
  const key = ENTRY_SUMMARY_KEYS[entry.id];
  return key ? t(key) : entry.summary;
}

/** 文件种类 + 乐器 -> 四语标签。 */
function kindLabel(entry: ScoreIndexEntry): string {
  if (entry.instrument === 'vocal') return t('scorePage.fileKindVocal');
  if (entry.kind === 'band') return t('scorePage.fileKindBand');
  if (entry.kind === 'drum') return t('scorePage.fileKindDrum');
  if (entry.instrument === 'bass') return t('tab.bassView');
  if (entry.instrument === 'keyboard') return t('scorePage.fileKindKeyboard');
  if (entry.kind === 'tab') return t('tab.guitarView');
  return entry.kind === 'editor' ? t('scorePage.fileKindEditor') : t('scorePage.fileKindConcert');
}

/** 读清单。 */
async function loadIndex(): Promise<void> {
  try {
    const response = await fetch('/scores/index.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = parseScoreIndex(await response.json());
    if (!parsed.ok) {
      detail.value = parsed.detail ? `${parsed.error}: ${parsed.detail}` : parsed.error;
      status.value = 'failed';
      return;
    }
    files.value = parsed.files;
    status.value = 'ready';
  } catch (error) {
    detail.value = error instanceof Error ? error.message : String(error);
    status.value = 'failed';
  }
}

/** 点卡片：按种类恢复。 */
async function openEntry(entry: ScoreIndexEntry): Promise<void> {
  if (!isScoreFilePath(entry.path)) {
    detail.value = entry.path;
    notice.value = { kind: 'error', key: 'scorePage.libraryLoadFailed', params: {} };
    return;
  }
  // 乐队总谱交给 `/band?file=`：那里才有多乐器排版与齐奏播放。
  if (entry.kind === 'band') {
    await navigateTo({ path: '/band', query: { file: entry.path } });
    return;
  }
  // 完整乐谱交给 `/score?file=`：那里才有双谱表排版与播放。
  if (entry.kind === 'concert') {
    await navigateTo({ path: '/score', query: { file: entry.path } });
    return;
  }
  // 六线谱交给编辑器吉他视图：`?tab=` 由 index.vue 载入（播放与谱面同源）。
  if (entry.kind === 'tab') {
    await navigateTo({ path: '/', query: { tab: entry.path } });
    return;
  }
  // 鼓谱交给编辑器鼓视图；贝斯复用 editor 文件但要切到 bass 谱号 / 音色。
  if (entry.kind === 'drum' || entry.instrument === 'drum') {
    await navigateTo({ path: '/', query: { drum: entry.path } });
    return;
  }
  if (entry.instrument === 'bass') {
    await navigateTo({ path: '/', query: { bass: entry.path } });
    return;
  }
  try {
    const response = await fetch(entry.path);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const parsed = parseScoreFile(await response.text());
    if (!parsed.ok || parsed.file.kind !== 'editor') {
      detail.value = parsed.ok ? 'kind-mismatch' : `${parsed.error}`;
      notice.value = { kind: 'error', key: 'scorePage.invalidFile', params: {} };
      return;
    }
    if (!restore(parsed.file.editor)) {
      notice.value = { kind: 'error', key: 'scorePage.restoreFailed', params: {} };
      return;
    }
    await navigateTo('/');
  } catch (error) {
    detail.value = error instanceof Error ? error.message : String(error);
    notice.value = { kind: 'error', key: 'scorePage.libraryLoadFailed', params: {} };
  }
}

onMounted(loadIndex);
</script>

<style lang="scss" scoped>
.library {
  flex: 1 1 auto; // 让出 .layout 顶条（导航）高度后再占满剩余空间
  min-height: 0;
  overflow-y: auto;
  padding: 2.2rem 2rem 3rem;
  background: var(--bg);
  color: var(--ink);

  &__head {
    max-width: 44rem;
    margin-bottom: 1.4rem;
  }

  &__title {
    margin: 0 0 0.4rem;
    font-family: var(--font-display);
    font-size: 1.6rem;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: var(--ink);
  }

  &__subtitle {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.6;
    color: var(--ink-2);
  }

  &__status {
    margin: 0.5rem 0 0;
    min-height: 1em;
    font-size: 0.75rem;
    color: var(--ok);
  }

  // 分档 Tab：胶囊底座，选中项用白底 + 强调色文字
  &__tabs {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 3px;
    background: var(--surface-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
  }

  &__tab {
    padding: 0.3rem 0.85rem;
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--ink-2);
    background: transparent;
    border: 0;
    border-radius: var(--radius-pill);
    cursor: pointer;
    transition:
      background 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover {
      color: var(--ink);
      background: rgba(255, 255, 255, 0.7);
    }

    &.is-active {
      color: var(--accent);
      background: var(--surface);
      font-weight: 600;
      box-shadow:
        var(--shadow-1),
        inset 0 0 0 1px var(--line);
    }
  }

  &__hint {
    margin-top: 1rem;
    font-size: 0.85rem;
    color: var(--ink-2);

    &--error {
      color: var(--danger);
    }
  }

  &__detail {
    font-family: ui-monospace, monospace;
    font-size: 0.7rem;
    color: var(--ink-3);
  }

  &__grid {
    display: grid;
    // min() 兜底：容器比 16rem 还窄时（比如 320px 屏）轨道跟着容器缩，而不是撑出去
    grid-template-columns: repeat(auto-fill, minmax(min(16rem, 100%), 1fr));
    gap: 0.9rem;
    margin: 1.25rem 0 0;
    padding: 0;
    list-style: none;
  }

  &__card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.3rem;
    width: 100%;
    height: 100%;
    padding: 1rem 1.1rem;
    text-align: left;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-1);
    cursor: pointer;
    font-size: 0.78rem;
    color: var(--ink);
    transition:
      transform 0.18s var(--ease),
      box-shadow 0.18s var(--ease),
      border-color 0.18s var(--ease);

    &:hover {
      transform: translateY(-2px);
      border-color: var(--accent-border);
      box-shadow: var(--shadow-2);
    }
  }

  &__badges {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 0.25rem;
  }

  // 乐器 / 文件类型标签：低饱和浅底 + 同色系深字
  &__kind {
    padding: 0.1rem 0.45rem;
    border-radius: var(--radius-pill);
    font-size: 0.63rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;

    &--concert {
      background: var(--accent-soft);
      color: var(--accent);
    }

    &--editor {
      background: #fdf1e3;
      color: #9a5a1f;
    }

    &--tab {
      background: var(--ok-soft);
      color: var(--ok);
    }

    &--drum {
      background: #efedfa;
      color: #5a48a8;
    }

    &--band {
      background: #fbeaef;
      color: #a03a58;
    }
  }

  &__builtin {
    font-size: 0.63rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--ink-3);
  }

  &__name {
    font-family: var(--font-display);
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ink);
  }

  &__composer {
    font-size: 0.72rem;
    color: var(--ink-2);
  }

  &__summary {
    font-size: 0.74rem;
    line-height: 1.55;
    color: var(--ink-3);
  }

  &__action {
    margin-top: auto;
    padding-top: 0.55rem;
    font-size: 0.73rem;
    font-weight: 600;
    color: var(--accent);
  }

  &__card:hover &__action {
    color: var(--accent-hover);
  }
}
</style>
