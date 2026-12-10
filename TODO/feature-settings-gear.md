# 计划：导航栏右侧加设置齿轮，语言切换收进去（去悬浮窗）

**日期**:2026-12-10  **类型**:UX 重构  **位置**:共享布局 `layouts/default.vue`（编辑器/乐谱/谱文件库三页通用）

## 目标

在三页通用的顶部导航栏（`default.vue` 的 `<nav>`）**最右侧**放一个**设置齿轮按钮 ⚙**，点开是一个下拉菜单，把**语言切换放进去**。**取消语言切换的悬浮窗形式**（右侧居中常驻面板）。

## 现状（已核实）

- `app/layouts/default.vue`：顶部 `<nav class="nav">` 三链接（编辑器/乐谱/谱文件库），`position:static`、flex 通栏。无设置按钮、无右侧元素。
- `app/app.vue:6`：`<DomI18nPanel />` 挂在根组件，渲染为**固定右侧垂直居中的悬浮面板**（`I18nPanel.vue`：`.i18n-panel` 固定定位、四语按钮常驻）。
- `app/composables/useLocaleSwitch.ts`：`useLocaleSwitch()` → `{ current, switchTo, options: LOCALE_OPTIONS }`（四语 code+name）。

## 设计

### 导航栏右侧加齿轮 + 下拉菜单（`default.vue`）

```vue
<nav class="nav">
  <NuxtLink ...>编辑器</NuxtLink>
  <NuxtLink ...>乐谱</NuxtLink>
  <NuxtLink ...>谱文件库</NuxtLink>
  <!-- 右侧齿轮 -->
  <div class="nav__settings" ref="settingsRef">
    <button class="nav__gear" :aria-expanded="menuOpen" :title="t('settings.title')" @click="menuOpen=!menuOpen">⚙</button>
    <div v-show="menuOpen" class="nav__menu" role="menu">
      <div class="nav__menu-section">{{ t('i18n.language') }}</div>
      <button v-for="opt in options" :key="opt.code"
        class="nav__menu-item" :class="{ 'is-on': opt.code===current }"
        role="menuitemradio" :aria-checked="opt.code===current"
        :lang="opt.code" @click="onLocale(opt.code)">
        {{ opt.name }}
      </button>
    </div>
  </div>
</nav>
```
- 齿轮 `margin-left:auto` 推到 nav 最右（flex 末位）。
- `menuOpen` ref 控制下拉；点齿轮切换；点 locale → `switchTo(code)` + 关菜单；**点外部/ESC 关**（手写 document 监听比对 `settingsRef`，`onUnmounted` 解绑）。
- 当前语言 `is-on` 高亮（复用 nav 链接 active 配色 `#1971c2`）。
- 菜单绝对定位在齿轮下方，`z-index` 高于 nav。

### 去悬浮窗（`app.vue` + `I18nPanel.vue`）

- `app/app.vue`：**删除 `<DomI18nPanel />`**（语言切换不再悬浮常驻）。
- `app/components/dom/I18nPanel.vue`：**删除文件**（悬浮形式退役）。`useLocaleSwitch` composable 保留（齿轮菜单用它）。
- 语言切换入口从"根组件悬浮面板"迁到"布局导航栏齿轮菜单"，三页通用。

### 复用
- `useLocaleSwitch()` 的 `current`/`switchTo`/`options` 直接用，不改 composable。
- `i18n.language` 词条已有；新增 `settings.title`（"设置"/"Settings"/"設定"/"설정"）四语。

## 改动清单

- `app/layouts/default.vue`：nav 加齿轮按钮 + 下拉菜单（locale 列表）；`menuOpen`/`settingsRef`/点外部关闭；`useLocaleSwitch()` 引入。
- `app/app.vue`：删 `<DomI18nPanel />`。
- `app/components/dom/I18nPanel.vue`：删除。
- `app/i18n/locales/*.json`：加 `settings.title` 四语。
- 样式：`.nav__settings`/`.nav__gear`/`.nav__menu`/`.nav__menu-item`（scoped，复用 nav 配色）。

## 执行步骤

1. `default.vue`：加齿轮 + 下拉 + locale 列表 + 点外部/ESC 关闭。
2. `app.vue`：删 `<DomI18nPanel />`。
3. 删 `I18nPanel.vue`。
4. i18n 四语 `settings.title`。
5. 回归：三页（`/`、`/score`、`/scores`）导航最右都有齿轮；点齿轮弹下拉、四语可选、切换即时生效、当前高亮；点外部/ESC 关；悬浮面板不再出现。

## 验收

- 三页导航栏最右有齿轮按钮。
- 点齿轮 → 下拉显示语言列表（四语各用自身语言命名），当前语言高亮。
- 点任一语言 → 即时切换、持久化（cookie）、`<html lang>` 跟随。
- 原右侧悬浮语言面板**消失**（`I18nPanel.vue` 删除、`app.vue` 不再挂）。
- 点齿轮外/ESC → 菜单关闭，不误切语言。
- 齿轮菜单不挡导航链接、不挡各页工具栏。

## 风险

- **点外部监听泄漏**：`onUnmounted` 解绑 document click/keydown，否则切页残留。
- **keepalive 下 menuOpen 残留**：`default.vue` 是布局（常驻），menuOpen 跨页切换可能保持开——`onBeforeRouteUpdate` 或 watch route 关菜单。
- **齿轮菜单 z-index**：要高于各页工具栏（`/score` 工具栏、ScoreFileBar），避免被盖。
- **`I18nPanel.vue` 删除的回归**：确认无其它地方引用（grep 仅 `app.vue` 引用，删 `app.vue` 那行即可）。
- **后续扩展**：齿轮菜单留好结构（section 分组），将来加"主题/默认 BPM/导出设置"等不动骨架。
