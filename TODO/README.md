# Anon 长期计划（Tone-first 版）

本目录是 Anon 从"谱面播放器"演进到"谱面驱动的音乐工作站"的长期路线。
**音频层用 Tone.js（TS，跑在 Web Audio 上），Rust 收窄到原生低延迟录音 + 可选拉伸。** 这是与早期"先建 Rust DSP core"版的根本区别（见 [architecture.md](architecture.md) §0 为什么改）。

## 定位（先读这条）

**不做通用 DAW**。做**"谱面驱动的音乐工作站"**：看谱 → 多乐器演奏 → 录音 → 混音 → 导出。
谱面引擎是 Anon 已有的壁垒；音频 DSP 交给 Tone.js（它底下是 Chromium 原生 Web Audio，不是 TS 跑 DSP——见 architecture.md §1），自己只写产品层 + 原生录音。

## 总时间线（假设 1–2 人、接近全职、带 AI 辅助）

| 阶段 | 文档                                             | 解锁                                          | 时长       |
| ---- | ------------------------------------------------ | --------------------------------------------- | ---------- |
| P2   | [phase-2-instruments.md](phase-2-instruments.md) | 多乐器（Tone 合成器/采样器）+ 混音器雏形      | 1–1.5 月   |
| P3   | [phase-3-sequencer.md](phase-3-sequencer.md)     | MIDI 序列编辑——**跨进工作站**                 | 3–4 月     |
| P4   | [phase-4-recording.md](phase-4-recording.md)     | **Rust 在此进入**：原生低延迟录音（判据）     | 3–5 月     |
| P5   | [phase-5-mixing.md](phase-5-mixing.md)           | Tone 效果链 + 混音器 + 自动化                 | 1.5–2.5 月 |
| P6   | [phase-6-export.md](phase-6-export.md)           | Tone 离线导出 + WSOLA 拉伸（唯一自研 DSP）    | 1.5–2.5 月 |
| P7   | [phase-7-polish.md](phase-7-polish.md)           | 工程化成熟 + 发布                             | 持续       |
| —    | [architecture.md](architecture.md)               | 分层架构 + Rust 收窄理由 + 原生音频 core 蓝图 | —          |
| —    | [tone-worklet-wasm.md](tone-worklet-wasm.md)     | 哪几个 Tone worklet 日后可换 wasm + 规则      | —          |
| —    | [risks-and-cuts.md](risks-and-cuts.md)           | 风险登记 + 范围裁剪 + 关键路径                | —          |

> P1（Tone 接管音频层）已执行完毕，计划文档 `phase-1-tone.md` 已删除；实施与验收证据见 [PHASE1_TONE_REPORT.md](../PHASE1_TONE_REPORT.md)。

**里程碑**：

- **可用 MVP 工作站**（P1–P4：写谱→多乐器→录一轨→放）：~7–11 月。
- **能出成品的混音工作站**（P5–P6）：~10–14 月。
- **敢和成熟产品正面对比**：2–3 年，取决于 P7 持续投入。

> 对比旧版（Rust-first）：Tone 省掉了"自研合成器/采样器/效果器/混音器 DSP"那 ~4–6 个月，集中在 P2/P5/P6。但 P3（MIDI→谱面）和 P4（原生低延迟）两个硬骨头不变，所以不是砍半，是省三分之一左右。

## 怎么读

每个 `phase-*.md` 用同一模板：**目标 / 解锁什么 / 范围内 / 范围外 / 关键工作项 / 依赖 / 出口标准 / 时长 / 本阶段主要风险**。
`architecture.md` 是分层与"为什么 Tone 而不是 Rust DSP core"的依据，先读。

## 假设

- 团队：1–2 人，接近全职，带 AI 辅助。
- 环境：Tone.js 以**普通 npm 依赖**接入（目标机器可下载）。当前开发沙箱机外网 registry 被墙（见 memory `anon-registry-blocked`），在该机内动手需临时 vendored 构建产物替代——属本地约束，不写入项目设定。
- 技术栈：Nuxt 4 + Tauri 2；音频层 Tone.js（webview 内）；Rust 仅用于 P4 原生音频（cpal），通过 `src-tauri` 引用。
- 不做的事：插件宿主（VST3/AU/LV2）、环绕声、移动端、云协作。

## 决策门（每阶段开始前过一遍）

1. 上一阶段出口标准是否真达标？
2. 本阶段"主要风险"有没有提前做最小原型探路？
3. 有没有更省的砍法？
