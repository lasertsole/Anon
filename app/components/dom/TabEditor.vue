<template>
  <div class="tab-editor">
    <div class="tab-editor__row">
      <label class="tab-editor__field">
        <span>{{ t('tab.measure') }}</span>
        <select
          v-model.number="measureNumber"
          data-test="tab-measure">
          <option
            v-for="(_, index) in measureCount"
            :key="`m-${index}`"
            :value="index + 1">
            {{ index + 1 }}
          </option>
        </select>
      </label>

      <label class="tab-editor__field">
        <span>{{ t('tab.string') }}</span>
        <select
          v-model.number="stringNumber"
          data-test="tab-string">
          <option
            v-for="value in 6"
            :key="`s-${value}`"
            :value="value">
            {{ value }}
          </option>
        </select>
      </label>

      <label class="tab-editor__field">
        <span>{{ t('tab.fret') }}</span>
        <input
          v-model.number="fret"
          data-test="tab-fret"
          type="number"
          min="0"
          max="24"
          step="1" />
      </label>

      <label class="tab-editor__field">
        <span>{{ t('tab.beat') }}</span>
        <select
          v-model.number="offset"
          data-test="tab-offset">
          <option
            v-for="slot in beatSlots"
            :key="`b-${slot.offset}`"
            :value="slot.offset">
            {{ slot.label }}
          </option>
        </select>
      </label>

      <button
        class="tab-editor__btn"
        data-test="tab-add"
        @click="submit">
        {{ t('tab.add') }}
      </button>
      <span class="tab-editor__hint">{{ t('tab.hint') }}</span>
    </div>

    <ul class="tab-editor__notes">
      <li
        v-for="note in notes"
        :key="note.id"
        class="tab-editor__note">
        <span>{{ describe(note) }}</span>
        <button
          class="tab-editor__remove"
          :aria-label="t('tab.remove')"
          data-test="tab-remove"
          @click="remove(note.id)">
          ×
        </button>
      </li>
      <li
        v-if="notes.length === 0"
        class="tab-editor__empty">
        {{ t('tab.empty') }}
      </li>
    </ul>
  </div>
</template>

<script lang="ts" setup>
/**
 * 最小可用的 TAB 录入口。
 *
 * 只做三件事：选小节 / 选弦 / 填品位，然后 emit 给页面层（由 `addTabFret` 落到模型）。
 * 不做拖拽、不做撤销栈、不做导入导出——那些留给后续阶段；这里保证「从零录一首曲子」
 * 的路径是真的能走通的（示例谱也是用同一套 `addTabFret` 语义构造的和弦）。
 */
import { computed, ref, watch, type PropType } from 'vue';
import { useI18n } from 'vue-i18n';
import { mainTabStaff, tabNotesOf, type TabScore, type TabString } from '@/composables/tab/tabModel';

const props = defineProps({
  /** 当前编辑的六线谱。 */
  score: { type: Object as PropType<TabScore>, required: true },
  /** 当前页的第一个小节（0-based），用于把编辑焦点带到正在看的那一页。 */
  measureIndex: { type: Number, default: 0 }
});

const emit = defineEmits<{
  /** 录入一个品位数字。 */
  add: [
    payload: {
      measureIndex: number;
      string: TabString;
      fret: number;
      offset: number;
      duration: { num: number; den: number };
    }
  ];
  /** 删除一个事件。 */
  remove: [payload: { measureIndex: number; noteId: string }];
}>();

const { t } = useI18n();

const measureCount = computed(() => mainTabStaff(props.score).measures.length || 1);
/** 下拉里显示 1-based 小节号，模型里用 0-based。 */
const measureNumber = ref((props.measureIndex % measureCount.value) + 1);
watch(
  () => props.measureIndex,
  next => {
    measureNumber.value = Math.min(measureCount.value, Math.max(1, (next % measureCount.value) + 1));
  }
);

const stringNumber = ref<TabString>(2);
const fret = ref(1);
const offset = ref(0);

/** 当前小节（0-based）。 */
const currentMeasure = computed(() => mainTabStaff(props.score).measures[measureNumber.value - 1] ?? null);

/** 小节内的拍位：按十六分音符切格，标签用「拍号.分数」。 */
const beatSlots = computed(() => {
  const measure = currentMeasure.value;
  if (!measure) return [{ offset: 0, label: '1' }];
  const step = Math.max(1, Math.round(props.score.ticksPerQuarter / 4));
  const slots: Array<{ offset: number; label: string }> = [];
  for (let tick = 0; tick < measure.lengthTicks; tick += step) {
    const beat = 1 + tick / props.score.ticksPerQuarter;
    slots.push({ offset: tick, label: String(Math.round(beat * 100) / 100) });
  }
  return slots;
});
watch(beatSlots, slots => {
  if (!slots.some(slot => slot.offset === offset.value)) offset.value = 0;
});

/** 当前小节里的音符（按 offset 升序）。 */
const notes = computed(() => (currentMeasure.value ? tabNotesOf(currentMeasure.value) : []));

function describe(note: { offset: number; frets: Array<{ string: number; fret: number }> }): string {
  const beat = 1 + note.offset / props.score.ticksPerQuarter;
  const frets = note.frets.map(item => `${item.string}-${item.fret}`).join(' ');
  return `${Math.round(beat * 100) / 100} · ${frets}`;
}

function submit(): void {
  const value = Math.min(24, Math.max(0, Math.round(Number(fret.value) || 0)));
  emit('add', {
    measureIndex: measureNumber.value - 1,
    string: stringNumber.value,
    fret: value,
    offset: offset.value,
    duration: { num: 1, den: 1 }
  });
}

function remove(noteId: string): void {
  emit('remove', { measureIndex: measureNumber.value - 1, noteId });
}
</script>

<style lang="scss" scoped>
.tab-editor {
  padding: 0.4rem 1rem 0.6rem;
  border-top: 1px solid #ddd;
  background: #fff;

  &__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
  }

  &__field {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.8rem;
    color: #333;

    select,
    input {
      padding: 0.15rem 0.3rem;
      border: 1px solid #bbb;
      border-radius: 0.3rem;
      font-size: 0.8rem;
    }

    input {
      width: 3.5rem;
    }
  }

  &__btn {
    padding: 0.25rem 0.7rem;
    border: 1px solid #bbb;
    border-radius: 0.4rem;
    background: #fff;
    cursor: pointer;
  }

  &__hint {
    font-size: 0.72rem;
    color: #868e96;
  }

  &__notes {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin: 0.45rem 0 0;
    padding: 0;
    list-style: none;
  }

  &__note {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.1rem 0.45rem;
    border: 1px solid #dee2e6;
    border-radius: 0.3rem;
    background: #f8f9fa;
    font-size: 0.75rem;
    font-family: ui-monospace, monospace;
  }

  &__remove {
    border: none;
    background: transparent;
    color: #c92a2a;
    cursor: pointer;
    font-size: 0.85rem;
    line-height: 1;
  }

  &__empty {
    font-size: 0.75rem;
    color: #adb5bd;
  }
}
</style>
