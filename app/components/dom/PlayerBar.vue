<template>
  <div
    class="player-bar"
    :class="{ 'player-bar--collapsed': collapsed }">
    <template v-if="!collapsed">
      <button
        class="player-bar__btn"
        data-test="player-toggle"
        @click="toggle">
        {{ isPlaying ? t('player.stop') : t('player.play') }}
      </button>
      <!-- 播放模式：单次（播到结尾停）/ 循环（播到结尾从头继续）；播放中锁定 -->
      <select
        class="player-bar__loop"
        data-test="player-loop-mode"
        v-model="loopModeProxy"
        :disabled="isPlaying"
        :title="t('player.loopMode')">
        <option value="once">{{ t('player.loopOnce') }}</option>
        <option value="loop">{{ t('player.loopLoop') }}</option>
      </select>
      <label class="player-bar__bpm">
        {{ t('player.tempo') }}
        <input
          type="range"
          min="40"
          max="300"
          step="1"
          v-model.number="bpmProxy"
          :disabled="isPlaying || tabMode" />
        <span>{{ bpm }} BPM</span>
      </label>
      <label class="player-bar__duration">
        {{ t('player.duration') }}
        <select v-model="selectedDuration">
          <option
            v-for="d in DURATIONS"
            :key="d.value"
            :value="d.value">
            {{ t(d.labelKey) }}
          </option>
        </select>
      </label>
      <button
        class="player-bar__mini"
        :title="t('player.addNote')"
        @click="addNote(60)">
        ＋
      </button>
      <button
        class="player-bar__mini"
        :disabled="!selectedId"
        :title="t('player.removeNote')"
        @click="removeNote(selectedId!)">
        －
      </button>
      <button
        class="player-bar__mini"
        :class="{ 'player-bar__mini--on': isTied }"
        :disabled="!canTie"
        :title="isTied ? t('player.tieOn') : t('player.tieOff')"
        @click="onToggleTie">
        ⌒
      </button>
      <button
        class="player-bar__mini"
        :title="t('player.reset')"
        @click="reset">
        ↺
      </button>
      <span class="player-bar__note">
        {{ currentLabel }}
      </span>
      <button
        class="player-bar__collapse"
        data-test="player-collapse"
        :title="t('player.collapse')"
        @click="setCollapsed(true)">
        «
      </button>
    </template>
    <template v-else>
      <button
        class="player-bar__orb"
        data-test="player-mini-toggle"
        :title="isPlaying ? t('player.stop') : t('player.play')"
        @click="toggle">
        {{ isPlaying ? '⏸' : '▶' }}
      </button>
      <button
        class="player-bar__expand"
        data-test="player-expand"
        :title="t('player.expand')"
        @click.stop="setCollapsed(false)">
        »
      </button>
    </template>
  </div>
</template>

<script lang="ts" setup>
import { DURATIONS, midiToName } from '@/composables/score';
import { useScore } from '@/composables/useScore';
import { useTonePreview, type PreviewLoopMode } from '@/composables/audio/useTonePreview';
import { useTabPreviewBridge } from '@/composables/tab/tabPreviewBridge';
import { documentToPreviewTimeline, isSimpleDocument } from '@/composables/editor/editorDocument';

// 组件内文案统一走 useI18n 的 t()：语言切换时模板/computed 会随 locale 一起重算。
const { t } = useI18n();

/** Collapsed state persisted across reloads; the expanded bar is the default. */
const COLLAPSE_KEY = 'anon:playerCollapsed';
const collapsed = ref(false);
if (import.meta.client) collapsed.value = localStorage.getItem(COLLAPSE_KEY) === '1';

/** Switch bar/orb without touching playback; the orb keeps its own play/stop trigger. */
function setCollapsed(value: boolean): void {
  collapsed.value = value;
  if (import.meta.client) localStorage.setItem(COLLAPSE_KEY, value ? '1' : '0');
}

const { isPlaying, currentNoteId, lastPlayedMidi, play, playPreviewEvents, stop, loopMode, setLoopMode } =
  useTonePreview();
