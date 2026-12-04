# 计划：系统托盘 + 关闭时询问最小化（勾选持久化）

**日期**:2026-12-04  **类型**:新功能  **平台**:Tauri 桌面端(首发 Windows,兼顾 macOS/Linux)

## 目标

1. 应用有**系统托盘图标**：右键/点击可"显示窗口"和"退出"。
2. 点窗口关闭按钮(×)时，**弹出询问**："最小化到托盘而不是退出吗？"，带一个"记住选择"勾选框。
3. 勾选"记住"后，下次点 × 直接按记住的偏好执行（最小化或退出），不再问。
4. 偏好**持久化**，重启后仍然生效；并能在某处（托盘菜单或设置）清除记忆重新询问。

## 现状（已核实）

- `src-tauri/Cargo.toml`：`tauri = "=2.7.0"`（稳定版，非 RC）、`tauri-plugin-log = "=2.6.0"`。无 tray/store 相关。
- `src-tauri/tauri.conf.json`：单窗口 `main`，1280×800，`csp:null`，`bundle.targets=["appimage"]`（Windows 实际出 nsis/msi 由 Tauri 自动处理）。
- `src-tauri/capabilities/default.json`：只有 `core:default`，窗口 `main`。无 tray/store 权限。
- `src-tauri/src/lib.rs`：`tauri::Builder::default().setup(...).run(...)`，仅 debug 装 log 插件，无窗口事件处理、无托盘。
- 前端：Nuxt 4，无关闭确认 modal，无托盘相关前端代码。

## 设计

### 偏好模型（持久化）

单一 key `closePref`，取值：
- `"ask"`（默认，未记住）
- `"minimize"`（记住=最小化）
- `"exit"`（记住=退出）

存到 `tauri-plugin-store`（JSON 落在 app data 目录）。前端只读展示当前偏好（可选）；Rust 侧在关闭事件里读。

### 关闭流程

```
用户点 ×
  → Tauri WindowEvent::CloseRequested (Rust)
  → api.prevent_close()   // 先阻止默认关闭
  → 读 store closePref
     ├─ "minimize" → window.hide()（最小化到托盘）
     ├─ "exit"     → app.exit(0)（真退出）
     └─ "ask"      → emit "close-requested" 给前端
        → 前端弹 modal："最小化到托盘？[√记住选择] [最小化] [退出] [取消]"
        → 用户选 → emit 回 Rust("minimize"|"exit"|"cancel", remember:bool)
           ├─ "cancel" → 不动（窗口保持）
           ├─ "minimize" → window.hide()；若 remember → store.closePref="minimize"
           └─ "exit"     → app.exit(0)；若 remember → store.closePref="exit"
```

### 托盘

- `TrayIconBuilder`：图标用 `icons/icon.ico`（已有，含多尺寸），tooltip "Anon Score"。
- 菜单（`Menu`）：
  - "显示窗口" → `window.show()` + `window.set_focus()`。
  - "退出" → `app.exit(0)`（真退出，不问）。
- 托盘左键单击（Windows）→ 切换显示/隐藏；右键 → 菜单。
- "清除关闭记忆"菜单项 → `store.closePref="ask"`（让下次再问）。

### 前端 modal

Nuxt 组件 `app/components/dom/CloseConfirmModal.vue`：
- 文案走 i18n（`tray.minimizePrompt` / `tray.remember` / `tray.minimize` / `tray.exit` / `tray.cancel`），四语补全。
- 复选框"记住选择"。
- 监听 `listen('close-requested')` 显示；选择后 `emit('close-answer', {action, remember})` 回 Rust。
- 仅在桌面端生效（`process.client` + Tauri 环境检测）。

## 图标（app / 托盘 / 窗口左上角，三处都要）

