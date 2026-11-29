tauri2 + nuxt4

## 实现说明

本项目的**反复记号（Repeat Signs）功能由桌面 Sherry 自主实现**，包括：

- `‖: :‖` 段落反复、`1. 2.` 跳房子；
- `D.C.` / `D.S.` 及 `al Fine` / `al Coda`；
- `To Coda` / `𝄌 Coda`、`Fine`；
- 谱面记号渲染、添加/清除交互，以及按记号展开的播放顺序。

实现来源：桌面 Sherry 在真实后端会话中读取代码、制定计划、写入文件并运行构建（session `e3c311c5-c319-42d3-9522-5b8813ed7da0`，2026-11-30）。

助手侧只负责：验证交付结果、Visual/构建回归，以及修复 Sherry 后端自身的续写 bug；**没有代替 Sherry 编写上述功能代码**。

> 注：每谱 BPM 持久化与连音（tie）是此前已有能力，不由本次 Sherry 任务实现。

本项目的**四语界面国际化（en / zh / ja / ko）同样由桌面 Sherry 自主实现**，参考了 Sherry 客户端自身的 i18n 工程范式（session `7aa9a7ac-dd47-4031-bd23-b3b3b4c70173`，2026-11-30）。包括：

- `no_prefix` + `detectBrowserLanguage: false`，URL 不带语言前缀；
- 语言偏好 cookie `i18n_redirected`，刷新后保持；恢复优先级为 cookie > 浏览器语言 > en；
- 四种语言各用自身语言命名，点击即切换；
- 中央四语词条、key parity / 语言正确性 / 静态 key 可解析测试。

助手侧依旧只做验收、构建回归与 Sherry 后端 bug 判断，没有代替 Sherry 编写上述 i18n 功能代码。

本项目的**高保真乐谱显示与演奏（贝多芬《悲怆》Op.13 第三乐章，210 小节完整版）同样由桌面 Sherry 自主实现**（session `734bc412-f273-41d2-b3ee-efca5c54be3b`，2026-11-30），资料拉与分析见另一次会话（session `814d4474-9e6b-42d7-a391-38c49a201f95`）。包括：

- 公开领域乐谱/MIDI 资料与逐项缺口分析：`scores/pathetique-op13-m3/`（`SOURCES.md`、`GAP_ANALYSIS.md`）；
- 新结构化乐谱模型 `Score/Part/Measure/NoteEvent`（有理数时值、和弦、休止、附点、连音、临时记号、双谱表、谱号、tempo map），与旧编辑器模型并存；
- 零依赖 MIDI 导入器（210 小节 / 2375 音 / 最多 5 音和弦 / F1–F6 / ♩=216，并修补 LilyPond 1.6 的 4 类输出伪影）；
- `AudioContext` 前瞻调度播放（多声部和弦、逐 tick 对齐，末端误差 0）、55 个力度记号驱动的 velocity 曲线、击弦衰减/断奏/延音/延长记号的合成钢琴音色；
- 双谱表 SVG 渲染页 `/score`（小节线、调号、拍号、和弦、休止、附点、三连音数字、加线）与 216 BPM 播放。

验收：`pnpm test` 80 用例全绿、`pnpm build` 成功、真实浏览器渲染无控制台错误。助手另做了实听与逐音核对：

- **实听**：用真实音色代码在浏览器中离线渲染前 8 小节为波形——470 个振荡器实际发声、RMS 0.043（非静音）、峰值 0.25、削波/NaN/爆音均为 0；Goertzel 检测各音主频均落在正确基频（误差 <2 Hz）。试听文件：`scores/pathetique-op13-m3/preview-first8bars.wav`。
- **乐谱对原谱**：导入旋律前 8 音 G4–C5–D5–E♭5–F5–D5–E♭5–C5 与 LilyPond 源谱 `\relative` 真值逐音一致；全曲 2391 个符头「音高→谱面拼写→音高」往返 0 失败，界面符头的五线谱位置由同一音高单调映射得到，保证所见即所听；并已把原谱 PDF 第 1 页与 `/score` 界面截图目视对照。

诚实边界：速度与音符时间轴与参考 MIDI 逐 tick 对齐，力度/触键为按谱面记号重建的风格还原；SoundFont 采样、符杠、中途换谱号显示、踏板尚未实现（详见 `scores/pathetique-op13-m3/IMPLEMENTATION_REPORT.md`）。助手侧仍只做验收与 Sherry 后端 bug 判断，没有代替 Sherry 编写上述功能代码。
