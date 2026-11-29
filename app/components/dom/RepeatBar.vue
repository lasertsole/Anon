<template>
    <div class="repeat-bar" :class="{ 'repeat-bar--collapsed': collapsed }">
        <div class="repeat-bar__title" @click="collapsed = !collapsed">
            {{ t('repeat.title') }}
            <span class="repeat-bar__count" v-if="marks.length">{{ t('repeat.count', { count: marks.length }) }}</span>
            <span class="repeat-bar__fold">{{ collapsed ? '▸' : '▾' }}</span>
        </div>

        <div class="repeat-bar__body" v-show="!collapsed">

        <!-- 记号插入位置：小节线锚点，等价于「第 N 个音符之前」 -->
        <label class="repeat-bar__position">
            <span>{{ t('repeat.position') }}</span>
            <input
                type="range" min="0" :max="notes.length" step="1"
                v-model.number="position"
            />
            <span class="repeat-bar__position-text">{{ positionText }}</span>
        </label>

        <div class="repeat-bar__grid">
            <button
                v-for="type in REPEAT_MARK_ORDER"
                :key="type"
                class="repeat-bar__btn"
                :class="{ 'repeat-bar__btn--on': isActive(type) }"
                :title="t(REPEAT_MARK_META[type].hintKey)"
                @click="onToggle(type)"
            >
                <span class="repeat-bar__glyph">{{ REPEAT_MARK_META[type].glyph }}</span>
                <span class="repeat-bar__label">{{ t(REPEAT_MARK_META[type].labelKey) }}</span>
            </button>
        </div>

        <div class="repeat-bar__options">
            <label>
                {{ t('repeat.volta') }}
                <select v-model.number="voltaValue">
                    <option v-for="n in 3" :key="n" :value="n">{{ t('score.voltaNumber', { number: n }) }}</option>
                </select>
            </label>
            <label>
                {{ t('repeat.times') }}
                <select v-model.number="repeatTimes">
                    <option v-for="n in [2, 3, 4]" :key="n" :value="n">{{ n }}</option>
                </select>
            </label>
            <label>
                D.C./D.S.
                <select v-model="jumpEnding">
                    <option value="">{{ t('repeat.none') }}</option>
                    <option value="fine">{{ t('score.alFine') }}</option>
                    <option value="coda">{{ t('score.alCoda') }}</option>
                </select>
            </label>
        </div>

        <!-- 已添加的记号：点一下即删除 -->
        <div class="repeat-bar__list" v-if="marks.length">
            <button
                v-for="mark in sortedMarks"
                :key="mark.id"
                class="repeat-bar__chip"
                :title="t('repeat.chipDelete', { mark: describe(mark) })"
                @click="removeMark(mark.id)"
            >
                {{ describe(mark) }} ✕
            </button>
        </div>
        <button class="repeat-bar__clear" :disabled="!marks.length" @click="clearMarks">
            {{ t('repeat.clearAll') }}
        </button>
        <button class="repeat-bar__clear" @click="applyDemo">
            {{ t('repeat.applyDemo') }}
        </button>

        <div class="repeat-bar__plan">
            {{ t('repeat.plan', { count: planLength, total: notes.length }) }}
        </div>
        </div>
    </div>
</template>

<script lang="ts" setup>
import {
    REPEAT_MARK_META,
    REPEAT_MARK_ORDER,
    midiToName,
    type RepeatMark,
    type RepeatMarkType,
} from '@/composables/score';
import { buildPlaybackOrder } from '@/composables/repeatNavigation';
import { useScore } from '@/composables/useScore';

const { notes, marks, selectedId, addMark, toggleMark, removeMark, clearMarks } = useScore();

/**
 * 所有展示文案都从中央四语字典取：`t` 在 setup 里拿到，模板与 computed 都随 locale 重算。
 * （模块级常量里没有 setup 上下文，所以 REPEAT_MARK_META 只存词条 key。）
 */
