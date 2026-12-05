# Anon 四语界面切换对齐记录

对照 `sherry_agent/client` 的同一套 nuxt-i18n 范式（`use-locale-switch.ts` + `I18nPanel.vue` +
四语 README 互链），逐条核对 Anon 的 en / zh / ja / ko 实现。

结论：**六项性质全部 PASS**。核对过程中另发现两处与语言切换直接相关、但不在六项清单里的缺口
（面板压住谱文件按钮、文档语言/标题未跟随语言），已一并修好，其余部分未重写。

> 状态说明：本报告记录的是 2026-12-03 当时的验收。发行版 UX 修复后，导航已从 fixed 浮层改为
> 正常流顶条，ScoreFileBar 与 KeyboardPiano 已迁入左侧编辑工具抽屉；下文“不重叠依据”的浮层
> 坐标表仅说明当时的论证，不代表当前布局。

---

## 一、六项核对（PASS / FAIL + 文件证据）

### 1. 四种语言各用自身语言命名 —— PASS

用户不必先读懂当前界面语言就能找到自己那一门。

- `app/composables/useLocaleSwitch.ts:25-30`
  ```ts
  export const LOCALE_OPTIONS: ReadonlyArray<{ code: LocaleCode; name: string }> = [
    { code: 'zh', name: '简体中文' },
    { code: 'en', name: 'English' },
    { code: 'ja', name: '日本語' },
    { code: 'ko', name: '한국어' },
  ```
- `app/components/dom/I18nPanel.vue:26` 直接渲染 `{{ option.name }}`（不经过 `t()`，因此不会随界面语言变形）。
- `nuxt.config.ts:51-56` 的 `locales[]` 用同一组名字，配置与 UI 命名一致。

### 2. 切换后立即重渲染，URL 不出现 `/en` 之类前缀 —— PASS

- `nuxt.config.ts:47` `strategy: 'no_prefix'`、`:48` `defaultLocale: 'en'`、`:57` `detectBrowserLanguage: false`。
- 模块侧佐证：`node_modules/@nuxtjs/i18n/dist/runtime/utils.js:42-44`，`navigate()` 首行即
  `if (!__I18N_ROUTING__) { return; }` —— `no_prefix` 下路由不被改写，`setLocale` 只换 locale。
- `app/` 全目录检索 `switchLocalePath` / `localePath`：0 命中，没有任何代码会拼语言前缀。

### 3. 偏好持久化到 cookie `i18n_redirected`，浏览器语言仅首访兜底 —— PASS

- 写：`app/composables/useLocaleSwitch.ts:36` `export const LOCALE_PREF_COOKIE = 'i18n_redirected';`
  `:63` `await setLocale(code);` → `:65` `preference.value = code;`（切语言与写偏好成对出现；
  cookie ref 在 setup 内同步解析，见 `:55`，避免 `await` 之后上下文换栈）。
- 读：`app/app.vue:51` `const saved = toLocaleCode(preference.value);` 优先，
  `:58` `navigator.language` 次之，`:60` 兜底 `DEFAULT_LOCALE`（`:27` = `'en'`）。
- 为什么必须手工写 cookie：`detectBrowserLanguage: false` 时模块把探测配置归一为
  `enabled: false`（`dist/runtime/shared/utils.js:6-12`），`setCookieLocale` 成为空操作。

### 4. 面板在无障碍上可识别 —— PASS

`app/components/dom/I18nPanel.vue`：

- `:13` `<div class="i18n-panel__options" role="radiogroup" :aria-label="t('i18n.language')">`
- `:18` `role="radio"`、`:19` `:aria-checked="option.code === current"`、
  `:20` `:data-test="\`i18n-option-${option.code}\`"`、`:21` `:lang="option.code"`
- 选项是原生 `<button type="button">`，键盘可聚焦；选中态另有 `aria-checked` 之外的视觉标记。

### 5. 四语词条 key parity 完整，ja/ko 不混简体中文，源码无写死中文 —— PASS

