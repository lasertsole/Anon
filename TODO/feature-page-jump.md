# 计划：选页器加任意页跳转 + 首页按钮

**日期**:2026-12-04  **类型**:UX 增强  **页面**:`/score`(score.vue 工具栏)

## 目标

1. **任意页跳转**：把"第 14 / 14 页"文字做成可点击，弹出下拉面板，列出全部页码（当前页高亮），点任一页跳过去。
2. **首页按钮**：在现有左箭头 `‹` 左侧加一个左双箭头 `«`，点击一键回第一页。

## 现状（已核实）

`app/pages/score.vue:39-49`：
```vue
<button class="toolbar__btn" :disabled="page <= 1" @click="goPage(page - 1)">‹</button>
<span class="toolbar__item">{{ t('scorePage.page', { current: page, total: totalPages }) }}</span>
<button class="toolbar__btn" :disabled="page >= totalPages" @click="goPage(page + 1)">›</button>
```
- `goPage(next)`（`:344`）已夹取 `[1, totalPages]`，可直接复用。
- `page`（`:149` ref）、`totalPages`（`:176` computed，本曲 14）。
- i18n：`app/i18n/locales/zh.json:101` `"page": "第 {current} / {total} 页"`。

## 设计

### 1. 首页按钮（简单）

在 `‹` 左侧加：
```vue
<button class="toolbar__btn" :disabled="page <= 1" @click="goPage(1)" :title="t('scorePage.firstPage')">«</button>
<button class="toolbar__btn" :disabled="page <= 1" @click="goPage(page - 1)">‹</button>
```
- 复用 `goPage(1)`；`page<=1` 时 disabled（与 `‹` 同条件）。
- i18n 加 `scorePage.firstPage`（"第一页"/"First"/"最初"/"첫 페이지"）。
- 末页对称项可选：`›` 右侧加 `»` 跳 `goPage(totalPages)`。本需求只要求首页，但顺手加末页成本极低、对称好用——建议一起做。

### 2. 任意页跳转弹窗

把 `<span>` 改成可点击触发器 + 下拉面板：

```vue
<div class="page-jumper" ref="jumperRef">
  <button class="toolbar__item page-jumper__trigger"
          @click="jumperOpen = !jumperOpen"
          :aria-expanded="jumperOpen">
    {{ t('scorePage.page', { current: page, total: totalPages }) }} ▾
  </button>
  <div v-show="jumperOpen" class="page-jumper__panel" role="listbox">
    <button v-for="n in totalPages" :key="n"
            class="page-jumper__item"
            :class="{ 'is-current': n === page }"
            @click="goPage(n); jumperOpen = false">
      {{ n }}
    </button>
  </div>
</div>
```

- `jumperOpen` ref 控制；点页码 `goPage(n)` 后关闭。
- **点外部关闭**：用 `onClickOutside`（手写一个 `document` click 监听比对 `jumperRef`，或 VueUse 若已有；项目无 VueUse，手写 ~10 行 `onMounted`/`onUnmounted`）。
- 面板布局：页码网格（`grid-template-columns: repeat(8, 1fr)` 之类），14 页够紧凑；长谱（N 大）加 `max-height` + 纵向滚动。
- 当前页 `is-current` 高亮（背景色，复用现有 `--active` 配色）。
- 键盘：触发器 `aria-haspopup="listbox"`、面板 `role="listbox"`、项 `role="option"`；ESC 关闭（手写 `keydown` 监听）。
- 样式 scoped 进 `score.vue` 的 `<style>`，面板绝对定位 `position:absolute` 在触发器下方，`z-index` 高于工具栏。

### 不做
- 不做"输入页码跳转"（列表已够 14 页；若将来长谱需要再加 input）。
- 不改 `goPage` 逻辑（已夹取）。
- 不动 `‹`/`›` 现有行为。

## 改动清单

- `app/pages/score.vue`：
  - 模板：加 `«` 按钮（+ 可选 `»`）；`<span>` → `page-jumper` 触发器 + 面板。
  - 脚本：`jumperOpen` ref、`jumperRef`、点外部/ESC 关闭逻辑。
  - 样式：`.page-jumper__panel/.is-current` scoped CSS。
- `app/i18n/locales/*.json`（en/zh/ja/ko）：加 `scorePage.firstPage`（+ 可选 `lastPage`）。
- 无新组件、无新依赖（手写 dropdown，与项目无 UI 库现状一致）。

## 执行步骤

1. 模板加 `«`（+ `»`）按钮，接 `goPage(1)`/`goPage(totalPages)`。
2. 把页码 `<span>` 改成 `page-jumper` 触发器 + `v-show` 面板 + `v-for` 页码。
3. 加 `jumperOpen`/`jumperRef` + 点外部/ESC 关闭。
4. 加 `.page-jumper__panel` 样式（网格、高亮、z-index、max-height 滚动）。
5. i18n 四语 `firstPage`/`lastPage`。
6. 回归：点文字弹出面板→点任意页跳转→当前页高亮→点外部/ESC 关；`«` 回首页（page=1 时 disabled）；`»` 跳末页；翻页期间 `activeMeasure` 自动翻页仍正常。

## 验收

- "第 X / Y 页"文字可点、有 ▾ 提示；弹出面板列出 1..14，当前页高亮。
- 点任一页码 → 谱面跳到该页；面板关闭。
- 点面板外/按 ESC → 面板关闭，不误跳页。
- `«` 在 page>1 时可点回首页；page=1 时 disabled。`»`（若做）对称。
- 键盘可达（Tab 到触发器、Enter 展开、方向键/Enter 选页——方向键可后续加，最小版先鼠标）。

## 风险

- **面板定位**：工具栏在顶部，面板向下展开不挡；`z-index` 要高于谱面 SVG（谱面在工具栏下方，一般无冲突）。
- **点外部监听泄漏**：`onUnmounted` 必须解绑 document 监听，否则切页后残留。
- **`<NuxtPage keepalive>` 下状态**：`jumperOpen` 是 score.vue 内 ref，keepalive 缓存组件时切走再回可能保留 `jumperOpen=true`——切页前关闭，或 `onActivated` 重置。
- **totalPages 变化**（换谱/加载中）：面板 `v-for in totalPages`，totalPages=0/1 时面板只有 1 项或不弹；加载中（status!=='ready'）触发器可 disabled。
