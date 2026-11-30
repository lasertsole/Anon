# Salamander Grand Piano (subset) — 采样音源与授权

这 22 个 mp3 是 **Salamander Grand Piano V3** 的一个小子集（A0, C1, D#1, F#1 … C6，
每 3 个半音一个采样点），供 `app/composables/audio/pianoSamples.ts` 做
AudioBuffer 采样播放。

- **采样**：Alexander Holm, *Salamander Grand Piano V3*
- **授权**：Creative Commons Attribution 3.0 (CC-BY 3.0)
  <https://creativecommons.org/licenses/by/3.0/>
- **本仓库取用的分发副本**：Tone.js 官方示例音频集
  <https://tonejs.github.io/audio/salamander/>（Tone.js 把 Salamander 转成
  适合 Web 的 mp3，文件名即音名，如 `A0.mp3`、`Ds1.mp3` = D♯1）
- **获取日期**：2026-11-30
- **体积**：合计约 1.8 MB（单个 60–180 KB）

按 CC-BY 的要求，任何再分发都必须保留上面的署名与授权说明。

## 为什么只用 22 个点而不是 88 个音

完整的多层采样（每音 3–16 层力度、含踏板噪音）是 500 MB–1 GB 量级，不适合随
应用仓库分发。单层 + 变速（±1.5 个半音）在钢琴上听感损失可接受；力度仍由
`pianoVoice.ts` 的包络曲线控制（采样本身只有一个力度层）。

## 已知限制

- 只有 **一个力度层**：强弱靠增益包络，而不是真实的重/轻击弦音色差异。
- 采样是整段录音，**没有 loop 点**：很长的音（全音符 + 踏板）会在 3–5 秒后
  被 `stop()` 截断，而不是像真钢琴那样持续共鸣。
- 变速会同时改变音色亮度（升调用采样会偏亮、降调偏暗）。
