<template>
  <div
    v-if="visible"
    class="close-modal"
    role="dialog"
    aria-modal="true"
    :aria-label="t('tray.minimizePrompt')">
    <div class="close-modal__card">
      <p class="close-modal__prompt">{{ t('tray.minimizePrompt') }}</p>
      <label class="close-modal__remember">
        <input
          v-model="remember"
          type="checkbox"
          data-test="close-remember" />
        {{ t('tray.remember') }}
      </label>
      <div class="close-modal__actions">
        <button
          class="close-modal__btn"
          data-test="close-minimize"
          @click="choose('minimize')">
          {{ t('tray.minimize') }}
        </button>
        <button
          class="close-modal__btn"
          data-test="close-exit"
          @click="choose('exit')">
          {{ t('tray.exit') }}
        </button>
        <button
          class="close-modal__btn close-modal__btn--ghost"
          data-test="close-cancel"
          @click="choose('cancel')">
          {{ t('tray.cancel') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
/** 桌面端关闭询问 modal：Rust 拦截 CloseRequested 后 emit close-requested，这里显示并回传选择。 */
import { answerClose, isTauri, onCloseRequested } from '@/composables/useTauriBridge';

const { t } = useI18n();
const visible = ref(false);
const remember = ref(false);
let unlisten: (() => void) | undefined;

onMounted(async () => {
  if (!isTauri()) return;
  unlisten = await onCloseRequested(() => {
    remember.value = false;
    visible.value = true;
  });
});

onUnmounted(() => {
  unlisten?.();
});

function choose(action: 'minimize' | 'exit' | 'cancel'): void {
  visible.value = false;
  void answerClose(action, remember.value);
}
</script>

<style lang="scss" scoped>
.close-modal {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);

  &__card {
    min-width: 20rem;
    max-width: 90vw;
    padding: 1.25rem 1.5rem;
    border-radius: 0.6rem;
    background: #fff;
    box-shadow: 0 0.5rem 2rem rgba(0, 0, 0, 0.2);
    color: #212529;
  }

  &__prompt {
    margin: 0 0 0.9rem;
    font-size: 0.95rem;
  }

  &__remember {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 1.1rem;
    font-size: 0.85rem;
    cursor: pointer;
  }

  &__actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }

  &__btn {
    padding: 0.35rem 0.9rem;
    border: 1px solid #1971c2;
    border-radius: 0.35rem;
    background: #1971c2;
    color: #fff;
    font-size: 0.85rem;
    cursor: pointer;

    &:hover {
      background: #1864ab;
    }

    &--ghost {
      background: transparent;
      color: #495057;
      border-color: #adb5bd;

      &:hover {
        background: #f1f3f5;
      }
    }
  }
}
</style>
