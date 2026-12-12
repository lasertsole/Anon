<template>
  <!--
    记谱工具条：把 `EditorDocument` 的记谱字段逐项做成录入入口。
    只在钢琴 / 贝斯（大谱表）视图显示；吉他 / 鼓各有自己的编辑器。
    所有操作都作用在「当前选中事件」上（选中靠画布点击），没有选中时禁用。
  -->
  <div
    class="notationBar"
    data-test="notation-bar">
    <div class="notationBar__group">
      <span class="notationBar__label">{{ t('notation.duration') }}</span>
      <select
        v-model="base"
        class="notationBar__select"
        data-test="notation-base"
        @change="applyDuration">
        <option
          v-for="item in DURATIONS"
          :key="item.value"
          :value="item.value">
          {{ t(item.labelKey) }}
        </option>
      </select>
      <select
        v-model.number="dots"
        class="notationBar__select"
        data-test="notation-dots"
        @change="applyDuration">
        <option :value="0">{{ t('notation.dotNone') }}</option>
        <option :value="1">{{ t('notation.dotOne') }}</option>
        <option :value="2">{{ t('notation.dotTwo') }}</option>
      </select>
      <select
        v-model="tuplet"
        class="notationBar__select"
        data-test="notation-tuplet"
        @change="applyDuration">
        <option value="none">{{ t('notation.tupletNone') }}</option>
        <option value="3">{{ t('notation.tuplet3') }}</option>
        <option value="5">{{ t('notation.tuplet5') }}</option>
        <option value="7">{{ t('notation.tuplet7') }}</option>
      </select>
      <button
        class="notationBar__btn"
        data-test="notation-rest"
        :title="t('notation.rest')"
        @click="onRest">
        𝄽
      </button>
    </div>

    <div class="notationBar__group">
      <span class="notationBar__label">{{ t('notation.chord') }}</span>
      <input
        v-model.number="chordMidi"
        class="notationBar__num"
        type="number"
        min="0"
        max="127"
        data-test="notation-chord-midi" />
      <button
        class="notationBar__btn"
        data-test="notation-chord-add"
        :disabled="!hasSelection"
        :title="t('notation.chordAdd')"
        @click="onChordAdd">
        ＋
      </button>
      <span class="notationBar__label">{{ t('notation.grace') }}</span>
      <input
        v-model.number="graceMidi"
        class="notationBar__num"
        type="number"
        min="0"
        max="127"
        data-test="notation-grace-midi" />
      <button
        class="notationBar__btn"
        data-test="notation-grace-add"
        :disabled="!hasSelection"
        :title="t('notation.graceAdd')"
        @click="onGraceAdd">
        ♪
      </button>
      <button
        class="notationBar__btn"
        data-test="notation-slur"
        :disabled="!hasSelection"
        :title="t('notation.slur')"
        @click="slurSelectionToNext">
        ⌒
      </button>
      <button
        class="notationBar__btn"
        :class="{ 'notationBar__btn--on': hasArticulation('staccato') }"
        data-test="notation-staccato"
        :disabled="!hasSelection"
        :title="t('notation.staccato')"
        @click="toggleSelectedArticulation('staccato')">
        ·
      </button>
      <button
        class="notationBar__btn"
        :class="{ 'notationBar__btn--on': hasArticulation('fermata') }"
        data-test="notation-fermata"
        :disabled="!hasSelection"
        :title="t('notation.fermata')"
        @click="toggleSelectedArticulation('fermata')">
        𝄐
      </button>
    </div>

    <div class="notationBar__group">
      <span class="notationBar__label">{{ t('notation.dynamic') }}</span>
      <select
        v-model="dynamicLevel"
        class="notationBar__select"
        data-test="notation-dynamic-level">
        <option
          v-for="level in DYNAMIC_LEVELS"
          :key="level"
          :value="level">
          {{ level }}
        </option>
      </select>
      <button
        class="notationBar__btn"
        data-test="notation-dynamic-add"
        :disabled="!hasSelection"
        :title="t('notation.dynamicAdd')"
        @click="onDynamicAdd">
        {{ t('notation.add') }}
      </button>
    </div>

    <div class="notationBar__group">
      <span class="notationBar__label">{{ t('notation.clef') }}</span>
      <select
        v-model="clefPart"
        class="notationBar__select"
        data-test="notation-clef-part">
        <option value="up">{{ t('notation.staffUp') }}</option>
        <option value="down">{{ t('notation.staffDown') }}</option>
      </select>
      <select
        v-model="clefName"
        class="notationBar__select"
        data-test="notation-clef-name">
        <option value="treble">Treble</option>
        <option value="bass">Bass</option>
        <option value="alto">Alto</option>
        <option value="tenor">Tenor</option>
      </select>
      <button
        class="notationBar__btn"
        data-test="notation-clef-apply"
        :disabled="!hasSelection"
        :title="t('notation.clefAdd')"
        @click="onClefAdd">
        {{ t('notation.add') }}
      </button>
    </div>

    <div class="notationBar__group">
      <span class="notationBar__label">{{ t('notation.timeSignature') }}</span>
      <input
        v-model.number="timeNum"
        class="notationBar__num"
        type="number"
        min="1"
        max="32"
        data-test="notation-time-num" />
      <span>/</span>
      <input
        v-model.number="timeDen"
        class="notationBar__num"
        type="number"
        min="1"
        max="32"
        data-test="notation-time-den" />
      <span class="notationBar__label">{{ t('notation.keySignature') }}</span>
      <select
        v-model.number="fifths"
        class="notationBar__select"
        data-test="notation-key">
        <option
          v-for="value in KEY_CHOICES"
          :key="value"
          :value="value">
          {{ value > 0 ? `${value}♯` : value < 0 ? `${-value}♭` : '—' }}
        </option>
      </select>
      <button
        class="notationBar__btn"
        data-test="notation-meter-apply"
        :title="t('notation.meterApply')"
        @click="onMeterApply">
        {{ t('notation.add') }}
      </button>
    </div>

    <div class="notationBar__group">
      <span class="notationBar__label">{{ t('notation.voice') }}</span>
      <select
        v-model.number="voice"
        class="notationBar__select"
        data-test="notation-voice"
        :disabled="!hasSelection"
        @change="onVoice">
        <option :value="0">{{ t('notation.voiceMain') }}</option>
        <option :value="1">{{ t('notation.voiceSecond') }}</option>
      </select>
      <span class="notationBar__label">{{ t('notation.staff') }}</span>
      <select
        v-model.number="staff"
        class="notationBar__select"
        data-test="notation-staff"
        :disabled="!hasSelection"
        @change="onStaff">
        <option :value="0">{{ t('notation.staffUp') }}</option>
        <option :value="1">{{ t('notation.staffDown') }}</option>
      </select>
    </div>

    <div class="notationBar__group">
      <span class="notationBar__label">{{ t('notation.accidental') }}</span>
      <select
        v-model="accidental"
        class="notationBar__select"
        data-test="notation-accidental"
        :disabled="!hasSelection"
        @change="onAccidental">
        <option value="none">{{ t('notation.accidentalNone') }}</option>
        <option value="sharp">{{ t('notation.accidentalSharp') }}</option>
        <option value="flat">{{ t('notation.accidentalFlat') }}</option>
        <option value="natural">{{ t('notation.accidentalNatural') }}</option>
        <option value="double-sharp">{{ t('notation.accidentalDoubleSharp') }}</option>
        <option value="double-flat">{{ t('notation.accidentalDoubleFlat') }}</option>
      </select>
      <span class="notationBar__label">{{ t('notation.beamGroup') }}</span>
      <input
        v-model="beamGroup"
        class="notationBar__num"
        type="text"
        maxlength="16"
        placeholder="auto"
        data-test="notation-beam-group"
        :disabled="!hasSelection" />
      <button
        class="notationBar__btn"
        data-test="notation-beam-apply"
        :disabled="!hasSelection"
        :title="t('notation.beamApply')"
        @click="onBeamApply">
        {{ t('notation.add') }}
      </button>
      <button
        class="notationBar__btn"
        data-test="notation-beam-clear"
        :disabled="!hasSelection"
        :title="t('notation.beamClear')"
        @click="onBeamClear">
        ×
      </button>
    </div>
  </div>
