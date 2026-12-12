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
      <!-- 视图切换：默认是五线谱打击谱，步进网格降为可选辅助 -->
      <div
        class="editorDrumScore__views"
        role="group"
        :aria-label="t('drum.viewMode')">
        <button
          class="editorDrumScore__viewBtn"
          :class="{ 'is-active': viewMode === 'staff' }"
          data-test="drum-view-staff"
          :aria-pressed="viewMode === 'staff'"
          @click="viewMode = 'staff'">
          {{ t('drum.viewStaff') }}
        </button>
        <button
          class="editorDrumScore__viewBtn"
          :class="{ 'is-active': viewMode === 'grid' }"
          data-test="drum-view-grid"
          :aria-pressed="viewMode === 'grid'"
          @click="viewMode = 'grid'">
          {{ t('drum.viewGrid') }}
        </button>
      </div>
    </div>

    <!-- 默认视图：真正的五线谱打击谱，复用 BandScorePage 的 percussion 渲染
         （打击谱号 + 鼓件在约定 step + 镲 × 符头 + 符干 / 加线） -->
    <div
      v-if="viewMode === 'staff'"
      class="editorDrumScore__paper"
      data-test="drum-staff-view">
      <SvgBandScorePage
        :band-score="bandScore"
        mode="concert"
        :from-system="0"
        :systems-per-page="3" />
    </div>

    <!-- 谱面录入条：侧栏选当前鼓件，点某小节的 16 分格放 / 撤鼓击。
         位置由上面的 BandScorePage 按 drumNotation 呈现；这里只做命中录入。 -->
    <div
      v-if="viewMode === 'staff'"
      class="editorDrumScore__entry"
      data-test="drum-staff-entry">
      <div
        class="editorDrumScore__drumPicker"
        role="group"
        :aria-label="t('drum.selectDrum')">
        <button
          v-for="drum in DRUM_KINDS"
          :key="`pick-${drum}`"
          class="editorDrumScore__drumBtn"
          :class="{ 'is-active': activeDrum === drum }"
          :data-test="`drum-pick-${drum}`"
          :aria-pressed="activeDrum === drum"
          @click="activeDrum = drum">
          {{ t(`drum.${drum}`) }}
        </button>
      </div>
      <div class="editorDrumScore__steps">
        <div
          v-for="measure in score.measures"
          :key="`entry-${measure.index}`"
          class="editorDrumScore__stepMeasure"
          :data-test="`drum-entry-measure-${measure.index}`">
          <span class="editorDrumScore__stepNum">{{ measure.index + 1 }}</span>
          <button
            v-for="step in stepsOf(measure)"
            :key="`entry-${measure.index}-${step}`"
            class="editorDrumScore__stepCell"
            :class="{
              'is-hit': Boolean(hitAt(measure, activeDrum, step)),
              'is-current': hitAt(measure, activeDrum, step)?.id === currentNoteId,
              'is-downbeat': step % 4 === 0
            }"
            :data-test="`drum-entry-${measure.index}-${activeDrum}-${step}`"
            :aria-pressed="Boolean(hitAt(measure, activeDrum, step))"
            :title="t(`drum.${activeDrum}`)"
            @click="onCell(measure, activeDrum, step)" />
        </div>
      </div>
    </div>

    <!-- 可选视图：步进网格（快速画 beat），逻辑与原网格一致 -->
    <div
      v-else
      class="editorDrumScore__grid"
      data-test="drum-grid-view">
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
 * 默认是**五线谱打击谱**：`DrumScore` 经 `buildBandScore({ drum })` 包成单件乐器的
 * `BandScore`，交给 `BandScorePage` 渲染（打击谱号 / 鼓件按 `drumNotation` 落位 /
 * 镲 × 符头 / 符干 / 加线）——与乐队总谱同一套 percussion 排版，不再自己画网格。
 * 谱面下方的录入条按当前选中鼓件点击放 / 撤鼓击；网格降为「步进」可选视图。
 *
 * 真值永远在页面层的 `drumScore`，录入经 `toggle` 事件抛给页面层处理，
 * 与钢琴 / 吉他视图的约定一致；本组件是纯展示 + 事件转发。
 */
