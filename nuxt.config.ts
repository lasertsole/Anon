// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',

  // 不使用开发工具
  devtools: { enabled: false },
  // 构建缓存目录（默认 node_modules/.cache/nuxt/.nuxt）。
  // 受限环境（缓存目录清空会被安全策略拦截 / CI 只读 node_modules）可指定到临时目录：
  //   NUXT_BUILD_DIR=/tmp/anon-nuxt pnpm build
  buildDir: process.env.NUXT_BUILD_DIR || undefined,
  // Enable SSG
  ssr: false,

  // // Enables the development server to be discoverable by other devices when running on iOS physical devices
  // devServer: {
  //   host: '0',
  // },
  vite: {
    // Better support for Tauri CLI output
    clearScreen: false,
    // Enable environment variables
    // Additional environment variables can be found at
    // https://v2.tauri.app/reference/environment-variables/
    envPrefix: ['VITE_', 'TAURI_'],
    server: {
      // Tauri requires a consistent port
      strictPort: true,
    },
  },

  // 导入第三方模块
  modules: [
    '@nuxtjs/i18n',
    '@nuxtjs/tailwindcss',
  ],

  // 四语国际化（en / zh / ja / ko）。
  // 关键点与 Sherry 客户端保持一致：
  //  1) strategy: 'no_prefix' —— URL 永远不带语言前缀。模块据此把 __I18N_ROUTING__ 置为
  //     false，跳过 route-locale-detect 中间件（否则每次导航都会用「路由推断出的语言」覆盖
  //     composer.locale，刷新后语言被打回默认值）；
  //  2) detectBrowserLanguage: false —— 完全关掉模块自带的浏览器语言探测/重定向，语言状态
  //     交给 vue-i18n 的 locale，由 app.vue 在 onMounted 按
  //     cookie > 浏览器语言 > en 的顺序恢复，刷新后既不跳回英文也不会出现 /en 前缀重定向；
  //  3) defaultLocale: 'en' —— 浏览器语言匹配不上四种语言时的兜底。
  i18n: {
    strategy: 'no_prefix',
    defaultLocale: 'en',
    // 词条目录：相对 <rootDir>/i18n（v9+ 的 restructureDir 基准）→ <rootDir>/app/i18n/locales
    langDir: '../app/i18n/locales',
    locales: [
      { code: 'zh', name: '简体中文', file: 'zh.json' },
      { code: 'en', name: 'English', file: 'en.json' },
      { code: 'ja', name: '日本語', file: 'ja.json' },
      { code: 'ko', name: '한국어', file: 'ko.json' },
    ],
    detectBrowserLanguage: false,
  },

  tailwindcss: {
    cssPath: ['~/assets/css/tailwind.scss', { injectPosition: "first" }],
    configPath: '~/assets/ts/tailwind.config',
    exposeConfig: {
      level: 2
    },
    config: {},
    viewer: true,
  },

  ignore: ['**/src-tauri/**'],
  css:['~/assets/css/main.css', '~/assets/css/main.scss'],
})
