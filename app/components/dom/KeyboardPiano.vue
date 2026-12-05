<template>
    <div class="kb-piano">
        <div class="kb-piano__hint">
            {{ t('keyboard.hint') }}<b>A W S E D F T G Y H U J K</b> {{ t('keyboard.range') }}
            <label class="kb-piano__toggle">
                <input type="checkbox" v-model="keyboardAddsNote" />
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
                    'kb-key--pressed': pressedMidi === key.midi,
                }"
                @pointerdown.prevent="press(key.midi)"
                @pointerup="release"
                @pointerleave="release"
            >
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
        black: BLACK_PITCHES.has(midi % 12),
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
    position: relative;
    width: 100%;
    padding: 0.6rem 0.8rem;
    background: rgba(255, 255, 255, 0.94);
    border: 1px solid #ccc;
    border-radius: 0.75rem;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
    user-select: none;

    &__hint {
        font-size: 0.75rem;
        color: #495057;
        margin-bottom: 0.5rem;
        b { color: #212529; letter-spacing: 0.05em; }
    }

    &__toggle {
        margin-left: 0.6rem;
        cursor: pointer;
    }

    &__keys {
        display: flex;
        align-items: flex-start;
        gap: 0;
        height: 4rem;
    }
}

.kb-key {
    position: relative;
    width: 2.4rem;
    height: 4rem;
    padding: 0;
    border: 1px solid #adb5bd;
    border-radius: 0 0 0.3rem 0.3rem;
    background: #fff;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    gap: 0.1rem;
    padding-bottom: 0.25rem;

    &--black {
        width: 1.6rem;
        margin: 0 -0.8rem;
        z-index: 2;
        height: 2.5rem;
        background: #343a40;
        color: #fff;
        border-color: #212529;
    }

    &--pressed {
        background: #e8590c;
        color: #fff;
        border-color: #d9480f;
    }

    &__label { font-size: 0.7rem; font-weight: 700; }
    &__note { font-size: 0.6rem; opacity: 0.75; }
}
</style>
