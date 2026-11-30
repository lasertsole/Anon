# Phase 1 — Tone 接管音频层（P1）

## 目标
用 Tone.js 替换 Anon 手写的音频层（`pianoVoice.ts`/`pianoSamples.ts`/`scoreScheduler.ts`/`useScorePlayback.ts`），现有第三乐章工程在 Tone 链路上完整播放。**全程不碰 Rust。**

## 解锁什么
- 甩掉手写音频层（维护负担，且等价于 Tone 子集）。
- 后续所有阶段（乐器/效果/混音/导出）都长在 Tone 上。
- 拿到 Tone 在 Tauri webview 的可用性基线（探路）。

## 现有功能 → Tone 替换映射（已审计，全部可替换）

音频/播放层全换；数据/谱面/导入/力度/反复展开层保留（Tone 不替代，且是 Anon 壁垒）；SVG 渲染保留。

| 现有模块 | 功能 | 处理 | Tone 对应 |
|---|---|---|---|
| `pianoSamples.ts` | Salamander 采样播放（最近点+变速） | **删** | `Sampler`（采样集直接喂） |
| `pianoVoice.ts` | 振荡器合成（5 泛音+噪声+包络+制音/踏板/断奏） | **删**（采样未就绪时用 Tone 合成兜底） | `PolySynth`+`Synth` |
| `scoreScheduler.ts` 的 `ScoreScheduler` 类 | 前瞻调度（lookahead） | **删** | `Transport`+`Part`（Tone 原生调度） |
| `scoreScheduler.ts` 的 `buildPlaybackPlan` | tick→秒/延音线合并/断奏缩短/踏板/装饰音/延长（**纯计算**） | **保留**作转换层 | 输出 PlaybackNote 喂 `Part` |
| `useScorePlayback.ts` | AudioContext/master/sampler 懒加载 | **删** | Tone 自管上下文 + `Destination` |
| `usePianoPlayer.ts` | 编辑器示例旋律 + 按键/音符预览（被 5 个组件用） | **删**（逐个组件改） | `Synth`（单音预览） |
| `dynamics.ts` | 55 力度记号 → velocity 曲线 | **保留** | 输出 velocity 喂 Tone 音符 |
| `repeatNavigation.ts` | 反复记号展开成播放顺序（`buildPlaybackOrder` 已输出扁平序列） | **保留** | Tone `Part` 消费展开后的事件 |
| `scoreModel`/`scoreTimeline`/`midiImporter`/`lyNotation`/`articulations`/`pitchSpelling` | 谱面模型/MIDI 导入/谱号拼写/记号 | **保留**（数据/导入层） | — |
| 离线渲染整曲（上轮做的 OfflineAudioContext→WAV） | 离线导出 | **换** | `OfflineContext` |
| SVG 谱面渲染（`render/`） | 显示 | **保留**（非音频） | — |

结论：**音频层 5 个文件 + `usePianoPlayer` 全部可替换为 Tone；纯计算层（`buildPlaybackPlan`/`dynamics`/`repeatNavigation`）保留作 Tone 的输入源；谱面/导入层原样保留。** 无功能缺口。

## 范围内
- 把 Tone.js 接进 Nuxt（**普通 npm 依赖** `"tone": "^15.5.73"`；目标机器能正常下载）。
- 按上表替换音频层：`Sampler`（采样）+ `PolySynth`/`Synth`（兜底+预览）+ `Transport`/`Part`（调度）。
- `buildPlaybackPlan` 保留：其 PlaybackNote 产物转成 Tone `Part` 事件（时间→秒、力度→velocity、断奏/踏板→Tone 参数）。
- 力度曲线（`dynamics.ts`，保留）→ Tone `velocity`/增益自动化。
- `usePianoPlayer` 的 5 个使用点（`KeyboardPiano`/`Note`/`PlayerBar`/`useScore`/`staffPaper`）改用 Tone `Synth`。
- `/score` 切到 `useTonePlayback`；旧音频层 5 个文件删除。

## 范围外
- 任何新乐器、任何效果器、任何混音器（P2/P5）。
- 原生音频/Rust（P4）。
- MIDI 序列编辑（P3）。
- AudioWorklet 探路：只确认哪些 Tone 效果在 webview 跑不了（记下来给 P5），不在 P1 修。

## 关键工作项
1. 加依赖：`pnpm add tone`（普通 npm 依赖，目标机器可下载）。本地 `D:\selfProj\Tone.js` 源码仅作查阅/打补丁参考，不作 vendored 接入。
2. 写 `useTonePlayback`：`Sampler` 加载 Salamander → `Transport`+`Part` 排 `buildPlaybackPlan` 的音符 → 力度/断奏/踏板映射到 Tone 参数。
3. 写 `useTonePreview`（替代 `usePianoPlayer`）：`Synth` 单音预览，改 5 个使用点。
4. `/score` 切到 `useTonePlayback`；回归：第三乐章 210 小节完整播放（含反复记号展开）。
5. 删除 `pianoVoice.ts`/`pianoSamples.ts`/`useScorePlayback.ts`/`usePianoPlayer.ts`；`scoreScheduler.ts` 仅保留 `buildPlaybackPlan`（删 `ScoreScheduler` 类），或拆成独立 `playbackPlan.ts`。
6. 探路：在 Tauri webview 里跑 `BitCrusher`/`Freeverb` 等 worklet 效果，记录哪些可用（给 P5）。

## 依赖
- `buildPlaybackPlan`（保留）的 PlaybackNote 产物作为 Tone `Part` 输入。
- `dynamics.ts`（保留）的 velocity 曲线。
- `repeatNavigation.ts`（保留）的 `buildPlaybackOrder` 展开序列。
- Salamander 采样（已有 `public/samples/piano/`）。

## 出口标准
- `/score` 用 Tone 完整播放第三乐章（含反复记号），控制台无错，听感与旧 TS 引擎一致（人耳 A/B）。
- 旧音频层 5 个文件已删；`scoreScheduler.ts` 仅留 `buildPlaybackPlan`（或已拆出）；无残留 `new AudioContext()` 引用。
- `usePianoPlayer` 5 个使用点全部改用 Tone，按键/音符预览正常。
- Tone worklet 在 webview 的可用性清单已记录（哪些效果跑不了）。
- 包体积/首响延迟记录在案（作 P1 基线）。

## 时长
1–1.5 月。Vendored 接入 + `Part` 排程转换是主要工作。

## 本阶段主要风险
- **Tone 在 Tauri webview 的 AudioWorklet 支持**：需 COOP/COEP 头才能用 `SharedArrayBuffer`，webview 可能不支持 → `BitCrusher/Freeverb/PitchShift` 等少数效果可能跑不了。P1 只记录，不影响钢琴/采样播放（这些不走 worklet）。P5 再决定替代方案。
- Tone `Part` 的事件精度：足够 sample-accurate？实测 A/B；不够再局部补。
- Vendored Tone 的构建集成（ESM/tree-shake）可能要调 Nuxt 配置。
