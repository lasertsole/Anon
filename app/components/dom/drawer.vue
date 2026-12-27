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
    background: var(--surface);
    border-right: 1px solid var(--line);
    box-shadow: var(--shadow-2);
    transform: translateX(-100%);
    transition: transform 0.24s var(--ease);
    pointer-events: auto;
    overflow: hidden;
  }

  &--open &__panel {
    transform: translateX(0);
  }

  &__tabs {
    display: flex;
    flex: 0 0 auto;
    gap: 0.2rem;
    padding: 0.5rem 0.5rem 0;
    border-bottom: 1px solid var(--line);
    background: var(--surface-2);
  }

  &__tab {
    flex: 1 1 0;
    padding: 0.45rem 0.3rem 0.5rem;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--ink-3);
    font-size: 0.78rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      color 0.15s var(--ease),
      border-color 0.15s var(--ease);

    &:hover {
      color: var(--ink);
    }

    &--active {
      border-bottom-color: var(--accent);
      color: var(--accent);
      font-weight: 600;
    }
  }

  &__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 0.75rem;
    background: var(--surface);
  }

  &__handle {
    position: absolute;
    top: 50%;
    left: 0;
    width: 1.35rem;
    height: 3.25rem;
    display: flex;
    align-items: center;
    justify-content: center;
    transform: translateY(-50%);
    border: 1px solid var(--line);
    border-left: none;
    border-radius: 0 0.7rem 0.7rem 0;
    background: var(--surface);
    color: var(--ink-3);
    box-shadow: var(--shadow-1);
    font-size: 0.85rem;
    cursor: pointer;
    pointer-events: auto;
    transition:
      color 0.15s var(--ease),
      background 0.15s var(--ease);

    &:hover {
      color: var(--accent);
      background: var(--accent-soft);
    }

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
