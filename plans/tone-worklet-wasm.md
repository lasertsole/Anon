# Tone worklet → wasm 候选清单与规则

> 何时把 Tone 的哪个模块换成 wasm 内核。默认**不换**——Tone 大部分模块底下是原生 Web Audio 节点（C++），换 wasm 是倒退。只有少数"真·JS 跑逐样本"的 worklet 处理器，在极限使用下才值得换。

## 规则

1. **底下是原生 Web Audio 节点的，永不换**：`Synth`/`Sampler`/`EQ`/`Compressor`/`Reverb`/`Delay`/`Distortion`/`Channel` 等。换 wasm 跑不过 V8 调原生节点。
2. **只有 AudioWorklet 自定义处理器（JS 逐样本）才候选**：单用、轻用没问题（worklet 线程无主线程 GC）；只有堆叠很多个 / 超长 IR / 超高采样率下因 worklet 内 GC 或 JIT 抖动出爆音，才换。
3. **换的方式是局部替换，不是重写 Tone**：保留 Tone 的图/控制层，只把那个处理器的 `process()` 内核换成 wasm 模块（Tone 的 `ToneAudioWorklet` 支持挂外部 worklet）。
4. **换之前先测**：profile 确认真的是这个处理器的 JS 在卡，不是别的（路由/调度/主线程）。

## 候选清单（核实过源码，这几个是 worklet 实现）

| Tone 模块 | 为什么是 worklet | 何时考虑换 wasm |
|---|---|---|
| `BitCrusher` | 逐样本降采样+量化 | 一条链上堆多个 + 高采样率，出现爆音时 |
| `Freeverb` | 自由混响，逐样本 comb/allpass | 用长 IR + 多实例，CPU/GC 抖动时（或先换成原生 `Reverb`/`JCReverb`，它们走 `ConvolverNode`） |
| `FeedbackCombFilter` | 逐样本反馈延迟 | 作为 `Freeverb` 内部组件，同上；单独用很少 |
| `PitchShift` | 相位声码器，逐样本 | 实时多轨变调时卡顿；否则够用 |

> 注意：`Reverb`/`JCReverb` 走原生 `ConvolverNode`，**不是**候选——优先用它们代替 `Freeverb`，而不是把 `Freeverb` 换 wasm。

## 不是候选的（澄清）

- `ReverseDelay`：虽是 worklet，但用得少；卡了再说。
- 所有 `source/`（Oscillator/Noise/UserMedia）、`component/dynamics/`（Compressor/Limiter/Gate）、`component/filter/`（EQ/Biquad）、`effect/` 里非 worklet 的（Distortion/WaveShaper、Chorus、Phaser、Tremolo、Vibrato 等）：原生节点，不换。
- `signal/` 大部分是原生 `Param`/`AudioParam` 自动化，不换；少数纯数学信号节点若卡再评估。

## 实现路径（真要换时）

1. 在 `rust/anon-native-audio`（P4 起的 Rust crate）里加一个 wasm 子目标，或单独小 crate。
2. 实现 `process(in_ptr, out_ptr, n, params)` 的 C ABI。
3. 编译 wasm32，在 AudioWorklet 里 `WebAssembly.instantiate` 后按块调用（按块跨边界，不逐样本）。
4. Tone 侧用 `ToneAudioWorklet` 挂这个处理器，替换原 `BitCrusher`/`Freeverb` 节点。

触发时机：P5 混音阶段，profile 出 worklet 卡顿，才动。否则永远不动。