</template>

<script lang="ts" setup>
/**
 * 记谱工具条（edition 大谱表视图）。
 *
 * 数据入口全部是 `useScore` 的文档级操作（纯函数更新 `EditorDocument`），组件自己只
 * 保存「下一次录入用什么」的 UI 选择：时值组合、和弦 / 倚音音高、力度、谱号等。
 * 选中音上已有的记谱（时值 / 声部 / 谱表 / 演奏法）在选中变化时回显。
 */
import { DURATIONS, type NoteDuration } from '@/composables/score';
import { useScore } from '@/composables/useScore';
import { durationSpecOf, findEvent, type DurationSpec } from '@/composables/editor/editorDocument';
import type { Accidental, DynamicLevel } from '@/composables/scoreModel';

const { t } = useI18n();

const {
  selectedId,
  selectedDuration,
  document,
  setNoteDurationSpec,
  addRest,
  addChordToneToSelection,
  toggleSelectedArticulation,
  setSelectedGrace,
  slurSelectionToNext,
  addDynamicAtSelection,
  addClefChangeAtSelection,
  setScoreTimeSignature,
  setScoreKeySignature,
  setSelectedVoice,
  setSelectedStaff,
  setSelectedAccidental,
  setSelectedBeamGroup
} = useScore();

/** 力度档位（与 scoreModel.DynamicLevel 一致）。 */
const DYNAMIC_LEVELS: DynamicLevel[] = ['pp', 'p', 'mp', 'mf', 'f', 'ff'];

