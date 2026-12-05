<template>
  <!-- 非模态左侧抽屉：展开时不挡画布交互；三个编辑工具通过具名 slot 迁入。 -->
  <aside
    class="drawer"
    :class="{ 'drawer--open': open }"
    data-test="edit-drawer">
    <div class="drawer__panel">
      <div
        class="drawer__tabs"
        role="tablist">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          class="drawer__tab"
          :class="{ 'drawer__tab--active': active === tab.id }"
          role="tab"
          :aria-selected="active === tab.id"
          :data-test="`drawer-tab-${tab.id}`"
          @click="active = tab.id">
          {{ t(tab.labelKey) }}
        </button>
      </div>
      <div
        class="drawer__body"
        role="tabpanel">
        <slot
          v-if="active === 'repeat'"
          name="repeat" />
        <slot
          v-else-if="active === 'file'"
          name="file" />
        <slot
          v-else
          name="keyboard" />
      </div>
    </div>
    <button
      class="drawer__handle"
      :title="open ? t('drawer.close') : t('drawer.open')"
      :aria-label="open ? t('drawer.close') : t('drawer.open')"
      :aria-expanded="open"
      data-test="drawer-handle"
      @click.stop="toggle" />
  </aside>
</template>

<script lang="ts" setup>
/** 左侧编辑工具抽屉：默认收起，展开后三个 Tab 切换反复记号 / 谱文件 / 键盘。 */
const { t } = useI18n();

const open = ref(false);
const active = ref<'repeat' | 'file' | 'keyboard'>('repeat');

const tabs = [
  { id: 'repeat', labelKey: 'drawer.tabRepeat' },
  { id: 'file', labelKey: 'drawer.tabFile' },
  { id: 'keyboard', labelKey: 'drawer.tabKeyboard' }
] as const;

function toggle(): void {
  open.value = !open.value;
}
</script>

<style lang="scss" scoped>
.drawer {
  position: absolute;
  inset: 0 auto 0 0;
  z-index: 20;
  pointer-events: none;

  &__panel {
    position: absolute;
    top: 0;
    left: 0;
    bottom: 0;
    width: min(22rem, 80vw);
    display: flex;
    flex-direction: column;
    background: rgba(255, 255, 255, 0.97);
    border-right: 1px solid #ccc;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
    transform: translateX(-100%);
    transition: transform 0.2s ease;
    pointer-events: auto;
    overflow: hidden;
  }

  &--open &__panel {
    transform: translateX(0);
  }

  &__tabs {
    display: flex;
    flex: 0 0 auto;
    border-bottom: 1px solid #dee2e6;
  }

  &__tab {
    flex: 1 1 0;
    padding: 0.5rem 0.3rem;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: #495057;
    font-size: 0.8rem;
    cursor: pointer;

    &:hover {
      background: #f1f3f5;
    }

    &--active {
      border-bottom-color: #1971c2;
      color: #1971c2;
      font-weight: 600;
    }
  }

  &__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 0.6rem;
  }

  &__handle {
    position: absolute;
    top: 50%;
    left: 0;
    width: 1.6rem;
    height: 3rem;
    transform: translateY(-50%);
    border: 1px solid #ccc;
    border-left: none;
    border-radius: 0 0.6rem 0.6rem 0;
    background: rgba(255, 255, 255, 0.95);
    color: #343a40;
    font-size: 0.9rem;
    cursor: pointer;
    pointer-events: auto;

    &::after {
      content: '›';
    }
  }

  &--open &__handle {
    left: min(22rem, 80vw);

    &::after {
      content: '‹';
    }
  }
}
</style>
