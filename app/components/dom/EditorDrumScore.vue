<template>
  <div
    class="editorDrumScore"
    data-test="editor-drum-score">
    <!-- 谱面信息条：确认「正在编辑的是哪一份鼓谱」，并写清规模 -->
    <div class="editorDrumScore__meta">
      <strong class="editorDrumScore__title">{{ score.title }}</strong>
      <span
        v-if="score.subtitle"
        class="editorDrumScore__subtitle">
        {{ score.subtitle }}
      </span>
      <span class="editorDrumScore__stats">
        {{ t('scorePage.bars', { count: score.measures.length }) }} · {{ t('drum.hits', { count: hitCount }) }} · ♩={{
          score.bpm
        }}
      </span>
    </div>

    <!--
      打击谱网格：行 = 鼓件（上到下按 DRUM_KINDS 的记谱约定），列 = 16 分音符。
      每小节一个区块，横向滚动；点格子 = 放 / 撤一次鼓击（真值在页面层，经 drumModel 生成新对象）。
    -->
    <div class="editorDrumScore__grid">
      <div class="editorDrumScore__labels">
        <span class="editorDrumScore__labelHead" />
        <span
          v-for="drum in DRUM_KINDS"
          :key="`label-${drum}`"
          class="editorDrumScore__label">
          {{ t(`drum.${drum}`) }}
        </span>
      </div>

      <div class="editorDrumScore__measures">
        <section
          v-for="measure in score.measures"
          :key="measure.index"
          class="editorDrumScore__measure"
          :data-test="`drum-measure-${measure.index}`">
          <header class="editorDrumScore__measureHead">
            {{ measure.index + 1 }}
          </header>
          <div
            v-for="drum in DRUM_KINDS"
            :key="`${measure.index}-${drum}`"
            class="editorDrumScore__row"
            :class="{ 'is-beat': drum === 'kick' }">
            <button
              v-for="step in stepsOf(measure)"
              :key="`${measure.index}-${drum}-${step}`"
              class="editorDrumScore__cell"
              :class="{
                'is-hit': Boolean(hitAt(measure, drum, step)),
                'is-current': hitAt(measure, drum, step)?.id === currentNoteId,
                'is-downbeat': step % 4 === 0
              }"
              :data-test="`drum-cell-${measure.index}-${drum}-${step}`"
              :data-measure="measure.index"
              :data-drum="drum"
              :data-step="step"
              :aria-pressed="Boolean(hitAt(measure, drum, step))"
              :title="t(`drum.${drum}`)"
              @click="onCell(measure, drum, step)" />
          </div>
        </section>
      </div>
    </div>

    <p class="editorDrumScore__hint">{{ t('drum.hint') }}</p>
  </div>
</template>

<script lang="ts" setup>
/**
 * 编辑器页的「打击谱视图」画布。
 *
 * 这个组件是**纯展示 + 事件转发**：真值永远在页面层的 `drumScore`（`index.vue`），
 * 录入通过 `drumModel.toggleDrumHit` 生成新对象再回灌，与钢琴 / 吉他视图的约定一致。
 *
 * 记谱约定（行顺序见 `DRUM_KINDS`）：crash / ride 在最上，hihat 次之，桶鼓居中，
 * snare 在桶鼓下，kick 在最底。每小节 16 格（16 分音符网格），点格子放 / 撤一次鼓击。
 */
import { computed, type PropType } from 'vue';
import { useI18n } from 'vue-i18n';
import { useTonePreview } from '@/composables/audio/useTonePreview';
import {
  DRUM_KINDS,
  drumMeasureStartTicks,
  drumStepCount,
  drumStepTicks,
  drumHitCount,
  type DrumKind,
  type DrumMeasure,
  type DrumNote,
  type DrumScore
} from '@/composables/drum/drumModel';

const props = defineProps({
  /** 当前编辑的鼓谱。 */
  score: { type: Object as PropType<DrumScore>, required: true }
});

const emit = defineEmits<{
  toggle: [payload: { measureIndex: number; drum: DrumKind; offset: number }];
}>();

