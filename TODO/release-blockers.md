# 发行版修复与功能排期

> 2026-12-10 状态校正：第 1–5 项已在 0.1.6 落地并随发行包验证，其原详情计划文档已随旧 `TODO/` 清理消失，不再重生成。第 6–12 项保留为待办或部分完成，详情文档见下表。

| 序    | 类型     | 事项                                           | 状态                                           | 详情                                                                               |
| ----- | -------- | ---------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| ~~1~~ | ~~阻断~~ | ~~分页非首页白屏~~                             | ✅ 已修复（2026-12-07 用户反馈分页正常）       | —                                                                                  |
| ~~2~~ | ~~阻断~~ | ~~导航浮层遮播放按钮~~                         | ✅ 已修复（0.1.6：导航改正常流顶条）           | —                                                                                  |
| ~~3~~ | ~~功能~~ | ~~系统托盘+关闭询问最小化+三处图标~~           | ✅ 已实现（0.1.6）                             | —                                                                                  |
| ~~4~~ | ~~功能~~ | ~~编辑器工具收进左侧收缩栏~~                   | ✅ 已实现（0.1.6）                             | —                                                                                  |
| ~~5~~ | ~~功能~~ | ~~选页器任意页跳转+首页按钮~~                  | ✅ 已实现（0.1.6）                             | —                                                                                  |
| 6     | 功能     | 播放高亮：符干变蓝+同时值高低音齐亮            | ⬜ 待做                                        | [feature-playback-highlight.md](feature-playback-highlight.md)                     |
| 7     | bug+功能 | edition 干净起步+吉他谱播放对齐+谱文件库分 Tab | ⬜ 待做                                        | [feature-edition-score-library.md](feature-edition-score-library.md)               |
| 8     | 功能     | 吉他谱发声：点播放+点音预览                    | ⬜ 部分完成（tab 模型/编辑已落地，播放未实现） | [feature-guitar-playback.md](feature-guitar-playback.md)                           |
| 9     | 功能     | 新增架子鼓+贝斯：谱编辑+示范谱                 | ⬜ 待做                                        | [feature-drum-bass.md](feature-drum-bass.md)                                       |
| 10    | 功能     | 多乐器合成乐队总谱（严格现实规范）             | ⬜ 待做                                        | [feature-band-score.md](feature-band-score.md)                                     |
| 11    | 功能     | 播放模式：单次/从头循环                        | ⬜ 待做                                        | [feature-playback-loop.md](feature-playback-loop.md)                               |
| 12    | 功能     | edition 记谱能力补齐（以悲怆三章为基准）       | ⬜ 部分完成（换谱号/非标准谱号已落地）         | [feature-editor-notation-completeness.md](feature-editor-notation-completeness.md) |

## 历史记录：第 6 项设计摘要

播放时:

- 符干 + 符尾跟高亮变蓝(目前只有符头蓝);**符杠(连音符链接)保持黑**;slur/tie 不变。
- 同一系统(大行)同一进度下,高低音谱表同时发声的音都蓝(目前只亮一个 `currentEventId`)。
- 改动:`useTonePlayback` 报活跃 event id 集合 → `score.vue` `highlighted` 读集合 → `ScorePage` 符干/符尾 stroke 条件蓝、`isHighlighted` 改 Set。
- 详见 [feature-playback-highlight.md](feature-playback-highlight.md)。

## 原始执行顺序（历史记录）

阻断先(2)→ 功能(3 托盘图标、4 抽屉、5 选页器、6 高亮)→ 打包 Tauri 复测。

## 详情文档现状

第 6–12 项的详情计划已补齐；第 1–5 项已随 0.1.6 完成，原详情文档不再重生成。QC 类（`code-quality`/`design-patterns`）仍未重建，按需另立计划。
