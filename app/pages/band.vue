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

    <section
      v-if="bandScore"
      class="band__mix"
      data-test="band-mix">
      <div class="band__mix-head">
        <h2 class="band__mix-title">{{ t('band.mix') }}</h2>
        <p class="band__mix-hint">{{ t('band.mixHint') }}</p>
        <div class="band__mix-scope">
          <label class="band__mix-scope-label">
            <span>{{ t('band.mixSection') }}</span>
            <select
              v-model="scopeStart"
              data-test="band-mix-scope">
              <option value="all">{{ t('band.mixAll') }}</option>
              <option
                v-for="sec in sections"
                :key="sec.from"
                :value="sec.from">
                {{ sectionLabel(sec) }}
              </option>
            </select>
          </label>
          <button
            v-if="activeRange"
            class="band__mix-reset"
            data-test="band-mix-reset"
            @click="resetActiveRange">
            {{ t('band.mixReset') }}
          </button>
        </div>
      </div>
      <ul class="band__mix-list">
        <li
          v-for="row in mixRows"
          :key="row.id"
          class="band__mix-row">
          <span class="band__mix-name">{{ row.name }}</span>
          <span
            class="band__mix-level"
            :title="row.name">
            {{ row.level }}
          </span>
          <span class="band__mix-meter">
            <span
              class="band__mix-meter-fill"
              :style="{ width: `${row.meter}%` }" />
          </span>
          <input
            class="band__mix-range"
            type="range"
            min="0"
            max="140"
            step="1"
            :value="Math.round(row.gain * 100)"
            :data-test="`band-mix-${row.id}`"
            :aria-label="`${row.name} ${t('band.mix')}`"
            @input="setMix(row.id, $event)" />
          <span class="band__mix-pct">{{ Math.round(row.gain * 100) }}%</span>
        </li>
      </ul>
    </section>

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
          ref="scorePage"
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
          :disabled="!hasNext"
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
import { onBeforeUnmount, onMounted, ref, computed } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { DRUM_MIDI, type DrumKind } from '@/composables/drum/drumModel';
import { playBand } from '@/composables/audio/bandPlayback';
import { playDrumHit, playNote, stop as stopPreviewTone } from '@/composables/audio/useTonePreview';
import { buildBandScore } from '@/composables/band/bandScore';
import {
  bandDefaultMix,
  bandGainAt,
  clampMix,
  defaultMixOf,
  mixAt,
  mixSections,
  partAverageVelocity,
  rangeOfMeasure,
  shapeBandScoreDynamics,
  velocityToLevel,
  type BandMixRange
} from '@/composables/band/bandDynamics';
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

/** 谱面组件句柄：拿全曲系统数，判断还能不能翻页。 */
const scorePage = ref<{ systemCount?: number } | null>(null);

/** 还有下一页：本页起点 + 每页系统数 < 全曲系统数。 */
const hasNext = computed(() => {
  const total = scorePage.value?.systemCount ?? 0;
  return total > 0 && fromSystem.value + SYSTEMS_PER_PAGE < total;
});

/**
 * 乐器主次配比：全曲一份 `global`，再按 8 小节一段给 `ranges` 覆盖。
 *
 * 一首歌里主歌/副歌/间奏的主奏乐器往往换人，只给「整篇一个配比」是控制不了的，
 * 所以播放时按事件所在小节解析：段落覆盖 > 全曲配比 > 乐器默认值。
 */
const mix = ref<{ global: Record<string, number>; ranges: BandMixRange[] }>({ global: {}, ranges: [] });
/** 当前编辑的时间段：`'all'` = 全曲，数字 = 该段起始小节（0-based）。 */
const scopeStart = ref<'all' | number>('all');
const MIX_STORAGE_KEY = 'anon.band.mix';

/** 当前总谱按 8 小节切出来的时间段。 */
const sections = computed(() => mixSections(bandScore.value?.parts[0]?.measures.length ?? 0));

/** 当前编辑的时间段对应的覆盖（没调过就是 undefined）。 */
const activeRange = computed(() =>
  scopeStart.value === 'all' ? undefined : rangeOfMeasure(mix.value.ranges, scopeStart.value)
);

