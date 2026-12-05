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
    </nav>
    <slot></slot>
  </main>
</template>

<script setup lang="ts">
const { t } = useI18n();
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
}
</style>