现状核实：`src-tauri/icons/` 资源齐全（`icon.png` 49KB、`icon.ico` 37KB 含多尺寸、`icon.icns` 277KB、Windows `Square*Logo.png` 全套、`32x32.png`/`128x128.png`/`128x128@2x.png`）。`tauri.conf.json` 的 `bundle.icon` 已配 5 项 app 图标。**缺口：窗口左上角图标未配**（`app.windows[0]` 无 `icon` 字段，当前是 OS/Tauri 默认图标）。

| # | 位置 | 现状 | 处理 |
|---|---|---|---|
| **A** | **App 图标**（exe/安装包） | `bundle.icon` 已配 `icons/32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.icns`、`icon.ico` | 核实这些是**最终品牌图标**而非 Tauri 默认占位（看 `icon.png` 内容）；若是占位则替换全套。Windows 用 `icon.ico`（含 16/32/48/256），macOS 用 `icon.icns`，Linux 用 `128x128.png`。无需改配置，只换资源 |
| **B** | **托盘图标** | 计划用 `icons/icon.ico` | `TrayIconBuilder` 加载 `icons/icon.ico`（.ico 含 16×16/32×32，托盘首选小尺寸）；macOS 用 `icons/icon.png`（template icon，`set_template(true)` 适配深浅色菜单栏）；Linux 用 `icons/32x32.png`。代码里按 `target_os` 选文件 |
| **C** | **窗口左上角图标** | **未配**（`app.windows[0]` 无 `icon`） | 两种方式二选一：①配置式——`tauri.conf.json` 的 `app.windows[0]` 加 `"icon": "icons/32x32.png"`（Windows 任务栏+标题栏图标）；②代码式——`setup` 里 `window.set_icon(Icon::from_path(...))`。推荐①（声明式，三端一致） |

### 图标资源要求

- 确认 `icon.ico` 内含 **16×16** 尺寸（托盘小图标用）；若无，用 `tauri icon` 命令从一张 1024×1024 母图重新生成全套（含 .ico 多尺寸、.icns、Square*Logo）。
- 母图建议 1024×1024 PNG（透明底），用 `pnpm tauri icon path/to/source.png` 一次生成所有平台所需尺寸到 `src-tauri/icons/`。
- macOS 托盘需 **template 图标**（单色透明，适配深浅色）——若现有 icon 是彩色的，macOS 托盘要么另做单色版，要么不用 `set_template`（彩色托盘图标在浅色菜单栏上可能不协调）。Windows/Linux 无此问题。

## 改动清单

### Rust 侧
- `Cargo.toml`：加 `tauri-plugin-store = "2"`（版本对齐 tauri 2.7）。
- `capabilities/default.json`：加 `core:window:allow-hide`、`core:window:allow-show`、`core:window:allow-set-focus`、`core:window:allow-close`、`store:default`、`core:tray:default`（具体权限名按 Tauri 2.7 实际清单核）。
- `src/lib.rs`：
  - `.plugin(tauri_plugin_store::Builder::default().build())`。
  - `setup` 里建托盘（`TrayIconBuilder::with_id("main")` + `Menu` + 图标按 `target_os` 选 `icon.ico`/`icon.png` + `on_tray_icon_event` 处理点击 + `on_menu_event` 处理"显示/退出/清记忆"）；macOS 托盘图标 `set_template(true)`（若做了单色版）。
  - `.on_window_event` 处理 `WindowEvent::CloseRequested`：`api.prevent_close()` → 读 store → 按上面流程分派（minimize / exit / emit 给前端）。
  - 注册 `#[tauri::command]` `set_close_pref` / `get_close_pref`（前端可查/改偏好）。
  - 监听前端 `close-answer` 事件执行 minimize/exit + 按 remember 写 store。

### 前端侧
- `app/components/dom/CloseConfirmModal.vue`：modal + i18n + 事件桥。
- `app/layouts/default.vue` 或 `app/app.vue`：挂载该 modal（全局，桌面端 only）。
- `app/composables/useTauri.ts`（若无）：封装 `isTauri()` + `listen`/`emit` + store 读写。
- i18n 四语词条。

