<template>
  <div class="band">
    <header class="band__head">
      <h1 class="band__title">{{ t('band.title') }}</h1>
      <p class="band__subtitle">{{ t('band.subtitle') }}</p>
      <div class="band__controls">
        <label class="band__mode">
          <span>{{ t('band.mode') }}</span>
          <select
            v-model="mode"
            data-test="band-mode"
            :disabled="isEnsemblePlaying">
            <option value="concert">{{ t('band.concert') }}</option>
            <option value="transposed">{{ t('band.transposed') }}</option>
          </select>
        </label>
        <button
          class="band__btn"
          data-test="band-play"
          :disabled="status !== 'ready' || isEnsemblePlaying"
          @click="playEnsemble">
          {{ t('band.play') }}
        </button>
        <button
          class="band__btn"
          data-test="band-stop"
          :disabled="!isEnsemblePlaying"
          @click="stopEnsemble">
          {{ t('band.stop') }}
        </button>
      </div>
    </header>

    <p
      v-if="status === 'loading'"
      class="band__hint"
      data-test="band-status">
      {{ t('band.loading') }}
    </p>
    <p
      v-else-if="status === 'failed'"
      class="band__hint band__hint--error"
      data-test="band-status">
      {{ t('band.failed') }}
    </p>
    <template v-else-if="bandScore">
      <div
        class="band__paper"
        data-test="band-paper">
        <SvgBandScorePage
          :band-score="bandScore"
          :mode="mode"
          :from-system="fromSystem"
          :systems-per-page="SYSTEMS_PER_PAGE" />
      </div>
      <nav class="band__pager">
        <button
          class="band__btn"
          data-test="band-prev"
          :disabled="fromSystem === 0"
          @click="fromSystem = Math.max(0, fromSystem - SYSTEMS_PER_PAGE)">
          {{ t('band.prev') }}
        </button>
        <button
          class="band__btn"
          data-test="band-next"
          @click="fromSystem += SYSTEMS_PER_PAGE">
          {{ t('band.next') }}
        </button>
      </nav>
    </template>
  </div>
</template>

<script lang="ts" setup>
/**
 * 乐队总谱页：把四件乐器的内置示范谱聚成一份 conductor score。
 *
 * 这一页只做三件事：读四份内置 `.anon.json`、调 `buildBandScore` 聚合、把
 * `BandScorePage` 画出来并接 `playBand` 齐奏。记谱规则（顺序 / 括号 / 移调 /
 * 打击谱位置 / 小节对齐）全在 band + render 层，页面不重复判断。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { DRUM_MIDI, type DrumKind } from '@/composables/drum/drumModel';
import { playBand } from '@/composables/audio/bandPlayback';
import { playDrumHit, playNote, stop as stopPreviewTone } from '@/composables/audio/useTonePreview';
import { buildBandScore } from '@/composables/band/bandScore';
import { editorNotesToScore } from '@/composables/editorScoreBridge';
import { isScoreFilePath, parseScoreFile } from '@/composables/scoreFile';
import type { BandScore, BandShowMode } from '@/composables/scoreModel';

definePageMeta({ keepalive: true });

const { t } = useI18n();
const route = useRoute();

/** 每页系统数：四件乐器共 5 行谱表，2 系统一页刚好占满常见桌面高度。 */
const SYSTEMS_PER_PAGE = 2;

/** GM 打击 key -> 鼓件（总谱播放事件里的 midi 对鼓来说是触发 key，不是音高）。 */
const MIDI_TO_DRUM = new Map<number, DrumKind>(
  Object.entries(DRUM_MIDI).map(([name, midi]) => [midi, name as DrumKind])
);

const bandScore = ref<BandScore | null>(null);
const status = ref<'loading' | 'ready' | 'failed'>('loading');
const mode = ref<BandShowMode>('concert');
const fromSystem = ref(0);
const isEnsemblePlaying = ref(false);
const timers: number[] = [];

/** 读一份内置谱文件；失败就让整页显示 failed，不静默拼半份总谱。 */
async function readDemo(path: string) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  const parsed = parseScoreFile(await response.text());
  if (!parsed.ok) throw new Error(`${path}: ${parsed.error}`);
  return parsed.file;
}