/** 当前编辑范围的起止小节（`'all'` = 没有范围）。 */
const activeSpan = computed(() => {
  if (scopeStart.value === 'all') return undefined;
  const section = sections.value.find(item => item.from === scopeStart.value);
  return section ?? { from: scopeStart.value, to: scopeStart.value };
});

/** 时间段下拉里的文案：小节 N–M，调过的段后面加标记。 */
function sectionLabel(section: { from: number; to: number }): string {
  const base = t('band.mixRange', { from: section.from + 1, to: section.to + 1 });
  return rangeOfMeasure(mix.value.ranges, section.from) ? `${base} · ${t('band.mixRangeSet')}` : base;
}

/** 读上次调好的配比（只认当前总谱里存在的乐器，坏数据直接忽略）。 */
function loadMix(score: BandScore): void {
  const ids = score.parts.map(part => part.id);
  const defaults = bandDefaultMix(ids);
  let saved: Record<string, unknown>;
  try {
    saved = JSON.parse(window.localStorage.getItem(MIX_STORAGE_KEY) ?? '{}') as Record<string, unknown>;
  } catch {
    saved = {};
  }
  // 旧版本存的是「一整张 partId -> gain」，迁移成全曲配比
  const rawGlobal = (saved.global ?? saved) as Record<string, unknown>;
  const global: Record<string, number> = {};
  for (const id of ids) {
    const raw = rawGlobal[id];
    global[id] = typeof raw === 'number' && Number.isFinite(raw) ? clampMix(raw) : (defaults[id] ?? 1);
  }
  const ranges: BandMixRange[] = Array.isArray(saved.ranges)
    ? (saved.ranges as BandMixRange[])
        .filter(item => typeof item?.from === 'number' && typeof item?.to === 'number' && item.mix)
        .map(item => {
          const rangeMix: Record<string, number> = {};
          for (const id of ids) {
            const raw = item.mix[id];
            if (typeof raw === 'number' && Number.isFinite(raw)) rangeMix[id] = clampMix(raw);
          }
          return { from: item.from, to: item.to, mix: rangeMix };
        })
    : [];
  mix.value = { global, ranges };
  scopeStart.value = 'all';
}

/** 存盘：整份（全曲 + 所有段落覆盖）。 */
function persistMix(): void {
  try {
    window.localStorage.setItem(MIX_STORAGE_KEY, JSON.stringify(mix.value));
  } catch {
    // 隐私模式下写不了 localStorage：本次会话内仍然生效
  }
}

/** 改一件乐器在当前时间段里的配比（全曲 / 某一段），立刻生效并记住。 */
function setMix(partId: string, event: Event): void {
  const value = clampMix(Number((event.target as HTMLInputElement).value) / 100);
  const span = activeSpan.value;
  if (!span) {
    mix.value = { ...mix.value, global: { ...mix.value.global, [partId]: value } };
    persistMix();
    return;
  }
  const others = mix.value.ranges.filter(item => item.from !== span.from);
  const current = mix.value.ranges.find(item => item.from === span.from);
  const rangeMix: Record<string, number> = { ...(current?.mix ?? mix.value.global), [partId]: value };
  // 段内每件乐器都回到全曲值 = 这段没有覆盖，删掉以免存一堆无意义的范围
  const sameAsGlobal = Object.entries(mix.value.global).every(
    ([id, gain]) => Math.abs((rangeMix[id] ?? gain) - gain) < 1e-6
  );
  mix.value = {
    global: mix.value.global,
    ranges: sameAsGlobal
      ? others
      : [...others, { from: span.from, to: span.to, mix: rangeMix }].sort((a, b) => a.from - b.from)
  };
  persistMix();
}

/** 把当前段落的覆盖清掉（恢复成全曲配比）。 */
function resetActiveRange(): void {
  const span = activeSpan.value;
  if (!span) return;
  mix.value = {
    global: mix.value.global,
    ranges: mix.value.ranges.filter(item => item.from !== span.from)
  };
  persistMix();
}

/** 某件乐器在当前编辑范围里的配比。 */
function gainOf(partId: string): number {
  const span = activeSpan.value;
  if (span) return mixAt(mix.value.global, mix.value.ranges, partId, span.from);
  return clampMix(mix.value.global[partId] ?? defaultMixOf(partId));
}

