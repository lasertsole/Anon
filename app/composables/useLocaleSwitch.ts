/**
 * 界面语言切换（与 Sherry 客户端 reference 实现保持同一套范式）。
 *
 * 两个动作缺一不可：
 *  1) `setLocale`：立刻用目标语言重渲染当前页面（`no_prefix` 策略下内部 navigate 直接返回，
 *     URL 保持稳定，不会出现 /en 之类的前缀）；
 *  2) 写偏好 cookie：`app.vue` 启动时只认这个 cookie，只调 setLocale 的话「刷新即回到英文」。
 *
 * 注意：`detectBrowserLanguage: false` 时 nuxt-i18n 模块自己不会写 cookie（它把探测配置
 * 归一化成空对象，setCookieLocale 变成空操作），所以 cookie 必须由这里显式写入。
 */
import type { CookieOptions } from '#app';
import { computed } from 'vue';

/** 四种界面语言。 */
export type LocaleCode = 'zh' | 'en' | 'ja' | 'ko';

/** 全部合法语言码（恢复 cookie / 匹配浏览器语言时用来校验）。 */
export const LOCALE_CODES: readonly LocaleCode[] = ['zh', 'en', 'ja', 'ko'];

/**
 * 默认语言：配置里读到非法语言码时退回它。
 * 必须与 `nuxt.config.ts` 的 `i18n.defaultLocale: 'en'` 保持一致，否则「脏配置」
 * 会把界面从原来的兜底语言改成另一种语言。
 */
const DEFAULT_LOCALE: LocaleCode = 'en';

/** 语言码守卫：把任意字符串窄化成 `LocaleCode`，不靠 `as` 断言。 */
export function isLocaleCode(value: string): value is LocaleCode {
  return LOCALE_CODES.some(code => code === value);
}

/**
 * 可选的界面语言，每种都用**它自己的语言**命名。
 * 想找自己语言的人不该先读懂当前界面语言。
 */
export const LOCALE_OPTIONS: ReadonlyArray<{ code: LocaleCode; name: string }> = [
  { code: 'zh', name: '简体中文' },
  { code: 'en', name: 'English' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' }
];

/**
 * 偏好 cookie 的 key（与 nuxt-i18n 默认的 `i18n_redirected` 一致）。
 * `app.vue` 启动时读的就是它——这是「刷新后语言不跳回英文」的唯一依据。
 */
export const LOCALE_PREF_COOKIE = 'i18n_redirected';

/** 偏好 cookie 的属性：全站有效、约一年、SameSite=Lax。 */
export const LOCALE_PREF_COOKIE_OPTIONS: CookieOptions = {
  path: '/',
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax'
};

/**
 * 切换界面语言的唯一入口。
 *
 * cookie ref 在 composable 调用时（同步、仍在 setup 上下文里）就解析好：点击处理器里的
 * `await setLocale()` 之后 Nuxt 的异步上下文已经换栈，届时再调 `useCookie` 不可靠。
 */
export function useLocaleSwitch() {
  const { locale, setLocale } = useI18n();
  /** 当前语言（只取主语言标签，兼容 zh-CN 这类带地区的值）。 */
  const current = computed<LocaleCode>(() => {
    const tag = String(locale.value).slice(0, 2);
    // 配置里出现非法语言码时退回默认语言，绝不把脏值当成 LocaleCode 用。
    return isLocaleCode(tag) ? tag : DEFAULT_LOCALE;
  });
  const preference = useCookie<string | null>(LOCALE_PREF_COOKIE, LOCALE_PREF_COOKIE_OPTIONS);

  /**
   * 切换语言（已是当前语言时直接返回）。
   * @param code 目标语言
   */
  async function switchTo(code: LocaleCode): Promise<void> {
    if (code === current.value) return;
    await setLocale(code);
    // 立刻重渲染在前一行完成；这里负责「刷新后仍然是这个语言」
    preference.value = code;
  }

  return { current, switchTo, options: LOCALE_OPTIONS };
}