const {
  notes,
  marks,
  bpm,
  document,
  selectedId,
  selectedDuration,
  setBpm,
  addNote,
  removeNote,
  canToggleTie,
  toggleTie,
  reset
} = useScore();

/**
 * 非钢琴视图的播放数据（由编辑器页同步过来）。
 * null = 钢琴视图（播 notes）；数组 = 吉他 / 贝斯 / 鼓视图（播这份适配结果，空数组就不发声）。
 * `tabPreviewVoice` 决定用哪种音色（吉他 = 钢琴合成器，贝斯 = 锯齿贝斯，鼓 = 合成鼓组）。
 */
const { tabPreviewEvents, tabPreviewVoice } = useTabPreviewBridge();
const tabMode = computed<boolean>(() => tabPreviewEvents.value !== null);

/** 播放中切视图：先停掉旧数据源的排程，避免两套谱的音响重叠。 */
watch(tabMode, () => {
  if (isPlaying.value) stop();
});

/** 双向绑定：滑块写回乐谱状态（自动持久化）。 */
const bpmProxy = computed<number>({
  get: () => bpm.value,
  set: value => setBpm(value)
});

/** 播放模式下拉：读引擎的 loopMode，写时走 setLoopMode（持久化到 localStorage）。 */
const loopModeProxy = computed<PreviewLoopMode>({
  get: () => loopMode.value,
  set: value => setLoopMode(value)
});

/** 只有相邻同音高音符才能连音。 */
const canTie = computed<boolean>(() => selectedId.value !== null && canToggleTie(selectedId.value));
/** 当前选中音符是否已带连音标记。 */
const isTied = computed<boolean>(
  () => selectedId.value !== null && notes.value.find(n => n.id === selectedId.value)?.tieToNext === true
);

function onToggleTie(): void {
  if (selectedId.value !== null) toggleTie(selectedId.value);
}

function toggle(): void {
  if (isPlaying.value) {
    stop();
  } else if (tabPreviewEvents.value !== null) {
    // 吉他 / 贝斯 / 鼓视图：播放谱面上那份适配结果（空谱 -> events 为空 -> 不发声）
    playPreviewEvents(tabPreviewEvents.value, undefined, { voice: tabPreviewVoice.value });
  } else if (!isSimpleDocument(document.value)) {
    // 有和弦 / 附点 / 连音 / 倚音 / 演奏法：按文档的精确时值排程（断奏缩短、延长加长）。
    const { events, totalSec } = documentToPreviewTimeline(document.value);
    playPreviewEvents(events, totalSec, { voice: 'synth' });
  } else {
    // 反复记号参与播放：由播放引擎展开演奏顺序（段落反复 / 房子 / D.C. / D.S.）
    play(notes.value, bpm.value, marks.value);
  }
}

const currentLabel = computed<string>(() => {
  if (currentNoteId.value) {
    const note = notes.value.find(n => n.id === currentNoteId.value);
    // 吉他谱的 noteId 不在钢琴 notes 里：直接显示播放引擎报的 MIDI 音名。
    if (note) return t('player.nowPlaying', { note: midiToName(note.midi) });
  }
  if (lastPlayedMidi.value !== null) return t('player.nowPlaying', { note: midiToName(lastPlayedMidi.value) });
  return t('player.ready');
});
</script>

