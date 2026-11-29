<template>
    <div class="player-bar">
        <button class="player-bar__btn" @click="toggle">
            {{ isPlaying ? '■ 停止' : '▶ 播放' }}
        </button>
        <label class="player-bar__bpm">
            速度
            <input
                type="range" min="60" max="180" step="10"
                v-model.number="bpmProxy"
                :disabled="isPlaying"
            />
            <span>{{ bpm }} BPM</span>
        </label>
        <label class="player-bar__duration">
            时值
            <select v-model="selectedDuration">
                <option v-for="d in DURATIONS" :key="d.value" :value="d.value">
                    {{ d.label }}
                </option>
            </select>
        </label>
        <button class="player-bar__mini" @click="addNote(60)" title="添加一个 C4 音符">＋</button>
        <button class="player-bar__mini" :disabled="!selectedId" @click="removeNote(selectedId!)" title="删除选中音符">－</button>
        <button
            class="player-bar__mini"
            :class="{ 'player-bar__mini--on': isTied }"
            :disabled="!canTie"
            :title="isTied ? '取消与后一音符的连音' : '与后一同音高音符连音'"
            @click="onToggleTie"
        >⌒</button>
        <button class="player-bar__mini" @click="reset" title="重置示例旋律">↺</button>
        <span class="player-bar__note">
            {{ currentLabel }}
        </span>
    </div>
</template>

<script lang="ts" setup>
import { DURATIONS, midiToName } from '@/composables/score';
import { useScore } from '@/composables/useScore';
import { usePianoPlayer } from '@/composables/usePianoPlayer';

const { isPlaying, currentNoteId, lastPlayedMidi, play, stop } = usePianoPlayer();
const {
    notes, marks, bpm, selectedId, selectedDuration,
    setBpm, addNote, removeNote, canToggleTie, toggleTie, reset,
} = useScore();

/** 双向绑定：滑块写回乐谱状态（自动持久化）。 */
const bpmProxy = computed<number>({
    get: () => bpm.value,
    set: (value) => setBpm(value),
});

/** 只有相邻同音高音符才能连音。 */
const canTie = computed<boolean>(() =>
    selectedId.value !== null && canToggleTie(selectedId.value),
);
/** 当前选中音符是否已带连音标记。 */
const isTied = computed<boolean>(() =>
    selectedId.value !== null &&
    notes.value.find((n) => n.id === selectedId.value)?.tieToNext === true,
);

function onToggleTie(): void {
    if (selectedId.value !== null) toggleTie(selectedId.value);
}

function toggle(): void {
    if (isPlaying.value) {
        stop();
    } else {
        // 反复记号参与播放：由播放引擎展开演奏顺序（段落反复 / 房子 / D.C. / D.S.）
        play(notes.value, bpm.value, marks.value);
    }
}

const currentLabel = computed<string>(() => {
    if (currentNoteId.value) {
        const note = notes.value.find((n) => n.id === currentNoteId.value);
        return note ? `♪ ${midiToName(note.midi)}` : '准备就绪';
    }
    if (lastPlayedMidi.value !== null) return `♪ ${midiToName(lastPlayedMidi.value)}`;
    return '准备就绪';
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
        &:hover { background: #d9480f; }
    }

    &__bpm, &__duration {
        display: flex;
        align-items: center;
        gap: 0.35rem;
        input { width: 5.5rem; }
        select {
            padding: 0.2rem 0.35rem;
            border: 1px solid #adb5bd;
            border-radius: 0.3rem;
            background: #fff;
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
        &:hover:not(:disabled) { background: #e9ecef; }
        &:disabled { opacity: 0.4; cursor: not-allowed; }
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
}
</style>
