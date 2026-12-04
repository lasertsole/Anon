# 发行版 UI 阻断修复 — 排期

桌面发行版 `anon-score.exe` 的两个 UI 阻断 bug,按"影响面 + 修复成本"排序,下一次打包前必须都修。

| 序 | 类型 | 事项 | 影响面 | 成本 | 计划文件 |
|---|---|---|---|---|---|
| **1** | 阻断 | 分页非首页白屏 | 任意翻页(第 2..14 页)整页空白,谱面视图基本不可用 | 一行 + 一个 computed + 顺手加固 slurPaths `!` | [fix-page-blank.md](fix-page-blank.md) |
| **2** | 阻断 | 导航浮层遮播放按钮 | `/score` 页播放按钮被"编辑器-乐谱-谱文件库"导航盖住,点不到 | 导航从 fixed 改正常流顶条(推荐) / 或下移 | [fix-nav-overlap.md](fix-nav-overlap.md) |
| **3** | 功能 | 系统托盘 + 关闭询问最小化(勾选持久化) + app/托盘/窗口左上角三处图标 | 桌面端体验完整度:托盘后台运行、关闭不误退、品牌图标三端一致 | 中(引 store 插件 + Rust 托盘/关窗拦截 + 前端 modal + 图标核实) | [feature-tray-minimize.md](feature-tray-minimize.md) |
| **4** | 功能 | 编辑器工具收进左侧收缩栏 | `/` 页只留谱面+播放栏,反复/文件/键盘收进左侧抽屉(Tab 切换) | 中(重写 drawer 占位 demo + 三组件迁入 + 键盘去 fixed 自适应) | [feature-drawer-edit-tools.md](feature-drawer-edit-tools.md) |
| **5** | 功能 | 选页器任意页跳转 + 首页按钮 | `/score` 页码文字可点弹下拉跳任意页;`‹` 左侧加 `«` 一键回首页 | 小(一个按钮 + 手写 dropdown 面板,无新依赖) | [feature-page-jump.md](feature-page-jump.md) |

## 排期理由

- **白屏先**:它让整个 `/score` 视图在翻页后失效(影响 13/14 页),比导航遮按钮(影响 1 个按钮)面更广;且修复是确定性的一行,先做风险最低。
- **导航后**:它的推荐方案(通栏顶条)会动 `layouts/default.vue` 和各页顶部布局,回归面比白屏大,放第二步。

## 执行顺序

**阻断修复（先做，1→2）**
1. 修 `fix-page-blank.md`:`ScorePage.vue` 加 `baseY` + 改 `translate`,加固 slurPaths `!`。
2. 回归翻页(用 CDP 复测:任意页系统 BBox.y 落在视口顶)。
3. 修 `fix-nav-overlap.md`:`layouts/default.vue` 导航改正常流顶条;调 `.root`/`.score-view` 高度。
4. 回归三页(`/`、`/score`、`/scores`)顶部布局 + 播放按钮可点。

**功能（阻断修完后做，5→）**
5. 按 `feature-tray-minimize.md`:加 `tauri-plugin-store`、建托盘+菜单、关窗拦截+询问 modal、图标三处(app 核实/托盘 `target_os` 选文件/窗口 `app.windows[0].icon`)。
6. 回归:× 询问→勾记住最小化→托盘显示→清记忆→重启偏好生效;三处图标在 exe/任务栏/托盘/窗口左上角一致。
7. 按 `feature-drawer-edit-tools.md`:重写 `drawer.vue`(非模态 aside+Tab+slot)、KeyboardPiano 去 fixed、RepeatBar/ScoreFileBar 迁入抽屉、index.vue 调 slot。
8. 回归:首屏只谱面+播放栏+左把手;抽屉三 Tab 功能正常、键盘不溢出、谱面可编辑;收起无残留。
9. 按 `feature-page-jump.md`:`score.vue` 加 `«`(+`»`)按钮、页码 span 改可点 dropdown 面板、点外部/ESC 关闭、i18n 四语。
10. 回归:点页码文字弹面板跳任意页、当前页高亮、`«` 回首页、`activeMeasure` 自动翻页不受影响。
11. 重新打包 Tauri,新 `anon-score.exe` 复测阻断修复(1-4)与功能(5-10)。

## 与其它 TODO 的关系

- 1、2 是发行版阻断,优先级最高;3 是同次发布的功能项,排在阻断修复之后。
- 三者都优先于 `code-quality.md` / `design-patterns.md` 里的条目。
- 不在本次顺手做 `code-quality.md` 里 `ScorePage.vue` 的重构(Composite 拆分/stemOf 缓存)——虽然相关,但范围大,单独立项,别和阻断修复混在一起。
