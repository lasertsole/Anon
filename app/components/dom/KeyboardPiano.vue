<template>
  <div class="kb-piano">
    <div class="kb-piano__hint">
      {{ t('keyboard.hint') }}<b>A W S E D F T G Y H U J K</b> {{ t('keyboard.range') }}
      <label class="kb-piano__toggle">
        <input
          type="checkbox"
          v-model="keyboardAddsNote" />
        {{ t('keyboard.addToScore') }}
      </label>
    </div>
    <div class="kb-piano__keys">
      <button
        v-for="key in keys"
        :key="key.midi"
        class="kb-key"
        :class="{
          'kb-key--black': key.black,
          'kb-key--pressed': pressedMidi === key.midi
        }"
        @pointerdown.prevent="press(key.midi)"
        @pointerup="release"
        @pointerleave="release">
        <span class="kb-key__label">{{ key.label }}</span>
        <span class="kb-key__note">{{ key.name }}</span>
      </button>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { KEY_TO_MIDI, MIDI_TO_KEY, midiToName } from '@/composables/score';
import { useScore } from '@/composables/useScore';
import { playNote } from '@/composables/audio/useTonePreview';

const { keyboardAddsNote, selectedDuration, addNote } = useScore();

// 键盘提示文案走四语字典（键位字符 A W S E D… 本身不翻译）。
const { t } = useI18n();

/** 按键按下时记录键盘 midi，松开时清除（屏幕按键的按下态也复用）。 */
const pressedMidi = ref<number | null>(null);
const heldKeys = new Set<string>();

/** C4..C5 的 13 个半音，标注黑键、键位、音名。 */
const BLACK_PITCHES = new Set([1, 3, 6, 8, 10]); // C#, D#, F#, G#, A#
const keys = Array.from({ length: 13 }, (_, i) => {
  const midi = 60 + i;
  return {
    midi,
    label: MIDI_TO_KEY[midi] ?? '',
    name: midiToName(midi),
    black: BLACK_PITCHES.has(midi % 12)
  };
});

function press(midi: number): void {
  pressedMidi.value = midi;
  playNote(midi, selectedDuration.value);
  if (keyboardAddsNote.value) addNote(midi, selectedDuration.value);
}

function release(): void {
  pressedMidi.value = null;
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  const midi = KEY_TO_MIDI[key];
  if (midi === undefined) return;
  // 输入框内不截取按键
  const target = event.target as HTMLElement | null;
  if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
  event.preventDefault();
  if (heldKeys.has(key)) return;
  heldKeys.add(key);
  press(midi);
}

function onKeyUp(event: KeyboardEvent): void {
  const key = event.key.toLowerCase();
  if (KEY_TO_MIDI[key] === undefined) return;
  heldKeys.delete(key);
  if (heldKeys.size === 0) pressedMidi.value = null;
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
});
</script>

<style lang="scss" scoped>
.kb-piano {
  // 收进左侧抽屉后改为相对定位、填满面板（原 fixed 底部悬浮）。
  // 抽屉面板本身就是白卡，这里不再叠边框 / 投影。
  position: relative;
  width: 100%;
  padding: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  user-select: none;

  &__hint {
    margin-bottom: 0.6rem;
    font-size: 0.75rem;
    color: var(--ink-3);

    b {
      color: var(--ink);
      letter-spacing: 0.05em;
    }
  }

  &__toggle {
    margin-left: 0.6rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  &__keys {
    display: flex;
    align-items: flex-start;
    gap: 0;
    height: 4.5rem;
  }
}

.kb-key {
  position: relative;
  width: 2.4rem;
  height: 4.5rem;
  padding: 0 0 0.3rem;
  border: 1px solid var(--line-strong);
  border-radius: 0 0 var(--radius-sm) var(--radius-sm);
  background: var(--surface);
  color: var(--ink-2);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  gap: 0.1rem;
  transition:
    background 0.1s var(--ease),
    color 0.1s var(--ease);

  &:hover {
    background: var(--surface-3);
  }

  &--black {
    width: 1.6rem;
    margin: 0 -0.8rem;
    z-index: 2;
    height: 2.75rem;
    background: #2c2f33;
    color: var(--ink-inverse);
    border-color: #1a1c1f;

    &:hover {
      background: #3a3e43;
    }
  }

  &--pressed {
    background: var(--accent);
    color: var(--ink-inverse);
    border-color: var(--accent-hover);
  }

  &__label {
    font-size: 0.7rem;
    font-weight: 700;
  }

  &__note {
    font-size: 0.6rem;
    opacity: 0.75;
  }
}
</style>