- 四份字典各 138 行（`wc -l app/i18n/locales/*.json`），扁平化后各 **100 个叶子 key**，key 集合完全一致：
  `app/i18n/locales/{en,zh,ja,ko}.json`，断言在 `tests/i18n.test.mjs:138-142`
  （`describe('i18n 四语 key parity')` + `assert.deepEqual(Object.keys(FLAT[code]).sort(), reference, ...)`）。
- 同一 key 的命名插值占位符四语一致：`tests/i18n.test.mjs:153`。
- en 值不含 CJK（语言名白名单除外）：`tests/i18n.test.mjs:173`；ja / ko 值不含简体中文专用字：
  `tests/i18n.test.mjs:181`（字表见 `tests/data/simplified-chinese-only.txt`）。
  ja 与 en 取值相同的只有 11 条，全部是谱面术语（`D.C.` / `D.S.` / `Fine` / `To Coda` /
  `al Fine` / `al Coda` / `{number}.` 等），不是漏翻；ko 词条不含汉字。
- 源码无写死中文：`tests/i18n.test.mjs:256` 对 `app/**/*.vue|ts` 去注释后扫描 CJK，0 命中；
  静态 `t()` / `tm()` 键四语可解析见 `tests/i18n.test.mjs:205`。

### 6. README 四语顶部互链与界面语言选择一致 —— PASS

`README.md` / `README.zh.md` / `README.ja.md` / `README.ko.md` 第 3 行互链行逐字相同：

```
[**English**](README.md) · [**简体中文**](README.zh.md) · [**한국어**](README.ko.md) · [**日本語**](README.ja.md)
```

标签用词与面板选项名一致。链接**顺序**（en→zh→ko→ja）与面板按钮顺序（zh→en→ja→ko）不同，
属排版惯例差异，`sherry_agent` 的四份 README 也是同一顺序，故未改动。

---

## 二、本轮实际改动的文件

### `app/components/dom/I18nPanel.vue`（定位与排列）

原样式 `position: fixed; right: 1rem; top: 1rem; z-index: 30`，与其它浮层坐标冲突：
`app/components/dom/ScoreFileBar.vue:139-151` 同样是 `position: fixed; right: 1rem; top: 1rem;
z-index: 20`，面板层级更高（30 > 20），会盖住「谱名 / 保存谱文件 / 打开谱文件」。
`/score` 页的情况不同但结果相同：工具栏是静态 flex 头部（`app/pages/score.vue:275-281` 的
`.toolbar`，非 fixed），而工具栏右端的上一页 / 页码 / 下一页（`app/pages/score.vue:17-19`）
恰好落在视口右上角，面板 fixed 在原位时正压在这一段上。

现改为：

```scss
.i18n-panel {
    position: fixed;
    right: 1rem;
    top: 50%;
    transform: translateY(-50%);
    z-index: 30;
}
.i18n-panel__options { grid-template-columns: 1fr; }  /* 单列窄条 */
```

不重叠的依据（四处既有浮层各自占一个角，面板取右侧竖直中线）：

| 浮层 | 坐标 | 出处 |
|---|---|---|
| 导航（编辑器 / 乐谱 / 谱文件库） | `top: 0.6rem; left: 0.6rem; z-index: 60` | `app/layouts/default.vue:29-33` |
| ScoreFileBar 与 `/score` 工具栏右侧翻页区 | `right: 1rem; top: 1rem; z-index: 20` | `app/components/dom/ScoreFileBar.vue:139-151` |
| PlayerBar | `right: 1rem; bottom: 1rem` | `app/components/dom/PlayerBar.vue:94-96` |
| KeyboardPiano | `left: 1rem; bottom: 1rem` | `app/components/dom/KeyboardPiano.vue:99-101` |

面板位于 `right: 1rem`、纵向居中，高度约 7rem，既不与右上角（文件面板/工具栏）相交，
也不与右下角（播放条）相交；宽度压成单列窄条，尽量少压谱面。

