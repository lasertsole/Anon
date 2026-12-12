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
  right: 1rem;
  bottom: 1rem;
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.6rem 1rem;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid #ccc;
  border-radius: 0.75rem;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
  font-size: 0.85rem;

  &__btn {
    padding: 0.4rem 0.9rem;
    border: none;
    border-radius: 0.5rem;
    background: #e8590c;
    color: #fff;
    cursor: pointer;
    font-weight: 600;
    &:hover {
      background: #d9480f;
    }
  }

  &__bpm,
  &__duration {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    input {
      width: 5.5rem;
    }
    select {
      padding: 0.2rem 0.35rem;
      border: 1px solid #adb5bd;
      border-radius: 0.3rem;
      background: #fff;
    }
  }

  &__loop {
    padding: 0.2rem 0.35rem;
    border: 1px solid #adb5bd;
    border-radius: 0.3rem;
    background: #fff;

    &:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
  }

  &__mini {
    width: 1.9rem;
    height: 1.9rem;
    border: 1px solid #adb5bd;
    border-radius: 0.4rem;
    background: #f8f9fa;
    cursor: pointer;
    font-size: 1rem;
    line-height: 1;
    &:hover:not(:disabled) {
      background: #e9ecef;
    }
    &:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
    &--on {
      background: #d0ebff;
      border-color: #1971c2;
      color: #1971c2;
    }
  }

  &__note {
    min-width: 4.5rem;
    text-align: right;
    color: #495057;
  }

  &__collapse,
  &__expand {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    color: #666;
    background: #f8f9fa;
    border: 1px solid #adb5bd;
    border-radius: 0.35rem;
    cursor: pointer;
    line-height: 1;

    &:hover {
      background: #e9ecef;
      color: #1971c2;
    }
  }

  &--collapsed {
    width: 3rem;
    height: 3rem;
    justify-content: center;
    padding: 0;
    border-radius: 50%;
    background: #1971c2;
    border-color: #1971c2;
  }

  &__orb {
    width: 2.7rem;
    height: 2.7rem;
    padding: 0;
    color: #fff;
    background: transparent;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
    font-size: 1.1rem;
    line-height: 1;
  }

  &__expand {
    position: absolute;
    top: -0.35rem;
    right: -0.35rem;
    width: 1.25rem;
    height: 1.25rem;
    font-size: 0.8rem;
  }
}
</style>
