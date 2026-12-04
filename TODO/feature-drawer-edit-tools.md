# 计划：编辑工具收进左侧收缩栏

**日期**:2026-12-04  **类型**:UX 重构  **页面**:编辑器页 `/`(index.vue)

## 目标

编辑器页(`/`)只保留**谱面(StaffPaper)**和**顶部/底部播放栏(PlayerBar)**在主画布;其余编辑功能——**反复记号(RepeatBar)、谱文件(ScoreFileBar)、键盘(KeyboardPiano)**——全部收进**已有的左侧收缩栏(DomDrawer)**,通过抽屉展开/收起切换。

## 现状（已核实）

`app/pages/index.vue` 组件顺序：
```
StaffPaper          ← 谱面主画布（保留）
DomDrawer           ← 左侧收缩栏（当前是占位 demo）
DomPlayerBar        ← 播放栏（保留，"顶部播放除外"）
DomRepeatBar         ← 反复记号编辑（收进抽屉）
DomScoreFileBar      ← 谱文件保存/打开（收进抽屉）
DomKeyboardPiano     ← 键盘（fixed 底部，收进抽屉）
```

`app/components/dom/drawer.vue` 现状：
- `<dialog>` + `showModal()`，**模态**浮层，宽 50%、全高、左侧。
- 内容是 **9 个空 `.item` 占位**（QC 已记：`drawer.vue:5` 9 个空 div、`:21` 死状态 `drawerShow`、`:31` 生产 console.log）。
- 左边缘一个圆形按钮 `drawerButtonShow` 点击展开，点遮罩关闭。
- 无任何真实编辑工具。

各编辑组件定位：
- `KeyboardPiano.vue:99` `position: fixed; bottom: 1rem`（底部悬浮）。
- `RepeatBar` / `ScoreFileBar`：流式/各自定位（未 fixed，但独立浮在画布上）。
- `PlayerBar`：`position: fixed; right: 1rem; bottom: 1rem`（右下，保留）。

## 设计

### 抽屉改造：占位 demo → 真实工具栏

1. **模态 → 非模态**：`<dialog showModal>` 会遮挡主画布交互（编辑谱面时需要边操作抽屉边看谱）。改为 `<aside>` + `v-show`/class 切换，**非模态**，展开时不挡画布交互。
2. **结构**：抽屉内分三块（Tab 或手风琴切换，推荐 Tab 省纵向空间）：
   - 反复记号（RepeatBar）
   - 谱文件（ScoreFileBar）
   - 键盘（KeyboardPiano）
3. **占位 9 items 删除**，换成 Tab 头 + 当前 Tab 面板。
4. **宽度**：50% 偏宽（占谱面一半）；改 ~22rem（360px）或 28%，让谱面仍可见大半。
5. **展开/收起**：保留左边缘圆形把手；展开向右滑出，收起回到左缘只留把手。
6. **默认收起**：首屏只显示把手，谱面最大化。

### 各组件迁入

| 组件 | 当前 | 迁入后 |
|---|---|---|
| `RepeatBar.vue` | 独立浮层 | 抽屉"反复"Tab 面板；内部逻辑不变，外层 CSS 适配抽屉宽度 |
| `ScoreFileBar.vue` | 独立浮层 | 抽屉"文件"Tab 面板；保存/打开逻辑不变 |
| `KeyboardPiano.vue` | `position:fixed; bottom:1rem` 底部 | 抽屉"键盘"Tab 面板；**去掉 fixed**，改相对定位填满面板；键盘宽度自适应抽屉宽度（可能需音域裁剪或缩放） |
| `PlayerBar.vue` | 右下 fixed | **不动**（"顶部播放除外"） |
| `StaffPaper` | 主画布 | **不动** |

### index.vue 改动

```diff
  <div class="root">
    <LazySvgStaffPaper />
-   <DomDrawer />
+   <DomDrawer>
+     <template #repeat><DomRepeatBar /></template>
+     <template #file><DomScoreFileBar /></template>
+     <template #keyboard><DomKeyboardPiano /></template>
+   </DomDrawer>
    <DomPlayerBar />
-   <DomRepeatBar />
-   <DomScoreFileBar />
-   <DomKeyboardPiano />
  </div>
```

DomDrawer 改成接收具名 slot（或直接在 drawer.vue 里 import 三个组件 + Tab 切换）。倾向 slot：保持 drawer 通用、组件解耦。

## 改动清单

### `app/components/dom/drawer.vue`（重写）
- 删占位 9 items、死状态 `drawerShow`、`console.log`。
- `<dialog showModal>` → `<aside :class="{open}">` 非模态。
- Tab 头（反复/文件/键盘，i18n）+ 具名 slot 面板。
- 左缘把手 `v-show` 切换 `open`；`open` 状态可选持久化（localStorage，沿用 staffConfig 思路）。
- 宽度 22rem；过渡动画 `transform: translateX`。

### `app/components/dom/KeyboardPiano.vue`
- 去 `position: fixed; bottom: 1rem`，改相对定位填满父面板。
- 键盘宽度自适应：要么按抽屉宽度算键数，要么允许横向滚动；音域 C4..C5 保持。

### `app/components/dom/RepeatBar.vue` / `ScoreFileBar.vue`
- 外层 CSS 适配抽屉宽度（去独立浮层定位，改 width:100%）。
- 内部逻辑不变。

### `app/pages/index.vue`
- 按上面 diff：三个编辑组件作为 DomDrawer 的 slot；移除顶层直接渲染。

### i18n
- 抽屉 Tab 文案：`drawer.tabRepeat` / `drawer.tabFile` / `drawer.tabKeyboard`，四语补全。

## 执行步骤

1. 重写 `drawer.vue`：非模态 aside + Tab + slot + 把手。
2. `KeyboardPiano` 去 fixed、改自适应。
3. `RepeatBar`/`ScoreFileBar` 外层 CSS 改填满父。
4. `index.vue` 三个组件移入 slot。
5. i18n 四语 Tab 文案。
6. 回归：抽屉收起→谱面满屏；展开→三 Tab 可切、反复记号能加/清、文件能存/开、键盘能弹且不挡谱面；播放栏不受影响；StaffPaper 不被遮（抽屉非模态、宽度可控）。

## 验收

- 首屏：只看到谱面 + 播放栏 + 左缘把手；RepeatBar/ScoreFileBar/KeyboardPiano 不再独立浮在画布上。
- 点把手：左侧抽屉滑出，三 Tab 切换正常，各功能与改前一致。
- 抽屉展开时谱面仍可见、可点编辑（非模态）。
- 键盘在抽屉内不溢出、能弹奏。
- 收起后画布无残留。

## 风险

- **KeyboardPiano 自适应**：原 fixed 底部宽度固定，改抽屉内宽度变化，键宽/音域可能需调整；最差允许横向滚动。
- **抽屉覆盖 StaffPaper**：若用 overlay（绝对定位）会盖住部分谱面；若需"推"谱面缩窄，要改 `.root` 布局为 flex（StaffPaper `flex:1` + 抽屉 `flex:0 0 22rem`）。推荐 overlay 先行（改动小），推式作增强。
- **slot vs 内联**：slot 解耦但 RepeatBar 等可能依赖外部 `useScore` 单例（已确认是单例），迁入抽屉不影响状态。
- **抽屉宽度**：50%→22rem，窄屏（<800px）可能太挤；加 `max-width: 80vw`。
- **模态→非模态**：`<dialog>` 的 `showModal` 有原生遮罩/ESC 关闭；改 `<aside>` 要自己处理 ESC、焦点陷阱（可接受，工具栏不必严格 a11y 焦点陷阱）。
