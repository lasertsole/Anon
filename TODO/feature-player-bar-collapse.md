# 计划：PlayerBar 悬浮条可最小化为圆形悬浮钮

**日期**:2026-12-10  **类型**:UX 增强  **位置**:edition `/`(PlayerBar，`position:fixed` 右下)

## 目标

播放按钮所在的悬浮条(PlayerBar)能**最小化成一个圆形悬浮按钮**，节省右下角空间；点开可恢复完整条。圆形钮仍能快速播/停。

## 现状（已核实）

- `app/components/dom/PlayerBar.vue`：`.player-bar` 固定右下(`position:fixed; right:1rem; bottom:1rem`)，含播放/停止钮 + 循环模式 select + BPM 滑块 + 时值 select + 加/减音 + tie。
- 挂载：仅 `app/pages/index.vue:117 <DomPlayerBar />`。
- 已有 `player-bar__mini` class（是加减音小按钮，非整体折叠）；无整体最小化状态。

## 设计

### 双态：展开(条) / 收起(圆钮)

- 加 `collapsed = ref(false)`，localStorage 持久化(`anon:playerCollapsed`)。
- **展开态(当前条)**：右下完整条；条右上加一个**收起按钮**(`«` chevron)→ `collapsed=true`。
- **收起态(圆形钮)**：右下一个**圆形悬浮钮**(直径 ~3rem)，显示 `▶`(停止时)/`⏸`(播放中)反映状态：
  - **单击圆钮 = 切换播放/停止**（主操作，快速访问）。
  - 圆钮边缘一个**小展开把手**(`»` chevron)→ `collapsed=false` 恢复完整条。
  - 播放中圆钮可加轻微脉冲动画（可选）。

### 交互细节
- 圆钮 click → `toggle()`(播/停)；展开把手 click → `collapsed=false`（stopPropagation 避免误触播放）。
- 展开态收起按钮 click → `collapsed=true`。
- 收起态下播放/停止仍由 `useTonePreview`/`useScore` 的 toggle 驱动，圆钮只是触发器 + 状态显示。
- 切页面/卸载：`collapsed` 持久化，重进 edition 保持。

### 样式
- `.player-bar--collapsed`：宽高 ~3rem 圆形、`border-radius:50%`、阴影、`position:fixed; right:1rem; bottom:1rem`(同位置)、蓝底白字(复用 `#1971c2` primary)。
- 展开把手：圆钮右上小 chevron，`position:absolute`。
- 展开态收起按钮：条内右侧小 chevron。

## 改动清单

- `app/components/dom/PlayerBar.vue`：
  - 加 `collapsed` ref + localStorage。
  - 模板：外层 `.player-bar` 切 `--collapsed` class；收起态只渲染圆形钮 + 展开把手；展开态渲染完整条 + 收起按钮。
  - 圆钮 click → `toggle`；展开把手/收起按钮 click → 切 `collapsed`。
  - 样式：`.player-bar--collapsed` 圆形 + 把手。
- i18n：`player.collapse`/`player.expand` title 四语（可选）。

## 执行步骤

1. PlayerBar 加 `collapsed` + 持久化。
2. 模板分两态：收起(圆钮+展开把手) / 展开(条+收起按钮)。
3. 圆钮 click→toggle；把手 click→切 collapsed。
4. 样式：圆形钮 + 把手 + 收起按钮。
5. 回归：收起后右下是圆形▶钮；单击播/停、图标随状态变；点展开把手恢复完整条；条上收起按钮回到圆；刷新保持；播放/编辑/循环模式等功能不受影响。

## 验收

- PlayerBar 可收起为右下圆形悬浮钮(▶/⏸ 反映播放状态)。
- 圆钮单击 = 播/停（快速访问，不必展开）。
- 圆钮展开把手 = 恢复完整条；完整条有收起按钮回到圆。
- 收起态不挡谱面编辑；展开态不与其它浮层(抽屉/谱文件栏)冲突。
- 状态持久化(刷新保持收起/展开)。

## 风险

- **圆钮双意图**：click 既想播/停又想展开会冲突——用分离把手解决(钮心=播停、边缘把手=展开)，别让单击同时触发两者。
- **`position:fixed` 与抽屉/谱文件栏重叠**：右下圆钮可能和 KeyboardPiano(已收进抽屉)或其它浮层重叠；确认右下区域清空(KeyboardPiano 已入抽屉，右下只有 PlayerBar)。
- **keepalive**：edition 页 `definePageMeta({keepalive:true})`，`collapsed` 是组件内 ref，keepalive 保持——符合预期。
- **圆钮与播放逻辑耦合**：确保收起态 `toggle()` 走同一播放路径(钢琴/吉他/贝斯/鼓分派)，不因收起而漏掉 `tabMode` 切换等。