import { computed, ref, type PropType } from 'vue';
import { useI18n } from 'vue-i18n';
import { useTonePreview } from '@/composables/audio/useTonePreview';
import { buildBandScore } from '@/composables/band/bandScore';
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

/** 'staff' = 五线谱打击谱（默认），'grid' = 步进网格（可选辅助）。 */
const viewMode = ref<'staff' | 'grid'>('staff');
/** 谱面录入条当前选中的鼓件。 */
const activeDrum = ref<DrumKind>('kick');

const hitCount = computed(() => drumHitCount(props.score));
const stepTicks = computed(() => drumStepTicks(props.score));

/** 鼓谱 -> 单乐器 BandScore，交给 BandScorePage 复用 percussion 排版。 */
const bandScore = computed(() =>
  buildBandScore({
    drum: props.score,
    title: props.score.title,
    bpm: props.score.bpm,
    source: 'editor-drum'
  })
);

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

  &__views {
    display: flex;
    gap: 0.2rem;
  }

  &__viewBtn {
    padding: 0.15rem 0.5rem;
    border: 1px solid #ced4da;
    border-radius: 0.35rem;
    background: #fff;
    font-size: 0.7rem;
    color: #495057;
    cursor: pointer;

    &.is-active {
      background: #1971c2;
      border-color: #1971c2;
      color: #fff;
    }
  }

  // 白纸浮在灰底上，与其它编辑器视图一致
  &__paper {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    margin: 0.6rem 1rem 0.2rem;
    padding: 0.6rem 0.8rem;
    background: #fff;
    border-radius: 0.4rem;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
  }

  &__entry {
    flex: 0 0 auto;
    margin: 0.2rem 1rem 0.4rem;
    padding: 0.45rem 0.6rem;
    background: #fff;
    border: 1px solid #e9ecef;
    border-radius: 0.4rem;
    overflow-x: auto;
  }

  &__drumPicker {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin-bottom: 0.4rem;
  }

  &__drumBtn {
    padding: 0.15rem 0.45rem;
    border: 1px solid #ced4da;
    border-radius: 0.35rem;
    background: #fff;
    font-size: 0.68rem;
    color: #495057;
    cursor: pointer;

    &.is-active {
      background: #1971c2;
      border-color: #1971c2;
      color: #fff;
    }
  }

  &__steps {
    display: flex;
    gap: 0.6rem;
  }

  &__stepMeasure {
    display: flex;
    align-items: center;
    gap: 2px;
    flex: 0 0 auto;
  }

  &__stepNum {
    font-size: 0.62rem;
    color: #868e96;
    width: 1.1rem;
  }

  &__stepCell {
    width: 12px;
    height: 12px;
    padding: 0;
    border: 1px solid #dee2e6;
    border-radius: 2px;
    background: #fff;
    cursor: pointer;

    &.is-downbeat {
      border-color: #adb5bd;
    }

    &.is-hit {
      background: #1971c2;
      border-color: #1971c2;
    }

    &.is-current {
      outline: 2px solid #f03e3e;
    }
  }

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

    &.is-beat {
      border-bottom: 1px solid #dee2e6;
    }
  }

  &__cell {
    width: 14px;
    height: 14px;
    padding: 0;
    border: 1px solid #dee2e6;
    border-radius: 2px;
    background: #fff;
    cursor: pointer;

    &.is-downbeat {
      border-color: #adb5bd;
    }

    &.is-hit {
      background: #1971c2;
      border-color: #1971c2;
    }

    &.is-current {
      outline: 2px solid #f03e3e;
    }
  }

  &__hint {
    margin: 0.2rem 1rem 0.6rem;
    font-size: 0.7rem;
    color: #868e96;
  }
}
</style>