/** 调号下拉（-7..7 五度圈）。 */
const KEY_CHOICES = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7];

const base = ref<NoteDuration>('quarter');
const dots = ref<0 | 1 | 2>(0);
const tuplet = ref<'none' | '3' | '5' | '7'>('none');
const chordMidi = ref(64);
const graceMidi = ref(62);
const dynamicLevel = ref<DynamicLevel>('mf');
const clefPart = ref<'up' | 'down'>('up');
const clefName = ref<'treble' | 'bass' | 'alto' | 'tenor'>('bass');
const timeNum = ref(4);
const timeDen = ref(4);
const fifths = ref(0);
const voice = ref(0);
const staff = ref(0);
/** 临时记号下拉（none = 按调号默认，不显式画）。 */
const accidental = ref<'none' | Accidental>('none');
/** 手动符杠组（空 = 自动分组）。 */
const beamGroup = ref('');

const hasSelection = computed<boolean>(() => selectedId.value !== null);

/** 当前选中的事件（没有选中返回 undefined）。 */
const selectedEvent = computed(() => {
  const id = selectedId.value;
  return id ? findEvent(document.value, id) : undefined;
});

/** 选中音是否带某个演奏法。 */
function hasArticulation(articulation: 'staccato' | 'fermata'): boolean {
  return selectedEvent.value?.articulations?.includes(articulation) ?? false;
}

/** UI 选择 -> 时值组合。 */
function currentSpec(): DurationSpec {
  const map = { '3': { num: 2, den: 3 }, '5': { num: 4, den: 5 }, '7': { num: 4, den: 7 } } as const;
  const spec: DurationSpec = { base: base.value, dots: dots.value };
  if (tuplet.value !== 'none') spec.tuplet = map[tuplet.value];
  return spec;
}

/**
 * 应用时值：既更新「新音符默认时值」，也改当前选中音。
 *
 * 新音符默认时值只记基值（`selectedDuration`），附点 / 连音随每次录入的 spec 一起写。
 */
