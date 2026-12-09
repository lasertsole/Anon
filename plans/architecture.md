# 架构方案（Tone-first 版）

> 本文件定调：音频层用 Tone.js，Rust 只在原生低延迟录音处出现。它取代早期"先建 Rust DSP core"的思路。

## 0. 为什么改（与旧 Rust-core 版的区别）

旧版（已废弃）想"先把 `pianoVoice.ts` 整个移植成 Rust DSP core，再 AudioWorklet 接入"。核实 Tone.js 后改方向，原因：

1. **Tone 是 TS ≠ DSP 是 TS。** 实测：Tone 的 `Reverb`→原生 `ConvolverNode`、`Compressor`→原生 `DynamicsCompressorNode`、`Synth`→原生 `OscillatorNode`+`Gain`、`Sampler`→原生 `AudioBufferSourceNode`。逐采样数学是 **Chromium C++** 在跑，TS 只是搭线+调参。把这部分 Rust 化是**负收益**（wasm 跑不过 V8 调原生节点）。
2. Tone.js v15 现成覆盖：合成器（FM/AM/Pluck/Metal/Membrane/Noise）、采样器、效果器（EQ/混响/压缩/延迟/失真/合唱/相位/移频/比特粉碎）、混音器通道条、Transport 排程、OfflineContext 离线渲染、Recorder、UserMedia 麦克风、分析器（Meter/FFT/Waveform）。**自研 DSP 的活基本没了。**
3. Tone.js 以**普通 npm 依赖**接入（`"tone": "^15.5.73"`，目标机器可下载）。本地 `D:\selfProj\Tone.js` 完整源码仅作查阅/打补丁参考。注:当前开发沙箱机外网被墙、装不上 tone,属本地环境问题,不影响项目设定;如需在该沙箱内动手,临时用 vendored 构建产物作本地替代。

Rust 仍然不可替代的地方只有两处：① **原生低延迟录音/监听（<10ms）**——浏览器 Web Audio 够不着；② **WSOLA 变速不变调**——Tone 没有。这两处是 Rust 的全部承重面。

## 1. "Tone 是 TS"到底哪里是 TS、哪里是 C++

| Tone 模块                                             | 热路径谁在跑                           | Rust 化价值                                                                |
| ----------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| Synth/FMSynth/PolySynth/Sampler                       | 原生 Oscillator/Gain/AudioBufferSource | 无（已是 C++）                                                             |
| EQ/Filter/Compressor/Limiter                          | 原生 BiquadFilter/DynamicsCompressor   | 无                                                                         |
| Reverb(JC/Feedback)                                   | 原生 ConvolverNode（IR 离线生成）      | 无                                                                         |
| Delay/PingPong/Distortion                             | 原生 DelayNode/WaveShaper              | 无                                                                         |
| Mixer(Channel/Pan/Solo/Split)                         | 原生 Gain/Panner                       | 无                                                                         |
| Transport/Clock/Part/Sequence                         | 排程逻辑（非音频线程）                 | 无                                                                         |
| Recorder/OfflineContext/UserMedia                     | 原生 MediaStream/离线渲染              | 无                                                                         |
| **BitCrusher/Freeverb/FeedbackCombFilter/PitchShift** | **AudioWorklet（JS 逐样本）**          | **极限使用下可换 wasm（见 [tone-worklet-wasm.md](tone-worklet-wasm.md)）** |

规则：**Web Audio 有原生节点的事，不在 Rust 里重造。** 只有"原生节点没有"且"用到极限"的几个 worklet 处理器，日后局部换 wasm 内核。

## 2. 推荐目标架构（分层）

```
┌──────────────────────────────────────────────────────────────┐
│  UI / 谱面渲染 / 钢琴卷帘 / 混音器视图 / i18n   → TS + Vue     │
├──────────────────────────────────────────────────────────────┤
│  工程层 / MIDI 真值 / 文件格式 / undo          → TS           │
│    Score 是 Project 的一种视图（P3 定死）                     │
├──────────────────────────────────────────────────────────────┤
│  音频层：乐器/效果/混音/排程/离线渲染           → Tone.js      │
│    底下是 Web Audio 原生节点（Chromium C++）                  │
├──────────────────────────────────────────────────────────────┤
│  原生低延迟录音/监听（P4 起）                   → Rust（cpal） │
│    仅桌面端；网页端录音仍走 Tone UserMedia（延迟较高）        │
│    + WSOLA 拉伸（P6，可选 Rust 或 JS worklet）                │
└──────────────────────────────────────────────────────────────┘
```

设计原则：

