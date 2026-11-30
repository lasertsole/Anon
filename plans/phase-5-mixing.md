# Phase 5 — 混音：Tone 效果链 + 混音器 + 自动化（P5）

## 目标
能混音、能出像样的成品。**效果器/混音器 DSP 全用 Tone 现成模块（底下是原生 Web Audio 节点），自己只做路由 + 自动化 + UI。不碰 Rust。**

## 解锁什么
- 专业级混音能力（足以交付成品）。
- 自动化——DAW 基本能力。

## 范围内
- 通道条：每轨串行效果链插槽，挂 Tone 效果节点。
- 效果器（全部 Tone 现成）：
  - EQ：Tone `EQ3`/`BiquadFilter`（原生）。
  - 压缩：Tone `Compressor`/`Limiter`/`MultibandCompressor`（原生）。
  - 混响：Tone `Reverb`/`JCReverb`/`Freeverb`（原生 `ConvolverNode`；Freeverb 走 worklet，看 P1 探路清单）。
  - 延迟：Tone `FeedbackDelay`/`PingPongDelay`（原生）。
  - 进阶（按需）：`Distortion`/`Chorus`/`Phaser`/`Tremolo`/`BitCrusher`（最后一个走 worklet，看清单）。
- 混音器：通道→总线→主输出，发送轨（send）用 Tone `Channel`/`Solo`/`CrossFade`。
- 自动化：参数包络（时间线折线/曲线），播放时由 Tone `Param` 自动化或 `Signal` 模块驱动。
- 混音器 UI（推子、旋钮、效果链面板、自动化轨道视图）。

## 范围外
- 插件宿主（VST3/AU/LV2）：**不做**，见 risks-and-cuts。
- 母带套件：给个 `Limiter` 收尾即可。
- 自研效果器 DSP（Tone 够，不写）。
- 自动化录制（实时推子录）：先画，P6 再加。

## 关键工作项
1. 通道条数据结构：`ChannelStrip { input, fxChain: Tone节点[], fader, pan, sends }` → 主总线。
2. 效果器 preset 系统（参数可存进工程）。
3. 自动化：`AutomationLane { paramId, points }`，转成 Tone `Param` 的 `setValueAtTime`/`linearRampToValueAtTime`/`exponentialRampToValueAtTime` 序列。
4. 混音器视图 + 自动化轨道视图（信息架构定好，四个主视图：谱面/钢琴卷帘/混音器/自动化）。
5. 处理 P1 清单里 webview 跑不了的 worklet 效果：用原生替代（如 `Reverb` 代替 `Freeverb`）或跳过。

## 依赖
- P2 的 Track/Channel。
- P1 的 worklet 可用性清单。

## 出口标准
- 一个含 MIDI + 音频轨的工程，加 EQ/压缩/混响/延迟后听感显著改善、无削波/爆音。
- 发送轨混响工作正常（多轨共用一个混响 send）。
- 自动化：音量/参数包络随播放正确生效。
- 实时调参无爆音（Tone `Param` 平滑过渡）。

## 时长
1.5–2.5 月。Tone 给了 DSP，工作是路由 + 自动化时序 + UI。

## 本阶段主要风险
- **自动化与音频线程同步**：参数要在 block 边界安全更新；Tone `Param` 自动化是原生支持的，比自写安全，但要注意不要在播放中乱设。
- **UI 复杂度**：四个主视图，信息架构早定。
- worklet 效果在 webview 跑不了：用原生替代方案兜底（P1 清单已预警）。
