# Phase 6 — 导出与成品：Tone 离线渲染 + WSOLA 拉伸（P6）

## 目标
能交付成品：离线导出混音（WAV/MP3/FLAC），音频片段时间拉伸/变调，循环节拍/tempo 自动化。**导出走 Tone `OfflineContext`；WSOLA 是唯一自研 DSP（JS worklet 或 Rust，二选一）。**

## 解锁什么
- "导出一首歌"闭环完成。
- 录的 dry 音频片段能对齐到任意 tempo。

## 范围内
- 离线混音导出：Tone `OfflineContext` 跑完整效果链 → WAV。MP3/FLAC 视编码依赖后加（先 WAV 兜底）。
- 导出参数：采样率（44.1/48/96k）、位深、格式、主总线最终 `Limiter`/增益。
- **WSOLA 时间拉伸（变速不变调）**：Tone 没有，必须自研。两个实现选项：
  - (a) JS AudioWorklet（零依赖，够用即止）；
  - (b) Rust（放进 `rust/anon-native-audio`，若想跨端/原生用）。
  - 先做 (a)；性能不够或 P4 已有 Rust 音频栈则升 (b)。
- 变调：Tone `PitchShift` 已有（worklet，看 P1 清单）；不够再补。
- 循环：音频/MIDI 片段循环节拍点。
- tempo 自动化：工程 tempo 随时间变（Tone `Transport.bpm` 自动化 + MIDI 侧 tick→秒重算）。

## 范围外
- 母带套件（完整响度/频谱分析/多段限制）：给一个 `Limiter` 即可。
- 视频导出、乐谱印刷级排版。

## 关键工作项
1. 离线导出管线：`OfflineContext` 重建整工程（乐器/效果/自动化）→ 渲染 → WAV 编码。
2. WSOLA（若选 JS）：写 AudioWorklet 处理器；质量"无明显 artifact"即可。
3. 音频片段加 `playbackRate`/`pitchShift` 参数，Engine 回放时按片段拉伸。
4. tempo map 扩展（`Transport.bpm` 自动化 + tick 重算）。

## 依赖
- P5 混音器 + 效果链（导出走同一条链）。
- mp3/flac 编码：先只 WAV；引 `lame`/`flac` 依赖前内网探测。

## 出口标准
- 完整工程（MIDI 多乐器 + 音频轨 + 混音/自动化）能导出 WAV，听感与实时播放一致。
- 音频片段能拉伸对齐到不同 tempo（人耳无明显 artifact）。
- tempo 自动化生效（播放/导出都正确变速）。
- 导出速度 ≥ 5× 实时（`OfflineContext` 应快于实时）。

## 时长
1.5–2.5 月。WSOLA 质量调优是变量。

## 本阶段主要风险
- **WSOLA 自研质量**：达不到专业级，但要"无明显 artifact"。→ 先做变速不变调（更简单），变调用 Tone `PitchShift`。
- mp3/flac 编码依赖：离线拉取风险，WAV 兜底。
- `OfflineContext` 重建整工程的正确性：所有节点/自动化都要在离线上下文里重现，漏一个就听感不一致。
- tempo 自动化与 P3 的 tick→秒耦合：改 tempo 要重算所有时间，注意谱面同步。