/** 面板行：乐器名 + 当前时间段的平均力度档位 + 「力度 × 配比」后的响度条。 */
const mixRows = computed(() => {
  const score = bandScore.value;
  if (!score) return [];
  const span = activeSpan.value;
  return score.parts.map(part => {
    const velocity = partAverageVelocity(part, span?.from, span?.to);
    const gain = gainOf(part.id);
    return {
      id: part.id,
      name: t(`band.instrument.${part.id}`),
      velocity,
      level: velocityToLevel(velocity),
      gain,
      meter: Math.min(100, Math.round((velocity / 127) * clampMix(gain) * 100))
    };
  });
});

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
      // 谱库里存的整队谱可能没有逐音力度（或整轨恒定力度），读进来先补一遍，
      // 否则总谱又会回到「所有音一个响度」。
      bandScore.value = shapeBandScoreDynamics(await readBandFile(bandPath));
      loadMix(bandScore.value);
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
    loadMix(bandScore.value);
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
          // 按事件所在小节解析配比：这一小节被段落覆盖就用覆盖值，否则用全曲值。
          const gain = bandGainAt(event.velocity, event.partId, event.measureIndex, mix.value);
          if (gain <= 0) return; // 这一段把这件乐器拉到静音
          if (event.partId === 'drum') {
            const drum = MIDI_TO_DRUM.get(event.midi);
            if (drum) playDrumHit(drum, gain);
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
          // 每个音自己的力度（同轨内部的强弱）× 该时段该乐器的配比（谁主谁次），
          // 时值直接用总谱算出的真实时长，不再一律按四分音符截断。
          playNote(event.midi, 'quarter', voice, gain, event.durationSec);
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

  // 主次混音：每件乐器一条，力度档位 + 响度条 + 音量滑块
  &__mix {
    flex: 0 0 auto;
    margin: 0 0 1rem;
    padding: 0.7rem 0.85rem 0.55rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  &__mix-head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.3rem 0.7rem;
    margin-bottom: 0.45rem;
  }

  &__mix-title {
    margin: 0;
    font-family: var(--font-display);
    font-size: 0.9rem;
    font-weight: 600;
    color: var(--ink);
  }

  &__mix-hint {
    margin: 0;
    font-size: 0.72rem;
    line-height: 1.5;
    color: var(--ink-3);
  }

  // 时间段选择：全曲 / 小节 N–M，右侧可清除本段覆盖
  &__mix-scope {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-left: auto;
  }

  &__mix-scope-label {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.72rem;
    color: var(--ink-3);

    select {
      max-width: 12rem;
      height: 1.6rem;
      padding: 0 0.3rem;
      font-size: 0.75rem;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--line-strong);
      border-radius: var(--radius-sm);
      cursor: pointer;
    }
  }

  &__mix-reset {
    height: 1.6rem;
    padding: 0 0.5rem;
    font-size: 0.72rem;
    color: var(--ink-2);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    cursor: pointer;

    &:hover {
      color: var(--ink);
      border-color: var(--ink-3);
    }
  }

  &__mix-list {
    display: grid;
    // min(20rem, 100%)：窄屏（<340px 可用宽度）自动退成一列，不撑破父容器
    grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
    gap: 0.15rem 1.1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  &__mix-row {
    display: grid;
    grid-template-columns: 3.2rem 2.1rem minmax(2.5rem, 1fr) minmax(4rem, 6rem) 2.4rem;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.12rem 0;
    font-size: 0.75rem;
    color: var(--ink-2);
  }

  &__mix-name {
    overflow: hidden;
    font-weight: 500;
    color: var(--ink);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &__mix-level {
    font-family: var(--font-display);
    font-style: italic;
    font-size: 0.78rem;
    color: var(--ink-3);
  }

  &__mix-meter {
    position: relative;
    height: 0.32rem;
    overflow: hidden;
    background: var(--surface-3);
    border-radius: 999px;
  }

  &__mix-meter-fill {
    display: block;
    height: 100%;
    max-width: 100%;
    background: var(--accent);
    border-radius: inherit;
    transition: width 0.2s var(--ease);
  }

  &__mix-range {
    width: 100%;
    min-width: 0;
    height: 1rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  &__mix-pct {
    font-variant-numeric: tabular-nums;
    text-align: right;
    color: var(--ink-3);
  }
}
</style>
