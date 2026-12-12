<template>
  <main class="layout">
    <!-- 顶部导航：编辑器 <-> 乐谱视图 / 谱文件库。纳入正常流顶条，避免浮层盖住 /score 工具栏的播放按钮。 -->
    <nav class="nav">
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
}

.nav {
  position: static; // 取消 fixed 浮层，纳入 .layout flex 列的第一行
  flex: 0 0 auto; // 高度自适应，不挤占 slot 的剩余空间
  width: 100%;
  display: flex;
  gap: 0.35rem;
  padding: 0.2rem 0.6rem;
  border-radius: 0; // 贴边成通栏顶条
  border-bottom: 1px solid #ddd;
  background: rgba(255, 255, 255, 0.94);

  &__link {
    padding: 0.15rem 0.55rem;
    font-size: 0.78rem;
    color: #333;
    text-decoration: none;
    border-radius: 0.35rem;

    &:hover {
      background: #f0f0f0;
    }
  }

  &__link.router-link-exact-active {
    background: #1971c2;
    color: #fff;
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
    width: 1.8rem;
    height: 1.8rem;
    padding: 0;
    font-size: 1rem;
    line-height: 1;
    color: #333;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 0.35rem;
    cursor: pointer;

    &:hover,
    &[aria-expanded='true'] {
      background: #e7f1fb;
      border-color: #b9d4ef;
      color: #1971c2;
    }
  }

  &__menu {
    position: absolute;
    top: calc(100% + 0.25rem);
    right: 0;
    z-index: 30;
    min-width: 8rem;
    padding: 0.3rem;
    background: #fff;
    border: 1px solid #ddd;
    border-radius: 0.4rem;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
  }

  &__menu-section {
    padding: 0.15rem 0.4rem 0.3rem;
    font-size: 0.68rem;
    color: #777;
  }

  &__menu-item {
    display: block;
    width: 100%;
    padding: 0.3rem 0.45rem;
    font-size: 0.78rem;
    text-align: left;
    color: #333;
    background: transparent;
    border: 0;
    border-radius: 0.3rem;
    cursor: pointer;

    &:hover {
      background: #f0f0f0;
    }

    &.is-on {
      background: #1971c2;
      color: #fff;
    }
  }
}
</style>
