<template>
    <!--
        语言切换面板：固定在**右侧垂直居中**，始终可见。
        位置是与现有浮层算过的不重叠区：
          · 右上角已被 ScoreFileBar（right/top: 1rem, z-20）和 /score 工具栏右侧的翻页按钮占用，
            面板压在它们上面会挡住「保存 / 打开谱文件」与翻页按钮；
          · 右下角是 PlayerBar，左下角是 KeyboardPiano，左上角是导航。
        面板因此靠右居中，宽度只占一条窄栏，四种语言各用自身语言命名，点一下立即切换并持久化。
        语义上用 radiogroup/radio，屏幕阅读器能读出「几选一」与当前选中项。
    -->
    <div class="i18n-panel">
        <div class="i18n-panel__title" :title="t('i18n.hint')">{{ t('i18n.language') }}</div>
        <div class="i18n-panel__options" role="radiogroup" :aria-label="t('i18n.language')">
            <button
                v-for="option in options"
                :key="option.code"
                type="button"
                role="radio"
                :aria-checked="option.code === current"
                :data-test="`i18n-option-${option.code}`"
                :lang="option.code"
                :title="option.name"
                class="i18n-panel__option"
                :class="{ 'i18n-panel__option--on': option.code === current }"
                @click="onSelect(option.code)"
            >{{ option.name }}</button>
        </div>
    </div>
</template>

<script lang="ts" setup>
import { LOCALE_OPTIONS, useLocaleSwitch, type LocaleCode } from '@/composables/useLocaleSwitch';

const { t } = useI18n();
// 统一的切换实现（setLocale + 写偏好 cookie）。
const { current, switchTo } = useLocaleSwitch();

/** 四种语言（简体中文 / English / 日本語 / 한국어）。 */
const options = LOCALE_OPTIONS;

/**
 * 点击即切换。
 * @param code 目标语言
 */
function onSelect(code: LocaleCode): void {
    void switchTo(code);
}
</script>

<style lang="scss" scoped>
    .i18n-panel {
        position: fixed;
        right: 1rem;
        top: 50%;
        transform: translateY(-50%);
        z-index: 30;
        padding: 0.4rem 0.5rem 0.45rem;
        background: rgba(255, 255, 255, 0.94);
        border: 1px solid #ccc;
        border-radius: 0.75rem;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
        font-size: 0.72rem;
        color: #212529;
        user-select: none;

        &__title {
            margin-bottom: 0.3rem;
            font-weight: 700;
            color: #495057;
            cursor: help;
        }

        &__options {
            display: grid;
            /* 单列窄条：靠右竖排，尽量少压到谱面与右侧翻页按钮 */
            grid-template-columns: 1fr;
            gap: 0.25rem;
        }

        &__option {
            padding: 0.22rem 0.5rem;
            border: 1px solid #ced4da;
            border-radius: 0.45rem;
            background: #fff;
            color: #343a40;
            font-size: 0.72rem;
            line-height: 1.4;
            white-space: nowrap;
            cursor: pointer;

            &:hover { border-color: #e8590c; }
            &:focus-visible { outline: 2px solid #1971c2; outline-offset: 1px; }

            &--on {
                background: #e8590c;
                border-color: #e8590c;
                color: #fff;
            }
        }
    }
</style>