<style lang="scss" scoped>
.player-bar {
  position: fixed;
  right: 1.1rem;
  bottom: 1.1rem;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: 0.6rem;
  row-gap: 0.4rem;
  max-width: calc(100vw - 2rem);
  padding: 0.5rem 0.65rem 0.5rem 0.55rem;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(14px) saturate(1.3);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-3);
  font-size: 0.8rem;
  color: var(--ink-2);

  // 极窄屏：整条拉成通栏、控件收一圈，避免折成三四行、右侧还空一块
  @media (max-width: 460px) {
    left: 0.6rem;
    right: 0.6rem;
    bottom: 0.6rem;
    gap: 0.4rem;
    row-gap: 0.35rem;
    padding: 0.45rem 0.5rem;
    max-width: none;

    .player-bar__btn {
      min-width: 3.2rem;
      padding: 0 0.55rem;
    }

    .player-bar__bpm,
    .player-bar__duration {
      gap: 0.28rem;
      font-size: 0.62rem;

      input {
        width: 4.4rem;
      }

      span {
        min-width: 3rem;
        font-size: 0.72rem;
      }

      select {
        font-size: 0.72rem;
      }
    }

    .player-bar__mini {
      width: 1.5rem;
      height: 1.5rem;
      font-size: 0.85rem;
    }

    .player-bar__note {
      padding: 0.15rem 0.4rem;
      font-size: 0.66rem;
    }
  }

  &__btn {
    min-width: 4rem;
    height: var(--control-h);
    padding: 0 0.85rem;
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: var(--ink-inverse);
    cursor: pointer;
    font-weight: 600;
    letter-spacing: 0.02em;
    box-shadow: 0 1px 2px rgba(47, 95, 168, 0.28);
    transition:
      background 0.15s var(--ease),
      border-color 0.15s var(--ease);

    &:hover {
      background: var(--accent-hover);
      border-color: var(--accent-hover);
    }
  }

  &__bpm,
  &__duration {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    white-space: nowrap;
    color: var(--ink-3);

    input {
      width: 5rem;
    }

    select {
      height: var(--control-h-sm);
      padding: 0 0.35rem;
      border: 1px solid var(--line-strong);
      border-radius: var(--radius-xs);
      background: var(--surface);
      color: var(--ink);
      font-size: 0.78rem;
      text-transform: none;
    }

    // 数值（120 BPM / 音名）强调成正文色，标签保持灰
    span {
      color: var(--ink);
      font-size: 0.78rem;
      font-weight: 600;
      letter-spacing: 0;
      text-transform: none;
      font-variant-numeric: tabular-nums;
      min-width: 3.6rem;
    }
  }

  // 速度滑块：细轨 + 强调色圆钮
  input[type='range'] {
    appearance: none;
    height: 4px;
    border-radius: var(--radius-pill);
    background: var(--line-strong);
    cursor: pointer;

    &::-webkit-slider-thumb {
      appearance: none;
      width: 13px;
      height: 13px;
      border-radius: 50%;
      background: var(--accent);
      border: 2px solid var(--surface);
      box-shadow: var(--shadow-1);
    }

    &:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
  }

  &__loop {
    height: var(--control-h-sm);
    padding: 0 0.35rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-xs);
    background: var(--surface);
    color: var(--ink);
    font-size: 0.78rem;

    &:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
  }

  &__mini {
    width: 1.7rem;
    height: 1.7rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-xs);
    background: var(--surface);
    color: var(--ink-2);
    cursor: pointer;
    font-size: 0.95rem;
    line-height: 1;
    transition:
      background 0.15s var(--ease),
      border-color 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover:not(:disabled) {
      background: var(--surface-3);
      border-color: var(--ink-3);
      color: var(--ink);
    }

    &:disabled {
      opacity: 0.35;
      cursor: not-allowed;
    }

    &--on {
      background: var(--accent-soft);
      border-color: var(--accent-border);
      color: var(--accent);
    }
  }

  &__note {
    padding: 0.2rem 0.55rem;
    border-radius: var(--radius-pill);
    background: var(--surface-3);
    color: var(--ink-2);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  &__collapse,
  &__expand {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.4rem;
    height: 1.4rem;
    padding: 0;
    color: var(--ink-3);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-xs);
    cursor: pointer;
    line-height: 1;
    transition:
      background 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover {
      background: var(--surface-3);
      color: var(--ink);
    }
  }

  &--collapsed {
    width: 3.2rem;
    height: 3.2rem;
    justify-content: center;
    padding: 0;
    border-radius: 50%;
    background: var(--accent);
    border-color: var(--accent);
    box-shadow: 0 8px 24px rgba(47, 95, 168, 0.38);
  }

  &__orb {
    width: 2.8rem;
    height: 2.8rem;
    padding: 0;
    color: var(--ink-inverse);
    background: transparent;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
    font-size: 1.05rem;
    line-height: 1;
  }

  &__expand {
    position: absolute;
    top: -0.3rem;
    right: -0.3rem;
    width: 1.3rem;
    height: 1.3rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 50%;
    font-size: 0.75rem;
  }
}
</style>