const { t } = useI18n();
const { currentNoteId, playDrumHit } = useTonePreview();

const hitCount = computed(() => drumHitCount(props.score));
const stepTicks = computed(() => drumStepTicks(props.score));

/** 每小节起点（算格子对应的绝对 onset）。 */
const measureStarts = computed(() => drumMeasureStartTicks(props.score));

/** 某小节的格子数（按本小节长度算，弱起 / 变拍也不会错位）。 */
function stepsOf(measure: DrumMeasure): number {
  return drumStepCount(props.score, measure);
}

/** 某小节某鼓件某格的鼓击（没有 = undefined）。 */
function hitAt(measure: DrumMeasure, drum: DrumKind, step: number): DrumNote | undefined {
  const onset = (measureStarts.value[measure.index] ?? 0) + step * stepTicks.value;
  return measure.notes.find(note => note.drum === drum && note.onset === onset);
}

/** 点格子：放鼓击前先响一下（撤掉时不发声），再把变更抛给页面层。 */
function onCell(measure: DrumMeasure, drum: DrumKind, step: number): void {
  const existing = hitAt(measure, drum, step);
  if (!existing) playDrumHit(drum);
  emit('toggle', { measureIndex: measure.index, drum, offset: step * stepTicks.value });
}
</script>

<style lang="scss" scoped>
.editorDrumScore {
  // 与 EditorGrandStaff / EditorTabScore 同一条高度链：占满 .root 剩下的空间
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #f4f4f4;

  &__meta {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.5rem;
    padding: 0.35rem 1rem;
    background: #fff;
    border-bottom: 1px solid #e9ecef;
    font-size: 0.78rem;
    color: #495057;
  }

  &__title {
    font-size: 0.85rem;
    color: #212529;
  }

  &__subtitle {
    color: #868e96;
  }

  &__stats {
    margin-left: auto;
    font-family: ui-monospace, monospace;
    color: #868e96;
  }

  // 白纸浮在灰底上，与其它编辑器视图一致
  &__grid {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    gap: 0.5rem;
    overflow: auto;
    margin: 0.6rem 1rem;
    padding: 0.6rem 0.8rem;
    background: #fff;
    border-radius: 0.4rem;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  }

  &__labels {
    position: sticky;
    left: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    background: #fff;
    padding-right: 0.4rem;
    border-right: 1px solid #e9ecef;
  }

  &__labelHead {
    height: 20px;
  }

  &__label {
    height: 24px;
    display: flex;
    align-items: center;
    font-size: 0.7rem;
    color: #495057;
    white-space: nowrap;
  }

  &__measures {
    display: flex;
    gap: 0.6rem;
    flex: 0 0 auto;
  }

  &__measure {
    flex: 0 0 auto;
    padding: 0 0.35rem;
    border-left: 1px solid #dee2e6;

    &:first-child {
      border-left: 2px solid #adb5bd;
    }
  }

  &__measureHead {
    height: 20px;
    font-size: 0.65rem;
    color: #868e96;
    text-align: center;
  }

  &__row {
    display: flex;
    height: 24px;
    align-items: center;
    gap: 2px;

    // kick 行下画一条粗线，视觉上把脚踏鼓组与手上的鼓分开
    &.is-beat {
      border-bottom: 1px solid #dee2e6;
    }
  }

  &__cell {
    width: 14px;
    height: 14px;
    padding: 0;
    border: 1px solid #e9ecef;
    border-radius: 2px;
    background: #f8f9fa;
    cursor: pointer;

    &.is-downbeat {
      border-color: #ced4da;
      background: #f1f3f5;
    }

    &.is-hit {
      background: #1971c2;
      border-color: #1864ab;
    }

    &.is-current {
      background: #f59f00;
      border-color: #e67700;
    }
  }

  &__hint {
    flex: 0 0 auto;
    margin: 0;
    padding: 0.25rem 1rem 0.5rem;
    font-size: 0.72rem;
    color: #868e96;
  }
}
</style>
