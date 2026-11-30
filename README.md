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

第三阶段又由桌面 Sherry 补齐了上述剩余缺口（session `484c2192-103c-474c-926c-1f585d74ff27`、`0e612025-6b38-4619-91aa-ebf1074fc768`，2026-11-30），详见 `scores/pathetique-op13-m3/IMPLEMENTATION_REPORT_P3.md`：

- **换谱号显示（P0）**：从 `.ly` 抽出全部 22 处 `\clef`（右手 5 / 左手 17）落到小节，音符按实际生效谱号定位，左手 m34–37 的荒谬上加线回到谱表内；
- **符杠 beaming**：按拍连杠 577 段（前 8 小节 36 段），组内不再画散落符尾；
- **延音踏板**：连奏乐句 1952 个音获得 ≤0.3 s 延音；
- **等音拼写**：`.ly` 音名覆盖 1460 命中 / 39 音改写（双声部 4 处 `ais` 未进数据，如实说明）；
- **采样音源**：引入 Salamander Grand Piano 22 个采样点（1.8 MB，CC-BY 3.0，授权见 `SOURCES.md` 第 5 节），采样就绪时用真实采样、否则回退合成音色。

助手实听验收：`pnpm test` 117 用例连续两次全绿、`pnpm build` 成功；用真实采样 mp3 + 真实采样器代码在浏览器离线渲染前 8 小节——22 采样全部加载、94 音全部由采样发声、RMS 0.035、峰值 0.245、削波/NaN/爆音均为 0，试听文件 `scores/pathetique-op13-m3/preview-first8bars-sampled.wav`。

诚实边界：速度与音符时间轴与参考 MIDI 逐 tick 对齐；力度/触键是按谱面记号重建的风格还原，采样音源是单层采样 + 变速，不是录音级复刻；完整 `.ly` 音高导入器未做（0%，详见 P3 报告第 7 节）。助手侧仍只做验收与 Sherry 后端 bug 判断，没有代替 Sherry 编写上述功能代码。

本项目的**谱文件保存 / 文件点击恢复同样由桌面 Sherry 自主实现**（session `09395353-5b38-4544-81b3-2748965cf8c0`，2026-11-30），详见 `SCORE_FILES_REPORT.md`。包括：

- 版本化 `.anon.json` 谱文件格式：`format: anon-score`、`version: 1`，支持 `editor` / `concert` 两种谱；带严格校验，坏文件不会崩溃；
- 内置谱文件库：`/scores` 页面，清单在 `public/scores/index.json`，点击卡片即可恢复；
- 完整《悲怆》Op.13 III 已落盘为 `public/scores/pathetique-op13-m3.anon.json`（210 小节 / 2375 音 / ♩=216 / 69 力度记号 / 22 换谱号），点击后在 `/score?file=...` 恢复双谱表、力度与演奏；
- 示例编辑器谱文件：`public/scores/sample-melody.anon.json`（8 音 / 120 BPM）；
- 编辑器页可“保存谱文件 / 打开谱文件”，乐谱页可“保存当前谱文件”；可由 `node scripts/build-score-file.mjs` 复现生成内置谱文件。

验收：`pnpm test` 148/148、`pnpm build` 成功；真实浏览器验证先把本地谱改成 1 音 / 299 BPM，点内置文件后恢复为 8 音 / 120 BPM，导出再导入仍为 8 音 / 120 BPM；完整谱文件恢复后显示 210 小节 / ♩=216，无控制台错误。截图见桌面 `sherry实测截图/` 下 `60-score-file-library.png`、`61-editor-restored-from-file.png`、`62-concert-restored-from-file.png`、`63-editor-file-restore-verified.png`、`64-editor-local-file-import.png`。助手侧仍只做验收、截图与 Sherry bug 判断，没有代替 Sherry 编写上述功能代码。

本项目的 **Phase 1「Tone.js 接管音频层」同样由桌面 Sherry 自主实现**（session `e1eab6a8-453e-4355-8ac1-78b77c089505`，2026-11-30），完整报告见 **`PHASE1_TONE_REPORT.md`**。包括：

- 手写音频层（`pianoVoice.ts` / `pianoSamples.ts` / `useScorePlayback.ts` / `usePianoPlayer.ts` / `scoreScheduler.ts` 的前瞻调度类）全部删除，改用 Tone.js `^15.5.73`（普通 npm 依赖）；
- 播放链路 `buildPlaybackPlan()`（纯计算，保留）→ Tone `Part` + `Transport` → `Sampler`（Salamander 22 采样，缺音自动变调）→ `Volume` → Destination；采样未就绪时用 `PolySynth` 兜底；
- 力度 / 断奏 / 踏板 / 延长记号映射到 Tone 触发参数（`velocityToGain` / `playbackDamperSec`，与旧引擎同曲线）；
- 编辑器键盘、谱面点击、示例旋律预览改用 `useTonePreview`（Tone `Synth`），5 个使用点全部切换，反复记号仍由 `buildPlaybackOrder()` 展开；
- `/tone-probe` 诊断页记录 Tone worklet 效果在 WebKitGTK / Chromium 的可用性（给 P5），并在真实 WebKitGTK 里按原速跑完整 210 小节；
- `buildPlaybackPlan` / `dynamics` / `repeatNavigation` / 谱面渲染 / 谱文件保存恢复全部保留，P1 全程未改 Rust。

验收（本 session 实测）：`pnpm test` 153/153、`pnpm build` 成功；WebKitGTK 2.52（Tauri Linux 实际引擎）与 Chromium 153 均无控制台错误，worklet 效果全部可用；包体积与首响基线见报告。
