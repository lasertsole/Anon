# Phase 4 — 音频录制：Rust 在此进入（P4）

## 目标
能录真乐器/人声、能低延迟监听。这是**整个时间线最吃经验、最容易卡死**的阶段，也是 Rust 第一次（也是唯一一次）出场。判据性原型在 P3 末就做。

## 解锁什么
- 音频轨（不只是 MIDI 轨）。
- 实时录音 + 低延迟监听。
- MIDI + 音频混合工程——"工作站"名副其实。

## 范围内
- Tauri 原生音频后端：`cpal` 接 WASAPI/CoreAudio/ALSA。
- 录音：单/双轨线性录音，punch in/out，写 WAV。
- 低延迟监听：输入→输出直通（可选软件监听效果）。
- 波形显示 + 音频片段在时间线上的排布。
- 录音进 Tone 时间线：录完的音频片段作为 Tone `Player`/`ToneAudioBufferSource` 接回混音。
- `src-tauri/Cargo.toml` 引独立 crate `rust/anon-native-audio`（`path` 引用）。

## 范围外
- 多轨同时录（先单/双轨）。
- 环绕声。
- 音频片段精细编辑（切片/淡入淡出）：先能录、能放、能拖位置；编辑留 P6。
- 纯网页录音的 <10ms 监听（浏览器无解；网页端用 Tone `UserMedia`/`Recorder`，延迟较高，仅作备选）。

## 关键工作项
1. **判据原型（P3 末做）**：Tauri + cpal 在 Windows 上能否 <15ms 直通不爆音。**不通，本阶段方案重估。**
2. 原生音频线程 ↔ 主进程的环形缓冲（无锁 SPSC）；Tauri 命令桥（`invoke` + 事件）。
3. 录音引擎：指定设备/采样率/缓冲，写 WAV。
4. 音频轨数据结构 + 录完接回 Tone `Player` 播放。
5. 波形渲染（峰值缓存，别逐样本画）。

## 依赖
- P3 的 Project/时间线结构。
- `cpal`（首次引第三方依赖；需内网 registry 探测到，或离线备 tarball，见 risks-and-cuts R2）。

## 出口标准
- Windows 上接 USB 声卡，监听延迟 <15ms、持续不爆音。
- 能录一轨人声、回放（Tone `Player`）、与 MIDI 轨同时播放。
- punch in/out 可用。
- 录音期间无 dropouts（缓冲统计零丢帧）。

## 时长
3–5 月。Windows 驱动/缓冲调优是变量，单人可能耗掉 1–2 月。

## 本阶段主要风险
- **原生低延迟是 DAW 工程最吃经验的部分**（WASAPI 独占/共享、缓冲、驱动稳定性）。→ 必须在 P3 末做最小探路判据。不通则降级"只做离线渲染 + 网页 Tone 录音（延迟较高）"，工作站定位收窄。
- 首次引第三方依赖（cpal）：离线拉取风险，提前内网探测。
- 原生音频线程与 Tone（webview 内）的桥：录音数据从 Rust 进 Tauri 命令→webview→Tone `Player`，路径长，注意同步与延迟。
