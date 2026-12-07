# Phase 2 — 乐器层：多乐器 + 混音器雏形（P2）

## 目标
从"单钢琴"扩到"多乐器合奏"。**DSP 全用 Tone 现成模块，自己只做乐器配置 + 通道/总线 + UI。不碰 Rust。**

## 解锁什么
- 一个工程里同时有钢琴 + 合成器/弦乐等。
- "通道/总线"概念落地，为 P5 真混音器铺路。

## 范围内
- 第二件乐器：用 Tone 合成器（`FMSynth`/`AMSynth`/`PluckSynth`/`NoiseSynth` 等）或第二套采样进 `Sampler`。
- 乐器库定义：Part→instrument 映射 + 乐器配置（音色参数 preset）。
- 通道层：每轨一个 Tone `Channel`（含 `Volume`/`Pan`/`Solo`），sum 到主 `Destination`。
- UI：声部→乐器选择 + 通道音量/声像旋钮（最小）。
- 多力度层采样（`Sampler` 支持按力度映射采样点）。

## 范围外
- 效果器（仍不加，P5）。
- 自动化（通道增益固定，P5）。
- 自研采样回放 DSP（Tone `Sampler` 够，不自己写）。
- 自研合成器（用 Tone 现成的；自定义振荡器/滤波器内部结构留远期）。

## 关键工作项
1. 乐器库数据结构 + preset（Tone 合成器参数集 + 采样集清单）。
2. 第二乐器选型 + 调音（合成器 preset 或找采样资源）。
3. `Engine`（TS 侧）扩 Track 概念：`Track { instrument(Tone节点), channel(Tone Channel), voices }`，主总线 sum。
4. `/score` 给不同声部配不同乐器；混音器雏形视图（推子/声像）。

## 依赖
- P1 的 Tone 接入 + `useTonePlayback`。
- 第二乐器资源（合成器不用采样；若要采样乐器，离线获取是坑，见风险）。

## 出口标准
- 含钢琴 + 第二乐器的双声部工程完整播放，主总线无削波。
- 多力度层切换可听出差异（`Sampler` velocity 映射生效）。
- 通道 Volume/Pan/Solo 实时调有效。
- Tone 合成器 preset 可保存进工程文件。

## 时长
1–1.5 月。Tone 给了 DSP，工作是配置 + UI + 调音。

## 本阶段主要风险
- **采样资源获取**（若选采样乐器）：外网被墙；合成器路线（Tone `FMSynth` 等）无此问题。→ 优先用 Tone 合成器当第二乐器，绕开采样下载。
- Tone `Channel`/`Solo`/总线 routing 的正确性（信号路由接错会静音/爆音）。
- 多乐器同时发声的 CPU：Tone 合成器走原生 Oscillator，几十声部没问题。