/** 读取谱库里的整队谱文件；kind 不对就当失败，不静默拼半份。 */
async function readBandFile(path: string): Promise<BandScore> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${path}`);
  const parsed = parseScoreFile(await response.text());
  if (!parsed.ok) throw new Error(`${path}: ${parsed.error}`);
  if (parsed.file.kind !== 'band') throw new Error(`${path}: kind mismatch`);
  return parsed.file.band;
}

/** 聚合四件乐器的内置示范谱；`?file=` 存在时直接读谱库里的整队谱。 */
async function loadBand(): Promise<void> {
  status.value = 'loading';
  try {
    const bandPath = route.query.file;
    if (isScoreFilePath(bandPath)) {
      bandScore.value = await readBandFile(bandPath);
      fromSystem.value = 0;
      status.value = 'ready';
      return;
    }
    const [pianoFile, guitarFile, bassFile, drumFile] = await Promise.all([
      readDemo('/scores/sample-melody.anon.json'),
      readDemo('/scores/hope-flower-guitar.anon.json'),
      readDemo('/scores/demo-bass.anon.json'),
      readDemo('/scores/demo-drum.anon.json')
    ]);
    if (
      pianoFile.kind !== 'editor' ||
      guitarFile.kind !== 'tab' ||
      bassFile.kind !== 'editor' ||
      drumFile.kind !== 'drum'
    ) {
      throw new Error('builtin demo kind mismatch');
    }
    const piano = editorNotesToScore(pianoFile.editor.notes, pianoFile.editor.bpm);
    bandScore.value = buildBandScore({
      piano,
      guitar: guitarFile.tab,
      bass: bassFile.editor.notes,
      drum: drumFile.drum,
      title: t('band.title'),
      subtitle: t('band.subtitle'),
      bpm: 120,
      source: 'builtin/band-demo'
    });
    fromSystem.value = 0;
    status.value = 'ready';
  } catch {
    bandScore.value = null;
    status.value = 'failed';
  }
}

/** 清掉所有已排程的音（停止按钮 / 切页 / 卸载都走这里）。 */
function stopEnsemble(): void {
  for (const timer of timers) window.clearTimeout(timer);
  timers.length = 0;
  isEnsemblePlaying.value = false;
  stopPreviewTone();
}

/** 齐奏：事件时间轴由 playBand 给出，发声交给现有 playNote / playDrumHit。 */
function playEnsemble(): void {
  if (!bandScore.value) return;
  stopEnsemble();
  isEnsemblePlaying.value = true;
  playBand(bandScore.value, {
    schedule(event) {
      const timer = window.setTimeout(
        () => {
          if (event.partId === 'drum') {
            const drum = MIDI_TO_DRUM.get(event.midi);
            if (drum) playDrumHit(drum, Math.max(0.1, Math.min(1, event.velocity / 127)));
            return;
          }
          const voice =
            event.partId === 'vocal'
              ? 'vocal'
              : event.partId === 'bass'
                ? 'bass'
                : event.partId === 'guitar'
                  ? 'guitar'
                  : 'synth';
          playNote(event.midi, 'quarter', voice);
        },
        Math.max(0, event.time * 1000)
      );
      timers.push(timer);
    },
    stop: stopEnsemble
  });
}

onMounted(loadBand);
onBeforeUnmount(stopEnsemble);
</script>

<style lang="scss" scoped>
.band {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  padding: 1.5rem 1.75rem 2.5rem;
  background: var(--bg);
  color: var(--ink);

  &__head {
    flex: 0 0 auto;
    margin-bottom: 1rem;
  }

  &__title {
    margin: 0 0 0.3rem;
    font-family: var(--font-display);
    font-size: 1.55rem;
    font-weight: 600;
    color: var(--ink);
  }

  &__subtitle {
    margin: 0 0 0.85rem;
    font-size: 0.82rem;
    line-height: 1.6;
    color: var(--ink-2);
  }

  &__controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  &__mode {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    height: var(--control-h);
    padding: 0 0.55rem;
    font-size: 0.75rem;
    color: var(--ink-3);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    cursor: pointer;

    select {
      height: calc(var(--control-h) - 2px);
      padding: 0 0.3rem;
      border: none;
      background: transparent;
      color: var(--ink);
      font-size: 0.8rem;
      font-weight: 500;
      cursor: pointer;

      &:focus {
        outline: none;
      }
    }

    &:focus-within {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-ring);
    }
  }

  &__btn {
    height: var(--control-h);
    padding: 0 0.8rem;
    font-size: 0.8rem;
    font-weight: 500;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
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
      opacity: 0.45;
      cursor: not-allowed;
    }
  }

  // 播放总谱 = 本页主操作
  &__controls &__btn[data-test='band-play'] {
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

  &__hint {
    font-size: 0.85rem;
    color: var(--ink-3);

    &--error {
      color: var(--danger);
    }
  }

  // 总谱纸面：白纸 + 圆角 + 投影
  &__paper {
    flex: 0 0 auto;
    overflow-x: auto;
    padding: 1.5rem 1.75rem;
    margin-top: 0.25rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-2);
  }

  &__pager {
    display: inline-flex;
    gap: 0.5rem;
    margin-top: 0.85rem;
  }
}
</style>