1. **Anon 自己只写产品层 + 谱面引擎**：UI、钢琴卷帘、混音器视图、工程文件、undo、MIDI→谱面双向同步。这些是壁垒，TS。
2. **音频 DSP 交 Tone**：不重写合成器/效果器/混音器。用 Tone 的 API 搭图、调参、自动化。
3. **Rust 只在原生音频边界**：P4 的 cpal 录音/监听 + P6 的 WSOLA（若选 Rust 实现）。通过 `src-tauri/Cargo.toml` 引 `path` 的独立 crate。
4. **MIDI 是单一真值**：P3 定死"Project=MIDI+配置，Score 是视图"。谱面 ↔ Tone Transport 都从同一 MIDI 派生。

## 3. Anon 现有音频层怎么处理

P1 前的音频层：手写的 `pianoVoice.ts`（振荡器合成）、`pianoSamples.ts`（Salamander 采样）、`scoreScheduler.ts`（前瞻调度 + `buildPlaybackPlan` 纯计算）、`useScorePlayback.ts`（播放入口）、`usePianoPlayer.ts`（编辑器/按键预览，被 5 个组件用）。

已执行的决策：**P1 用 Tone 替换音频层，保留纯计算/数据层**（已落地并通过验收；完整映射表与逐条证据见 [PHASE1_TONE_REPORT.md](../PHASE1_TONE_REPORT.md)，原计划文档 `phase-1-tone.md` 已完成并删除）。理由：

- `pianoVoice.ts` 等价于 Tone `Synth`+`PolySynth` 子集，没壁垒 → 删。
- `pianoSamples.ts` 等价于 Tone `Sampler` → 删。
- `scoreScheduler.ts` 的 `ScoreScheduler` 类（前瞻调度）等价于 Tone `Transport`+`Part` → 删；但 **`buildPlaybackPlan`（tick→秒/延音线/断奏/踏板/装饰音，纯计算）保留**，作 Tone `Part` 的输入源。
- `useScorePlayback.ts` → Tone 自管上下文 + `Destination` → 删。
- `usePianoPlayer.ts` → Tone `Synth` 单音预览 → 删（改 5 个使用点）。
- 保留：`scoreModel`/`scoreTimeline`/`midiImporter`/`lyNotation`/`articulations`/`pitchSpelling`（谱面/导入层）、`dynamics.ts`（力度曲线）、`repeatNavigation.ts`（反复展开，已输出扁平序列）——这些是数据层，Tone 不替代，且是壁垒。

替换路径已验证：第三乐章工程在新 Tone 链路上完整播放，实测数据见 [PHASE1_TONE_REPORT.md](../PHASE1_TONE_REPORT.md)（P1 出口标准）。

## 4. Rust 原生音频 core 蓝图（仅 P4/P6 用，不再是全量 DSP）

> 旧版 §4 的"Rust DSP core（piano/engine/fx/...）"已废弃。这里只保留 P4/P6 真需要的窄面。

范围：一个独立 crate `rust/anon-native-audio/`，只做两件事：

1. **原生音频 I/O（P4）**：`cpal` 接 WASAPI/CoreAudio/ALSA；输入→环形缓冲→输出（监听直通）；录音写 WAV。无锁 SPSC 环形缓冲接 Tauri 命令。
2. **WSOLA 时间拉伸（P6，可选）**：若决定用 Rust 实现"变速不变调"，放这里；否则用 JS worklet 实现，此模块不做。

对外通过 Tauri 命令（`invoke`）暴露：`start_monitoring(device, buffer)`、`stop`、`record(file)`、`get_levels()`。音频线程在 Rust 侧，UI 通过事件/命令拿状态。

约束：首次引第三方依赖（`cpal`），需先在内网 registry 探测到，或离线备 tarball（见 risks-and-cuts R2）。零依赖原则在音频核心上让步，但**不为核心 DSP 引依赖**（因为核心 DSP 交给 Tone 了）。

## 5. 触发条件（Rust 何时才真上）

- **P4 原生录音**：判据性原型在 P3 末做（Tauri+cpal 在 Windows <15ms 直通不爆音）。通过才进 P4；不通过则降级为"网页 Tone 录音（延迟较高）+ 离线渲染"，工作站定位收窄。
- **P6 WSOLA**：只在需要"变速不变调"时做；可先 JS worklet，性能不够再 Rust。
- 其余阶段（P1/P2/P3/P5/P7）**全程不碰 Rust**。

## 6. 风险与诚实边界

- **Tone 依赖风险**：Tone 是外部库，版本/维护/bug 受制于人；但本地有完整源码可 fork 修。比"自研全部 DSP"风险低。
- **Tone 在 Tauri webview 的可用性**：webview 跑 Web Audio 没问题；但 `AudioWorklet` 需 `SharedArrayBuffer`→COOP/COEP 头，Tauri webview 可能不支持——影响 `BitCrusher/Freeverb/PitchShift` 等少数效果。P1 先探路。
- **原生低延迟仍是硬门槛**：Tone 不帮你跨过 P4 判据。
- **不是录音级复刻**：与旧版一致，力度/触键是谱面记号重建的风格还原。
- **插件宿主不做**：同旧版。
