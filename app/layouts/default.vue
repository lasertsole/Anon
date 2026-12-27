<template>
  <main class="layout">
    <!-- 顶部导航：编辑器 <-> 乐谱视图 / 谱文件库。纳入正常流顶条，避免浮层盖住 /score 工具栏的播放按钮。 -->
    <nav class="nav">
      <span class="nav__brand">Anon</span>
      <span class="nav__divider"></span>
      <div class="nav__tabs">
        <NuxtLink
          class="nav__link"
          to="/"
          >{{ t('scorePage.navEditor') }}</NuxtLink
        >
        <NuxtLink
          class="nav__link"
          to="/score"
          >{{ t('scorePage.navScore') }}</NuxtLink
        >
        <NuxtLink
          class="nav__link"
          to="/scores"
          >{{ t('scorePage.navLibrary') }}</NuxtLink
        >
        <NuxtLink
          class="nav__link"
          data-test="nav-band"
          to="/band"
          >{{ t('scorePage.navBand') }}</NuxtLink
        >
      </div>
      <div
        ref="settingsRef"
        class="nav__settings">
        <button
          type="button"
          class="nav__gear"
          data-test="nav-settings-gear"
          :aria-expanded="menuOpen"
          :title="t('settings.title')"
          @click="toggleMenu">
          ⚙
        </button>
        <div
          v-show="menuOpen"
          class="nav__menu"
          role="menu"
          data-test="nav-settings-menu">
          <div class="nav__menu-section">{{ t('i18n.language') }}</div>
          <button
            v-for="opt in options"
            :key="opt.code"
            type="button"
            class="nav__menu-item"
            :class="{ 'is-on': opt.code === current }"
            :lang="opt.code"
            role="menuitemradio"
            :aria-checked="opt.code === current"
            :data-test="`nav-locale-${opt.code}`"
            @click="onLocale(opt.code)">
            {{ opt.name }}
          </button>
        </div>
      </div>
    </nav>
    <slot></slot>
  </main>
</template>

<script setup lang="ts">
import { useLocaleSwitch, type LocaleCode } from '@/composables/useLocaleSwitch';

const { t } = useI18n();
const { current, switchTo, options } = useLocaleSwitch();

const settingsRef = ref<HTMLElement | null>(null);
const menuOpen = ref(false);

/** Toggle the settings dropdown without touching the language. */
function toggleMenu(): void {
  menuOpen.value = !menuOpen.value;
}

/** Apply a locale and close the menu; the composable owns persistence. */
async function onLocale(code: LocaleCode): Promise<void> {
  await switchTo(code);
  menuOpen.value = false;
}

/** Close on an outside pointer press; clicking the gear itself is handled by toggleMenu. */
function onDocumentPointerDown(event: PointerEvent): void {
  if (!menuOpen.value) return;
  const root = settingsRef.value;
  if (root && event.target instanceof Node && !root.contains(event.target)) menuOpen.value = false;
}

/** Escape closes the menu without changing the locale. */
function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') menuOpen.value = false;
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown);
  document.addEventListener('keydown', onDocumentKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown);
  document.removeEventListener('keydown', onDocumentKeydown);
});
</script>

<style lang="scss" scoped>
@use 'sass:math';
@use '@/common.scss' as common;

.layout {
  @include common.fullViewWindow;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg);
}

.nav {
  position: static; // 取消 fixed 浮层，纳入 .layout flex 列的第一行
  flex: 0 0 auto; // 高度自适应，不挤占 slot 的剩余空间
  width: 100%;
  height: 3.25rem;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0 1.1rem;
  border-radius: 0; // 贴边成通栏顶条
  border-bottom: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-1);

  &__brand {
    flex: 0 0 auto;
    font-family: var(--font-display);
    font-size: 1.05rem;
    font-weight: 600;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    white-space: nowrap;
    color: var(--ink);
    user-select: none;
  }

  // 品牌与导航之间的一道细分隔线
  &__divider {
    flex: 0 0 auto;
    width: 1px;
    height: 1.05rem;
    background: var(--line-strong);
  }

  &__tabs {
    display: flex;
    align-items: center;
    gap: 0.15rem;
    min-width: 0; // 允许被压缩
    overflow-x: auto; // 窄屏横向滚动，绝不把中文挤成竖排
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  &__link {
    flex: 0 0 auto; // 不参与压缩
    padding: 0.3rem 0.75rem;
    font-size: 0.8rem;
    font-weight: 500;
    white-space: nowrap;
    color: var(--ink-2);
    text-decoration: none;
    border-radius: var(--radius-pill);
    transition:
      background 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover {
      color: var(--ink);
      background: var(--surface-3);
    }
  }

  &__link.router-link-exact-active {
    color: var(--accent);
    background: var(--accent-soft);
    font-weight: 600;
  }

  &__settings {
    position: relative;
    margin-left: auto;
    display: flex;
    align-items: center;
  }

  &__gear {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.9rem;
    height: 1.9rem;
    padding: 0;
    font-size: 0.95rem;
    line-height: 1;
    color: var(--ink-2);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    cursor: pointer;
    transition:
      background 0.15s var(--ease),
      color 0.15s var(--ease);

    &:hover,
    &[aria-expanded='true'] {
      background: var(--surface-3);
      color: var(--ink);
    }
  }

  &__menu {
    position: absolute;
    top: calc(100% + 0.4rem);
    right: 0;
    z-index: 30;
    min-width: 9rem;
    padding: 0.35rem;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow-2);
  }

  &__menu-section {
    padding: 0.25rem 0.5rem 0.35rem;
    font-size: 0.65rem;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-3);
  }

  &__menu-item {
    display: block;
    width: 100%;
    padding: 0.35rem 0.5rem;
    font-size: 0.8rem;
    text-align: left;
    color: var(--ink-2);
    background: transparent;
    border: 0;
    border-radius: var(--radius-sm);
    cursor: pointer;

    &:hover {
      background: var(--surface-3);
      color: var(--ink);
    }

    &.is-on {
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 600;
    }
  }
}
</style>
