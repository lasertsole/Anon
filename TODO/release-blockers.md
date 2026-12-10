# 发行版修复与功能排期

> 2026-12-10 状态校正（已核对代码实际实现）：
> - 第 1–8、11 项：已在 0.1.6 / 后续落地，详情文档已删。
> - 第 6–8、11 项原标"待做/部分完成"是漂移，实测代码已完成（见下表"实际核对"列）。
> - 第 12 项大部分完成，剩三连音/多声部/手动符杠/显式临时记号。
> - 第 9、10、13 项未做。

| 序 | 类型 | 事项 | 状态 | 实际核对（代码） | 详情 |
|---|---|---|---|---|---|
| ~~1~~ | ~~阻断~~ | ~~分页白屏 | ✅ | `ScorePage` translate 已减 baseY | — |
| ~~2~~ | ~~阻断~~ | ~~导航遮播放按钮 | ✅ | 导航改正常流顶条 | — |
| ~~3~~ | ~~功能~~ | ~~托盘+关闭询问+图标 | ✅ | 0.1.6 | — |
| ~~4~~ | ~~功能~~ | ~~编辑器工具收进抽屉 | ✅ | 0.1.6 | — |
| ~~5~~ | ~~功能~~ | ~~选页器跳页+首页按钮 | ✅ | 0.1.6 | — |
| ~~6~~ | ~~功能~~ | ~~播放高亮:符干变蓝+齐亮 | ✅ | `ScorePage` 符干 stroke 条件蓝；`currentEventIds`+`highlighted=slice()` | — |
| ~~7~~ | ~~功能~~ | ~~edition 干净起步+库 Tab | ✅ | 命运之花移入库；`scores.vue` `LIBRARY_TABS` | — |
| ~~8~~ | ~~功能~~ | ~~吉他谱发声 | ✅ | `tabToPreviewEvents`+`useTonePreview` 接通 | — |
| ~~11~~ | ~~功能~~ | ~~播放循环 | ✅ | `loopMode`+`transport.loop`/`loopStart`/`loopEnd` | — |
| 9 | 功能 | 架子鼓+贝斯:谱编辑+示范谱 | 🟡 部分完成 | 鼓模型/网格编辑/合成鼓声/打击谱渲染(layoutScore 已支持 percussion)已落地;**但鼓编辑器是网格不是谱**——见第 14 项修正。贝斯待做 | [feature-drum-bass.md](feature-drum-bass.md) |
| 14 | 修正 | 架子鼓编辑器改正五线谱打击谱(弃网格) | ⬜ 待做 | `EditorDrumScore.vue` 是网格;`scoreLayout` 已支持 percussion 谱号+`drumNotation` 位置,复用即可 | [feature-drum-staff-editor.md](feature-drum-staff-editor.md) ✅ |
| 15 | 功能 | 导航右侧加设置齿轮,语言切换收进去(去悬浮窗) | 三页导航最右齿轮按钮,下拉放语言切换;删 `I18nPanel` 悬浮 | 小(default.vue 加齿轮+下拉 + app.vue 删 I18nPanel + 删组件) | [feature-settings-gear.md](feature-settings-gear.md) ✅ |
| 16 | 功能 | PlayerBar 悬浮条可最小化为圆形悬浮钮 | 右下播放条能收成圆形▶/⏸钮(单击播停)+展开把手恢复完整条;持久化 | 小(PlayerBar 加 collapsed 双态 + 圆钮样式) | [feature-player-bar-collapse.md](feature-player-bar-collapse.md) ✅ |
| 10 | 功能 | 多乐器合成乐队总谱(现实规范) | ⬜ 待做 | 未实现 | [feature-band-score.md](feature-band-score.md) |
| 12 | 功能 | edition 记谱补齐 | 🟡 大部分完成 | 已落地:和弦/休止/附点/倚音/演奏法/slur/力度/谱号变更/拍号调号。**剩:三连音/多声部/手动符杠/显式临时记号** | [feature-editor-notation-completeness.md](feature-editor-notation-completeness.md)（gap 表已部分过时，按"剩"为准） |
| 13 | 功能 | MIDI 导入/导出(面向用户) | ⬜ 待做 | importMidi 有、无 UI；exportMidi 无 | [feature-midi-import-export.md](feature-midi-import-export.md) |

## 待办执行顺序

1. **第 12 项收尾**：补三连音/多声部/手动符杠/显式临时记号（最小剩余，先清）。
2. **第 13 项**：MIDI 导出编码器 + 导入/导出 UI（独立、无强依赖）。
3. **第 9 项**：架子鼓+贝斯（贝斯复用 pitched，鼓新建 DrumScore+合成鼓声）。
4. **第 10 项**：乐队总谱（依赖第 9 项）。

## 详情文档现状

- 已完成项（1–8、11）详情文档已删除。
- 第 9/10/12/13 项详情保留；第 12 项 gap 表已部分过时，以本表"剩"为准。
- 长期路线图（`README.md`/`architecture.md`/`phase-*`/`risks-and-cuts`/`tone-worklet-wasm`）独立保留，与本排期不冲突。
- QC 类（`code-quality`/`design-patterns`）仍未重建，按需另立。
