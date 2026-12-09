# 发行版修复与功能排期

> ⚠️ 2026-12-07:Anon 代码更新时 `TODO/` 被清,此前各详情计划文档(`code-quality.md`/`design-patterns.md`/`fix-nav-overlap.md`/`feature-tray-minimize.md`/`feature-drawer-edit-tools.md`/`feature-page-jump.md`)全部丢失,仅 `feature-playback-highlight.md`(刚写)幸存。下表带 ⬜ 的详情需按记忆重生成,要哪个跟我说。

| 序 | 类型 | 事项 | 状态 | 详情 |
|---|---|---|---|---|
| ~~1~~ | ~~阻断~~ | ~~分页非首页白屏 | ✅ 已修复(用户反馈分页正常,2026-12-07) | — |
| 2 | 阻断 | 导航浮层遮播放按钮 | ⬜ 待修 | 详情已丢,待重生成(`layouts/default.vue` 导航 fixed→正常流顶条) |
| 3 | 功能 | 系统托盘+关闭询问最小化+三处图标 | ⬜ 待做 | 详情已丢,待重生成 |
| 4 | 功能 | 编辑器工具收进左侧收缩栏 | ⬜ 待做 | 详情已丢,待重生成 |
| 5 | 功能 | 选页器任意页跳转+首页按钮 | ⬜ 待做 | 详情已丢,待重生成 |
| 6 | 功能 | 播放高亮:符干变蓝+同时值高低音齐亮 | ⬜ 待做 | [feature-playback-highlight.md](feature-playback-highlight.md) ✅ |
| 7 | bug+功能 | edition 干净起步+吉他谱播放对齐+谱文件库分 Tab | ⬜ 待做 | [feature-edition-score-library.md](feature-edition-score-library.md)（第1点已拆到第8项先做） |
| 8 | 功能 | 吉他谱发声:点播放+点音预览 | ⬜ 待做(先做,最小自包含) | [feature-guitar-playback.md](feature-guitar-playback.md) ✅ |
| 9 | 功能 | 新增架子鼓+贝斯:谱编辑+示范谱 | 4 乐器扩展(模型/编辑器/播放/库 Tab/示范曲);贝斯复用 pitched,鼓新建 DrumScore+合成鼓声 | [feature-drum-bass.md](feature-drum-bass.md) ✅（分阶段A贝斯→B鼓→C库4Tab） |
| 10 | 功能 | 多乐器合成乐队总谱(严格现实规范) | 聚合 piano/guitar/bass/drum 成总谱:乐器顺序/移调/括号/打击谱/小节对齐全循现实惯例 | [feature-band-score.md](feature-band-score.md) ✅（依赖第9项,分4阶段） |
| 11 | 功能 | 播放模式:单次/从头循环 | 播放按钮右加下拉:once 播完停、loop 从头循环;持久化 | 小(Tone transport.loop 原生 + 两处 select + i18n) | [feature-playback-loop.md](feature-playback-loop.md) ✅ |
| 12 | 功能 | edition 记谱能力补齐(以悲怆三章为基准) | ScoreNote 单音5档 vs NoteEvent 全套:和弦/休止/三连音/附点/倚音/演奏法/slur/力度/谱号变更/多声部/拍号调号 全缺 | 大(统一到 Score 模型 + 逐项编辑 UI,分4阶段) | [feature-editor-notation-completeness.md](feature-editor-notation-completeness.md) ✅ |

## 本轮(第 6 项)摘要

播放时:
- 符干 + 符尾跟高亮变蓝(目前只有符头蓝);**符杠(连音符链接)保持黑**;slur/tie 不变。
- 同一系统(大行)同一进度下,高低音谱表同时发声的音都蓝(目前只亮一个 `currentEventId`)。
- 改动:`useTonePlayback` 报活跃 event id 集合 → `score.vue` `highlighted` 读集合 → `ScorePage` 符干/符尾 stroke 条件蓝、`isHighlighted` 改 Set。
- 详见 [feature-playback-highlight.md](feature-playback-highlight.md)。

## 执行顺序

阻断先(2)→ 功能(3 托盘图标、4 抽屉、5 选页器、6 高亮)→ 打包 Tauri 复测。

## 要重生成哪些详情?

按优先级我建议:先重生成 **2(导航遮按钮,阻断,详情短)** 和 **6 已有**;3/4/5 视你需要再重生成。QC 类(`code-quality`/`design-patterns`)是大块审查,重生成成本高,建议确认还要再叫我做。
