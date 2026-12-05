<template>
  <NuxtLayout>
    <!-- 逐页用 definePageMeta 控制 keepalive；score 页不保活（210 小节/2375 音常驻会长期占用内存），其余页保活 -->
    <NuxtPage />
    <!-- 语言切换入口：固定在右侧、四语各用自身语言显示，点击即切换 -->
    <DomI18nPanel />
    <!-- 桌面端关闭询问 modal（浏览器下组件自检测为 no-op） -->
    <DomCloseConfirmModal />
  </NuxtLayout>
</template>

<script lang="ts" setup>
/**
 * 启动时恢复界面语言（与 nuxt.config.ts 的 detectBrowserLanguage: false 配对）。
 *
 * 优先级：偏好 cookie > 浏览器语言（只认 zh/en/ja/ko）> 默认 en。
 *
 * 为什么不让 nuxt-i18n 自己探测：`no_prefix` 策略下模块不再按路由改写 locale，一旦开启
 * 探测/重定向，刷新时就会把当前 URL 当成默认语言并重写地址（回到英文或加语言前缀）。
 * 因此这里自己接管恢复逻辑，只用 `setLocale()` 切语言，URL 始终不带语言前缀。
 *
 * 本组件是根组件，它的文案（如果有）必须放中央字典：根组件上的 SFC <i18n> 局部块不生效。
 */
import {
  LOCALE_CODES,
  LOCALE_PREF_COOKIE,
  LOCALE_PREF_COOKIE_OPTIONS,
  type LocaleCode
} from '@/composables/useLocaleSwitch';

const { setLocale, locale, t } = useI18n();
const preference = useCookie<string | null>(LOCALE_PREF_COOKIE, LOCALE_PREF_COOKIE_OPTIONS);

/** 浏览器语言匹配不上任何一门时的兜底语言。 */
const DEFAULT_LOCALE: LocaleCode = 'en';

/**
 * 文档语言与标签页标题跟随当前语言。
 *
 * `<html lang>` 是屏幕阅读器选择发音的依据：只在面板按钮上写 `:lang` 只解决那四个按钮，
 * 文档本身也得声明语言，否则整页朗读仍按系统默认语言走。
 *
 * `app.title` 是字典里早就有的词条，此前没有任何消费方（标签页标题一直停在静态值），
 * 这里把它接上——标题也是界面的一部分，切语言时应当跟着变。
 */
useHead(() => ({
  htmlAttrs: { lang: String(locale.value).slice(0, 2) },
  title: t('app.title')
}));

/** 把任意字符串收窄成合法语言码（取前两位，兼容 zh-CN / en-US）。 */
function toLocaleCode(value: string | null | undefined): LocaleCode | null {
  const code = (value ?? '').slice(0, 2).toLowerCase();
  return (LOCALE_CODES as readonly string[]).includes(code) ? (code as LocaleCode) : null;
}

onMounted(async () => {
  // 1) 用户上次的选择（最高优先级）
  const saved = toLocaleCode(preference.value);
  if (saved) {
    await setLocale(saved);
    return;
  }

  // 2) 首次访问：浏览器语言能匹配 zh/en/ja/ko 就用它
  const matched = toLocaleCode(import.meta.client ? navigator.language : null);
  // 3) 匹配不上 -> 默认英文
  const target = matched ?? DEFAULT_LOCALE;
  await setLocale(target);
  // 记下初次选择：之后即使系统语言变了，也保持用户此刻看到的这一门语言
  preference.value = target;
});
</script>

<style lang="scss" scoped></style>
