<template>
    <main class="layout">
        <!-- 顶部导航：编辑器 <-> 真实乐谱视图（不影响原布局流，纯浮层） -->
        <nav class="nav">
            <NuxtLink class="nav__link" to="/">{{ t('scorePage.navEditor') }}</NuxtLink>
            <NuxtLink class="nav__link" to="/score">{{ t('scorePage.navScore') }}</NuxtLink>
            <NuxtLink class="nav__link" to="/scores">{{ t('scorePage.navLibrary') }}</NuxtLink>
        </nav>
        <slot></slot>
    </main>
</template>

<script setup lang="ts">
const { t } = useI18n();
</script>

<style lang="scss" scoped>
    @use "sass:math";
    @use "@/common.scss" as common;

    .layout{
        @include common.fullViewWindow;
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }

    .nav {
        position: fixed;
        top: 0.6rem;
        left: 0.6rem;
        z-index: 60;
        display: flex;
        gap: 0.35rem;
        padding: 0.2rem;
        border-radius: 0.5rem;
        background: rgba(255, 255, 255, 0.88);
        border: 1px solid #ddd;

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
