# 修复计划：导航浮层遮住播放按钮

**日期**:2026-12-03  **严重度**:中（UI 可用性，挡住主操作按钮）

## 现象

桌面端发行版(Anon Score)里，"编辑器 / 乐谱 / 谱文件库"三个导航链接把**播放按钮遮住**了，点不到。

## 根因（已定位）

导航是 `app/layouts/default.vue` 里的 `<nav class="nav">`，刻意做成**固定浮层**：

```scss
// app/layouts/default.vue:28-38
.nav {
  position: fixed;
  top: 0.6rem;
  left: 0.6rem;
  z-index: 60;            // 浮在所有内容之上
  ...
}
```

注释写明"不影响原布局流，纯浮层"。问题在于 `/score` 页面的工具栏也在顶部、播放按钮是工具栏第一个元素（左上角）：

```vue
<!-- app/pages/score.vue:3-11 -->
<header class="toolbar">
  <button data-test="score-play" @click="toggle">{{ ... play/stop }}</button>
  ...
</header>
```

```scss
// app/pages/score.vue:365-371
.toolbar {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 1rem;   // 顶部、左起，无 offset
  ...
}
```

工具栏是 `.score-view` flex 列的第一个元素，贴着视口顶部；导航又 `fixed` 在 `top:0.6rem; left:0.6rem` 且 `z-index:60`——于是导航盖在工具栏左上角，正好压住播放按钮（以及 tempo/小节数前几项）。

> 注:编辑器页(`/`)的 PlayerBar 是 `position: fixed; right:1rem; bottom:1rem`（右下），不被导航遮。**此 bug 只在 `/score` 页出现**，但导航是共享布局，修一处全页受益。

## 几何

- 导航:`top:0.6rem`、约高 1.6rem、宽约 9–10rem（3 链接）。
- 工具栏:高约 2.5rem（padding 0.5×2 + 按钮 ~1.5），从视口顶开始。
- 重叠区:视口左上 `(0.6rem, 0.6rem)` 到 `(~10rem, ~2.2rem)`——播放按钮整颗被盖。

## 修复方案（三选一，推荐 B）

### A. 最小改动：导航下移避开工具栏（用户原意）
改 `default.vue` 的 `.nav`：
```scss
.nav { top: 3.2rem; }   // 从 0.6rem → 3.2rem，清开 ~2.5rem 高的工具栏
```
- ✅ 一行改动，符合"往下移"的描述。
- ❌ **脆弱**:工具栏高度一变（加行/换字号）就重新撞上；导航浮在谱面区上方，可能盖住第一行谱（`/score` 顶部是 `.paper` 滚动区）。
- ❌ 治标:不同页工具栏高度不同，`/scores` 页又得另调。

### B. 推荐：导航纳入正常流，占顶部一行
把导航从"固定浮层"改成布局流的第一行，让各页工具栏自然排到它下方：

```vue
<!-- app/layouts/default.vue -->
<main class="layout">
  <nav class="nav"> ... </nav>   <!-- 仍是第一个子元素，但去掉 fixed -->
  <slot></slot>
</main>
```
```scss
.layout { display: flex; flex-direction: column; }   // 已有
.nav {
  position: static;        // 取消 fixed
  flex: 0 0 auto;          // 不占额外空间，高度自适应
  top/left/z-index 删除;
  border-radius: 0;        // 贴边成一条导航条
  width: 100%;
}
```
- ✅ **根治**:工具栏永远在导航下方，任何页/任何工具栏高度都不撞。
- ✅ 响应式、无魔法数。
- ✅ 顺带修了"`/scores`、`/` 页顶部内容也可能被浮层盖"的潜在同类问题。
- ❌ 改变视觉:导航从"左上浮丸"变成"通栏顶条"。需确认产品可接受（个人判断通栏更专业）。
- 注意:编辑器页 PlayerBar 是右下 fixed，不受影响；但编辑器页顶部原本没有工具栏，加通栏后顶部多一条，需回归看 staffPaper 高度是否要调（`.root` 是 `fullViewWindow` 100vh，通栏会挤占下方，可能要给 `.root` 去 `height:100vh` 改 `flex:1`）。

### C. 导航挪到右上角（不动工具栏）
```scss
.nav { top: 0.6rem; left: auto; right: 0.6rem; }
```
- ✅ 一行改动，播放按钮立刻露出。
- ❌ 右上可能和 `/score` 工具栏右侧的分页按钮（‹ 页 ›）撞——需再核。工具栏右侧有翻页按钮和"谱文件库"链接，空间紧。
- ❌ 治标。

## 推荐执行：B

步骤:
1. `app/layouts/default.vue`:`.nav` 去 `position:fixed/top/left/z-index`，改 `position:static; flex:0 0 auto; width:100%; border-radius:0`。模板不用动（nav 已是 `.layout` 第一个子元素）。
2. 回归 `/score`:`.score-view` 是 `height:100%`，在 `.layout` flex 列里会自动让出导航高度，工具栏落到导航下方，播放按钮露出。
3. 回归 `/`(编辑器):`.root` 是 `fullViewWindow`(100vh)，加通栏后总高 = 100vh + 通栏 → 超出视口。把 `.root` 的 `height:100vh` 改成 `flex:1 1 auto; min-height:0`（在 `.layout` 列里占剩余空间），或去掉 `fullViewWindow` 用 `flex:1`。
4. 回归 `/scores`:同上检查顶部布局。
5. 视觉:导航条配色保留（`rgba(255,255,255,0.88)` + 下边框），可加 `border-bottom` 区分。

## 验收

- `/score` 页:播放按钮**完全可见且可点**；导航不盖 tempo/小节数。
- `/`、`/scores` 页:顶部内容不被导航盖；无纵向滚动条异常出现。
- 窗口缩放(窄到 800px):导航不换行遮挡、不与工具栏挤。
- Tauri 桌面 webview 与浏览器一致。

## 关联（非本次范围，记录）

- `TODO/code-quality.md` 已记 `drawer.vue` 死状态/`console.log`、`staffConfig` 单例急切初始化等——本次只改导航遮挡，不顺手清这些。
- 若后续做 `TODO/design-patterns.md` 里的"State 模式收敛 score.vue 的 status/notice/errorKey 三态"，工具栏结构还会动，本修复的通栏方案与之不冲突。