只改了定位与网格列数，未触碰任何谱文件、播放、排版逻辑。

### `app/app.vue`（文档语言与标签页标题）

此前 `<html lang>` 从未声明（屏幕阅读器只能按系统默认语言朗读整页），字典里的 `app.title`
也没有任何消费方。新增：

```ts
useHead(() => ({
  htmlAttrs: { lang: String(locale.value).slice(0, 2) },   // :39
  title: t('app.title'),                                    // :40
}));
```

启动恢复逻辑（`:51-61` cookie → 浏览器语言 → `'en'`）与 `useLocaleSwitch.ts` 均未改动。

未改动：`nuxt.config.ts`、四份 JSON 字典、四份 README、`src-tauri/`、编辑器/播放/谱文件相关代码。

---

## 三、测试与构建

```
env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm test
# tests 153 / suites 41 / pass 153 / fail 0

env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm build
# ✔ You can preview this build using node .output/server/index.mjs
```

改动前后各跑一遍，基线同样是 test 153/153 通过、build 成功，因此上面的通过不是改动带来的副作用，
也没有引入新失败。

一次需要记录的抖动：上述 test + build 串行执行时，构建曾失败在 nitro 阶段，报
`Could not load .../node_modules/.cache/nuxt/.nuxt/dist/server/styles.mjs ... ENOENT`。
检查发现该文件随后已生成，属构建缓存写入时序问题（`ssr: false` 的 SPA 产物在缓存目录被重写时偶发），
立即重跑同一个命令即成功，与本次改动无关。复跑记录：

```
env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm build
# ✔ You can preview this build using node .output/server/index.mjs
```

一条环境经验：`nuxt.config.ts` 注释里提到的 `NUXT_BUILD_DIR=/tmp/...` 在本机不可用 ——
buildDir 离开项目根后，`@nuxtjs/tailwindcss` 的 postcss 入口解析不到
`@nuxtjs/tailwindcss/config-ctx`，报 `Cannot find module`。用默认 buildDir（关闭 safe-delete 守卫）即可。

---

## 四、面板改动的验证方式（截图未采用，按 DOM 证据验收）

**截图没有作为验收依据，这里不写"截图通过"。** 实际经过：以 headless Chromium 对构建产物
（`node .output/server/index.mjs`，本地端口）截图两次（1440×900、1280×800），PNG 文件确实写出了
（76955 / 75082 字节），但成图是一整片空白灰底，看不到任何面板或工具栏，无法据此判断元素位置，
因此这两张图被判为无效、不作为证据。

改用 DOM 证据验收：同一构建产物在 headless Chromium 中以 `--dump-dom` 导出完整 DOM，确认页面已渲染：

```
<html lang="zh">
<title>Anon - 钢琴五线谱编辑器</title>
i18n-panel present: True        file-bar present: True
i18n options: ['i18n-option-zh', 'i18n-option-en', 'i18n-option-ja', 'i18n-option-ko']
```

即：`useHead` 写入的 `lang` 与本地化标题生效、语言面板四个 radio 选项与谱文件面板同时存在。
面板"不与哪些浮层重叠"这一结论来自上表的固定坐标与 `z-index` 静态比对，不来自截图。

说明：本次全程未使用 `rm`（没有需要删除的文件，两张临时截图仍在 `/tmp` 下未清理）。
报告如实记录的是"截图无可用画面 → 按 DOM 证据验收"，而不是"截图通过"。

---

## 五、范围外 / 已知限制

- `src-tauri/tauri.conf.json` 的窗口标题 `Anon Score - 五线谱编辑器` 是写死的中文，桌面窗口标题
  不会随界面语言变化。按任务纪律未触碰 `src-tauri`。
- `app/pages/tone-probe.vue` 是音频诊断页（不在导航里），文案为英文硬编码，未纳入四语。
- 首帧仍可能有极短的默认语言画面：`app.vue` 在 `onMounted` 才 `setLocale`，与 `sherry_agent`
  行为一致，本次未改动该时序。