function applyDuration(): void {
  selectedDuration.value = base.value;
  const id = selectedId.value;
  if (!id) return;
  setNoteDurationSpec(id, currentSpec());
}

/** 插入休止（不选中新事件，避免误改）。 */
function onRest(): void {
  addRest(base.value);
}

/** 给选中音叠一个和弦音。 */
function onChordAdd(): void {
  addChordToneToSelection(chordMidi.value);
}

/** 给选中音加一个倚音（默认上方二度）。 */
function onGraceAdd(): void {
  const event = selectedEvent.value;
  if (!event) return;
  const existing = event.grace?.pitches.map(pitch => pitch.midi) ?? [];
  setSelectedGrace([...existing, graceMidi.value]);
}

/** 在选中音处加力度记号。 */
function onDynamicAdd(): void {
  const level = dynamicLevel.value;
  addDynamicAtSelection({ text: level, level });
}

/** 在选中音处换谱号。 */
function onClefAdd(): void {
  addClefChangeAtSelection(clefPart.value, clefName.value);
}

/** 一次写入拍号 + 调号。 */
function onMeterApply(): void {
  setScoreTimeSignature({ num: Math.max(1, Math.round(timeNum.value)), den: Math.max(1, Math.round(timeDen.value)) });
  setScoreKeySignature(fifths.value);
}

/** 改选中音的声部。 */
function onVoice(): void {
  setSelectedVoice(voice.value);
}

/** 改选中音的谱表。 */
function onStaff(): void {
  setSelectedStaff(staff.value);
}

/** 改选中音的显式临时记号。 */
function onAccidental(): void {
  setSelectedAccidental(accidental.value === 'none' ? null : (accidental.value as Accidental));
}

/** 应用手动符杠组。 */
function onBeamApply(): void {
  setSelectedBeamGroup(beamGroup.value.trim() ? beamGroup.value.trim() : null);
}

/** 清除手动符杠组，回到自动分组。 */
function onBeamClear(): void {
  beamGroup.value = '';
  setSelectedBeamGroup(null);
}

/** 选中变化：把选中音的时值组合 / 声部 / 谱表回显到工具条。 */
watch(selectedId, () => {
  const event = selectedEvent.value;
  if (!event) return;
  const spec = durationSpecOf(event.duration);
  base.value = spec.base;
  selectedDuration.value = spec.base;
  dots.value = spec.dots ?? 0;
  if (spec.tuplet?.den === 3) tuplet.value = '3';
  else if (spec.tuplet?.den === 5) tuplet.value = '5';
  else if (spec.tuplet?.den === 7) tuplet.value = '7';
  else tuplet.value = 'none';
  voice.value = event.voice;
  staff.value = event.staff;
  accidental.value = event.pitches.find(pitch => pitch.accidental)?.accidental ?? 'none';
  beamGroup.value = event.beamGroup ?? '';
});
</script>

<style lang="scss" scoped>
.notationBar {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.9rem;
  padding: 0.3rem 0.75rem;
  background: #f8f9fa;
  border-bottom: 1px solid #e9ecef;
  font-size: 0.78rem;

  &__group {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }

  &__label {
    color: #495057;
    white-space: nowrap;
  }

  &__select,
  &__num {
    height: 1.6rem;
    padding: 0 0.2rem;
    border: 1px solid #ced4da;
    border-radius: 4px;
    background: #fff;
    font-size: 0.78rem;
  }

  &__num {
    width: 3.4rem;
  }

  &__btn {
    min-width: 1.8rem;
    height: 1.6rem;
    padding: 0 0.3rem;
    border: 1px solid #ced4da;
    border-radius: 4px;
    background: #fff;
    cursor: pointer;
    line-height: 1;

    &:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    &--on {
      background: #1971c2;
      border-color: #1971c2;
      color: #fff;
    }
  }
}
</style>