### 配置 / 资源
- `tauri.conf.json`：`app.windows[0]` 加 `"icon": "icons/32x32.png"`（窗口左上角+任务栏图标，三端一致）。托盘走代码建（更灵活），不在此声明。
- 图标资源：核实 `icon.ico` 含 16×16；若否，用 `pnpm tauri icon <1024×1024 源图>` 重新生成全套（含 .ico 多尺寸/.icns/Square*Logo）。核实现有 `icons/*` 是品牌图标而非 Tauri 默认占位。
- `capabilities/default.json`：补 tray/store/window 权限（见上）。

## 依赖与离线风险

- `tauri-plugin-store` 是新增第三方 crate。本沙箱外网被墙、内网 registry 未必缓存该包。**目标机器**（能下载）装没问题；沙箱内构建需先内网 registry 探测 `tauri-plugin-store`，或离线备 tarball。这与 `TODO/risks-and-cuts.md` R2 一致。
- tray 是 Tauri core，不引额外 crate。

## 平台差异

- **Windows**：托盘在系统托盘区，左键切换显示是惯例。首选目标，无障碍。
- **macOS**：托盘是菜单栏图标，`window.hide()` 行为一致；关闭按钮默认是最小化到 Dock（macOS 习惯），本功能可与 Dock 行为并存或覆盖——需决定。建议 macOS 上"× 询问"仍生效（覆盖默认），保持跨端一致。
- **Linux**：依赖桌面环境是否有托盘支持（GNOME 需扩展）。无托盘环境退化为"关闭即询问，无托盘显示入口"——菜单"显示窗口"不可用，但关闭询问仍有效。

## 执行步骤

1. 加 `tauri-plugin-store` 依赖；capabilities 补权限；`lib.rs` 注册 store 插件。
2. `lib.rs` 建托盘 + 菜单 + 事件处理（显示/退出/清记忆）。
3. `lib.rs` `on_window_event` 处理 CloseRequested：prevent_close → 读 pref → 分派（minimize/exit/emit）。
4. 前端 `CloseConfirmModal.vue` + i18n + 事件桥；挂到全局布局。
5. 回归：× 询问 → 选最小化（勾记住）→ 窗口隐藏、托盘在 → 再点 × 直接隐藏（不再问）→ 托盘"显示"恢复 → 托盘"清记忆" → 再 × 又问 → 选退出（勾记住）→ 真退出 → 重启 × 直接退出。
6. 跨页/播放期间关闭：modal 不干扰播放状态（关闭是独立流程）。
7. 打包新 `anon-score.exe` 复测。

## 验收

- 点 ×：默认弹询问 modal，带"记住选择"勾选框。
- 勾"记住"+最小化：窗口隐藏到托盘，托盘图标可见；再点 × 不弹、直接隐藏。
- 托盘"显示窗口"：恢复并聚焦；"退出"：真退出；"清除关闭记忆"：下次 × 又问。
- 重启应用：记住的偏好仍生效（store 持久化）。
- 三端（至少 Windows）一致；macOS/Linux 记录差异。

## 风险

- **`tauri-plugin-store` 离线获取**（沙箱构建）：见上"依赖与离线风险"。
- **modal 与播放/编辑状态交互**：关闭询问时若正在播放，应先暂停或允许后台继续——建议询问时不自动停播放，最小化后播放继续（托盘图标可反映正在播放）。
- **托盘图标资源**：`icons/icon.ico` 已有，但小尺寸托盘需要 16×16/32×32；现有 `icons/32x32.png` 可用，确认 Tauri 能加载。
- **macOS 关闭语义冲突**：macOS 的 × 默认不退出（minimize 到 Dock）；本功能覆盖后行为变化，需文档说明。
- **prevent_close 后的窗口隐藏 vs 退出**：确保 `window.hide()` 不触发再次 CloseRequested（循环）；`app.exit(0)` 干净退出。
- **权限名**：Tauri 2.7 的 tray/store 权限标识以实际 `gen/schemas` 为准，别照抄旧版。