const { t } = useI18n();

/** 面板折叠状态（谱面是整屏画布，面板会挡住第一行谱，可收起）。 */
const collapsed = ref<boolean>(false);

/** 当前插入位置（第 position 个音符之前）。 */
const position = ref<number>(0);
/** 房子的房号。 */
const voltaValue = ref<number>(1);
/** :‖ 的总演奏遍数。 */
const repeatTimes = ref<number>(2);
/** D.C./D.S. 的收尾方式。 */
const jumpEnding = ref<'' | 'fine' | 'coda'>('');

/** 选中音符时，位置自动跟到该音符之前，方便「点音符 -> 加记号」。 */
watch(selectedId, (id) => {
    if (!id) return;
    const index = notes.value.findIndex((n) => n.id === id);
    if (index >= 0) position.value = index;
});

/** 音符被删/增后把位置夹回合法范围。 */
watch(
    () => notes.value.length,
    (length) => {
        if (position.value > length) position.value = length;
    },
);

const positionText = computed<string>(() => {
    if (notes.value.length === 0) return t('repeat.positionEmpty');
    if (position.value <= 0) return t('repeat.positionStart');
    if (position.value >= notes.value.length) return t('repeat.positionEnd');
    const note = notes.value[position.value];
    return t('repeat.positionBefore', {
        index: position.value + 1,
        note: note ? midiToName(note.midi) : '?',
    });
});

/** 当前位置是否已经有该类型记号（按钮高亮）。 */
function isActive(type: RepeatMarkType): boolean {
    return marks.value.some(
        (m) =>
            m.type === type &&
            m.index === position.value &&
            (type !== 'volta' || (m.value ?? 1) === voltaValue.value),
    );
}

function onToggle(type: RepeatMarkType): void {
    if (notes.value.length === 0) return;
    if (type === 'volta') {
        toggleMark('volta', position.value, { value: voltaValue.value });
        return;
    }
    if (type === 'repeatEnd') {
        toggleMark('repeatEnd', position.value, { times: repeatTimes.value });
        return;
    }
    if (type === 'dc' || type === 'ds') {
        toggleMark(type, position.value, {
            ending: jumpEnding.value === '' ? undefined : jumpEnding.value,
        });
        return;
    }
    toggleMark(type, position.value);
}

/**
 * 一键套用示例：示例旋律 8 个音，
 * 反复区间 [0,8)，1. 房子 [4,6)、2. 房子 [6,8)。
 * 播放：0 1 2 3 4 5 | 0 1 2 3 6 7。
 */
function applyDemo(): void {
    const count = notes.value.length;
    if (count < 2) return;
    clearMarks();
    const half = Math.floor(count / 2);
    const second = Math.min(count, half + Math.max(1, Math.ceil(count / 4)));
    addMark({ type: 'repeatStart', index: 0 });
    addMark({ type: 'volta', index: half, value: 1 });
    addMark({ type: 'volta', index: second, value: 2 });
    addMark({ type: 'repeatEnd', index: count, times: 2 });
    position.value = 0;
}

const sortedMarks = computed<RepeatMark[]>(() =>
    [...marks.value].sort((a, b) => a.index - b.index || a.type.localeCompare(b.type)),
);

/**
 * 记号的可读描述，例如「:‖ 反复结束 · 第 3 音前」。
 * 整句走 repeat.chip 的命名插值，只有乐理符号（房号「1.」、遍数「×3」、al Fine/al Coda）
 * 作为片段拼进去——这些片段本身也是从字典取的多语词条。
 */
function describe(mark: RepeatMark): string {
    const meta = REPEAT_MARK_META[mark.type];
    const where =
        mark.index <= 0
            ? t('repeat.whereStart')
            : mark.index >= notes.value.length
                ? t('repeat.whereEnd')
                : t('repeat.whereBefore', { index: mark.index + 1 });
    const extra =
        mark.type === 'volta'
            ? ` ${t('score.voltaNumber', { number: mark.value ?? 1 })}`
            : mark.type === 'repeatEnd' && (mark.times ?? 2) > 2
                ? ` ×${mark.times}`
                : (mark.type === 'dc' || mark.type === 'ds') && mark.ending
                    ? ` ${mark.ending === 'fine' ? t('score.alFine') : t('score.alCoda')}`
                    : '';
    return t('repeat.chip', {
        glyph: meta.glyph,
        label: t(meta.labelKey),
        extra,
        where,
    });
}

/** 播放计划长度，直观反映反复记号是否生效。 */
const planLength = computed<number>(() =>
    buildPlaybackOrder(notes.value.length, marks.value).length,
);
</script>

<style lang="scss" scoped>
    .repeat-bar {
        position: fixed;
        left: 1rem;
        top: 1rem;
        width: 17rem;
        max-height: calc(100vh - 2rem);
        overflow-y: auto;
        padding: 0.6rem 0.7rem 0.7rem;
        background: rgba(255, 255, 255, 0.95);
        border: 1px solid #ccc;
        border-radius: 0.75rem;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
        font-size: 0.75rem;
        color: #212529;
        z-index: 20;

        &__title {
            display: flex;
            align-items: baseline;
            gap: 0.4rem;
            font-weight: 700;
            margin-bottom: 0.45rem;
            cursor: pointer;
            user-select: none;
        }

        &--collapsed {
            width: auto;

            .repeat-bar__title { margin-bottom: 0; }
        }

        &__fold {
            margin-left: auto;
            color: #868e96;
        }

        &__count {
            font-weight: 400;
            color: #868e96;
        }

        &__position {
            display: grid;
            grid-template-columns: auto 1fr;
            align-items: center;
            gap: 0.3rem 0.4rem;
            margin-bottom: 0.45rem;

            input[type="range"] { width: 100%; }

            &-text {
                grid-column: 1 / -1;
                color: #495057;
            }
        }

        &__grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 0.3rem;
            margin-bottom: 0.45rem;
        }

        &__btn {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 0.1rem;
            padding: 0.28rem 0.2rem;
            border: 1px solid #ced4da;
            border-radius: 0.45rem;
            background: #fff;
            cursor: pointer;
            font-size: 0.68rem;
            color: #343a40;

            &:hover { border-color: #e8590c; }

            &--on {
                background: #e8590c;
                border-color: #e8590c;
                color: #fff;

                .repeat-bar__glyph { color: #fff; }
            }
        }

        &__glyph {
            font-family: "Times New Roman", serif;
            font-size: 0.95rem;
            line-height: 1.1;
            color: #1864ab;
        }

        &__label { white-space: nowrap; }

        &__options {
            display: flex;
            gap: 0.35rem;
            flex-wrap: wrap;
            margin-bottom: 0.45rem;

            label {
                display: flex;
                align-items: center;
                gap: 0.2rem;
                color: #495057;
            }

            select { font-size: 0.7rem; }
        }

        &__list {
            display: flex;
            flex-wrap: wrap;
            gap: 0.25rem;
            margin-bottom: 0.45rem;
        }

        &__chip {
            padding: 0.15rem 0.4rem;
            border: 1px solid #ced4da;
            border-radius: 0.75rem;
            background: #f8f9fa;
            cursor: pointer;
            font-size: 0.68rem;
            color: #495057;

            &:hover { border-color: #c92a2a; color: #c92a2a; }
        }

        &__clear {
            width: 100%;
            padding: 0.25rem;
            border: 1px solid #ced4da;
            border-radius: 0.45rem;
            background: #fff;
            cursor: pointer;
            font-size: 0.7rem;

            &:disabled { opacity: 0.45; cursor: not-allowed; }
            &:not(:disabled):hover { border-color: #c92a2a; color: #c92a2a; }
        }

        &__plan {
            margin-top: 0.4rem;
            color: #868e96;
        }
    }
</style>
