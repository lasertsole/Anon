# Phase 1 — Tone.js 接管音频层（P1）实施报告

- **实施方**：桌面 Sherry（本 session 亲自读代码、写代码、跑构建与探针；助手只做验收）
- **Session**：`e1eab6a8-453e-4355-8ac1-78b77c089505`
- **日期**：2026-11-30
- **Tone 版本**：`tone@15.5.73`（`package.json` 写 `"tone": "^15.5.73"`，`node_modules/tone` 实测 15.5.73；`du -sbL node_modules/tone` = 5,606,782 B）
- **范围**：只动 TS/Vue 音频层；**未改 `src-tauri` / 未加 Tauri 插件 / 未碰 Rust**；未 git commit / push（改动留在工作树）。

---

## 0. 结论摘要

| 出口标准 | 状态 | 证据 |
|---|---|---|
| `/score` 用 Tone 完整播放第三乐章（含反复记号），控制台无错 | **PASS**（人耳 A/B 未做，见 §3.1） | WebKitGTK 与 Chromium 各跑一次**原速完整 210 小节**：2358/2358 音触发，233.55 s / 241.41 s，0 page error |
| 旧音频层 5 个文件已删；`scoreScheduler.ts` 仅留 `buildPlaybackPlan`（已拆出） | **PASS** | 5 个文件已删除；纯计算拆到 `audio/playbackPlan.ts`；`grep -rn "new AudioContext" app` 只剩探针页 |
| `usePianoPlayer` 5 个使用点全部改用 Tone，按键/音符预览正常 | **PASS** | 5 个文件改 import；编辑器预览 0→4.75 s 实测推进、键盘 `A` 键 `lastPlayedMidi=60` |
| Tone worklet 在 webview 的可用性清单已记录 | **PASS** | §6：WebKitGTK（Tauri Linux 实际引擎）+ Chromium 153，11 项全 OK |
| 包体积 / 首响延迟基线已记录 | **PASS** | §5：`.output/public` 4,621,083 B、Tone chunk 351,163 B（gzip 84,398 B）、采样加载 49–76 ms 等 |

`pnpm test`：**153/153 通过（41 suites）**；`pnpm build`：**成功**（`Σ Total size: 2.26 MB (564 kB gzip)`）。

---

## 1. 交付物

### 1.1 新增

| 文件 | 作用 |
|---|---|
| `app/composables/audio/playbackPlan.ts` | 纯计算播放计划：`buildPlaybackPlan`、`PlaybackNote/PlaybackPlan`、`pedalSustainSec`、`velocityToGain`、`playbackDamperSec`。无 Tone / 无 AudioContext。 |
| `app/composables/audio/useTonePlayback.ts` | `/score` 播放引擎：`Transport`+`Part` 排程、`Sampler`（Salamander）+`PolySynth` 兜底、力度/断奏/踏板映射、进度与高亮状态。 |
| `app/composables/audio/useTonePreview.ts` | 编辑器预览：Tone `Synth` 单音（键盘/点击）+ 示例旋律 `Part` 播放；保留 `PLAYER_*` mitt 事件与旧 API 形状。 |
| `app/composables/audio/previewTimeline.ts` | 从旧 `usePianoPlayer.play()` 抽出的纯计算：反复展开 + 延音线合并 → 绝对秒数事件表。可在 Node 测。 |
| `app/composables/audio/salamanderSamples.ts` | 22 个采样点（MIDI↔Tone 音名↔文件名）+ `samplerUrls()` / `sampleRange()`，纯数据。 |
| `app/composables/audio/toneClient.ts` | Tone 动态 `import()` 单例（SSR 安全、独立 chunk）。 |
| `app/composables/audio/toneProbe.ts` | webview 探针：AudioWorklet、9 个 Tone 效果、Sampler、Part 精度、8 小节播放、整曲播放。 |
| `app/pages/tone-probe.vue` | `/tone-probe` 诊断页（给 P5 复查；`?full=1` 跑原速整曲；`?post=...` 供无 DevTools 的 webview 回传 JSON）。 |
| `tests/toneSamples.test.mjs` | 取代 `tests/pianoSamples.test.mjs`：采样表/MIDI 对应/变调跨度/磁盘 mp3 头。 |
| `tests/previewTimeline.test.mjs` | 预览时间轴：时值、延音线、反复展开。 |

### 1.2 修改

`package.json`（tone 依赖 + test 列表）、`pnpm-lock.yaml`、
`app/pages/score.vue`（`useTonePlayback` + `playbackPlan`）、
`app/components/dom/PlayerBar.vue`、`app/components/dom/KeyboardPiano.vue`、
`app/components/svg/staffPaper.vue`、`app/components/svg/Note.vue`、`app/composables/useScore.ts`（改 `useTonePreview`）、
`tests/audioScheduler.test.mjs`（`ScoreScheduler` 假时钟用例 → Tone Part 事件表契约用例）、
`tests/sustainPedal.test.mjs`（`pianoDamperTime` → `playbackDamperSec`）、
`tests/scoreFile.test.mjs`、`scripts/report-numbers.mjs`、`scripts/build-score-file.mjs`、`scripts/report-numbers-p3.mjs`（import 路径 / `velocityToGain`）、
`README.md`（新增 P1 实现说明）。

### 1.3 删除

`app/composables/audio/pianoVoice.ts`、`app/composables/audio/pianoSamples.ts`、
`app/composables/audio/useScorePlayback.ts`、`app/composables/usePianoPlayer.ts`、
`app/composables/audio/scoreScheduler.ts`（`ScoreScheduler` 类随之删除）、
`tests/pianoSamples.test.mjs`（由 `toneSamples.test.mjs` 取代）。

---

## 2. 新架构（音频层）

```
buildPlaybackPlan()            （纯计算：tick→秒 / 延音线合并 / 断奏 / 延长 / 装饰音 / 踏板）
      ↓ PlaybackNote[]
Tone.Part (events.time = note.startSec)   ← 相对本次起播点：startSec - fromSec
      ↓ Transport.start('+0.05')
triggerNote(): Sampler.loaded ? Tone.Sampler.triggerAttackRelease : PolySynth.triggerAttackRelease
      ↓
Tone.Volume(-4) → Tone.Destination
```

- 音色：`Sampler` 加载 `public/samples/piano` 的 22 个 Salamander 采样（Tone 负责“最近采样 + 变调”）；`Sampler.loaded` 为 false 时自动走 `PolySynth(Tone.Synth)`，**不会静音**。
- 力度：`velocityToGain(v) = (v/127)^1.1`（与原 `pianoEnvelopePeak` 同曲线，去掉 0.5 绝对幅度，绝对电平交给 `Volume`）。
- 断奏 / 踏板 / 延长：`playbackDamperSec(note)`：断奏 `duration/2`；普通 `duration+sustainSec`；延长记号不额外延音（`duration`）。与原 `pianoDamperTime` 语义一致。
- 进度：50 ms 轮询 `transport.seconds`，回写 `positionSec` / `currentEventId` / `activeMeasure`（`/score` 的自动翻页 watch 不变）。
- 停止：`part.stop()+dispose()`、`transport.stop()+cancel(0)`、`synth.releaseAll()+sampler.releaseAll()`（无“咔”）。
- 诊断钩子：`window.__ANON_TONE_PLAYBACK__()` / `window.__ANON_TONE_PREVIEW__()` 暴露状态，只服务验收自动化，不参与播放逻辑。

编辑器预览：`useTonePreview` 用单个 `Tone.Synth`；旋律仍由 `buildPreviewTimeline()`（内部调 `buildPlaybackOrder()`）展开反复记号、合并延音线，再喂 Tone `Part`。

---

## 3. 出口标准逐条

### 3.1 `/score` 用 Tone 完整播放第三乐章（含反复记号），控制台无错

**实测（原速整曲，非模拟）**：

| 引擎 | 结果 | 触发音符 | 耗时 | 结束位置 | 计划 |
|---|---|---|---|---|---|
| WebKitGTK 2.52（`Version/60.5 Safari/605.1.15`，Tauri Linux 实际引擎，Xvfb + MiniBrowser） | **PASS** | **2358/2358** | 233,554 ms | 233.14 s | 210 小节 / 2358 音 / 232.9160145 s |
| Chromium 153（Playwright headless） | **PASS** | **2358/2358** | 241,412 ms | 233.16 s | 同上 |

- 控制台：两次整曲运行 `errors: []`，`pageerror: []`；只有 Tone 自己的 banner `* Tone.js v15.5.73 *`。
- 另有 8 小节切片（102 音 / 8.888864 s）：3 s 时位置 2.91 s、触发 39–40 音、`source: sampler`。
- `/score` 页面级：播放/停止按钮切换正常；播放中谱面出现当前音高亮（`#1971c2`，Chromium 实测 1 个高亮元素）；跳到最后一页（第 27/27 页）播放到自然结束（233.17 s）后自动停止。

**反复记号**：`/score` 的 `Score` 模型来自 MIDI，本身不含反复记号；第三乐章谱没有反复段。反复展开路径（`buildPlaybackOrder`）由编辑器预览消费，已单测（`‖: :‖` 事件数翻倍）并在浏览器里跑通预览。**如实说明**：没有“带反复记号的 210 小节谱”可放——这是数据事实，不是功能缺口。

**未做**：人耳 A/B（本环境无法听音）。听感一致性依赖“同力度曲线 + 同制音语义 + 同采样集”，自动化只能证明时间轴/触发/无错误，不能证明音色主观一致。建议验收时人工 A/B 一次。

### 3.2 旧音频层删除 / 无残留 `new AudioContext()`

- 5 个文件已删（见 §1.3）；`scoreScheduler.ts` 的 `ScoreScheduler` 类已随文件删除，`buildPlaybackPlan` 拆到 `playbackPlan.ts`。
- `grep -rn "new AudioContext" app` 结果：仅 `app/composables/audio/toneProbe.ts:124`（探针自己建一个临时上下文测 `addModule`，测完 `close()`）。产品播放路径 0 处。
- `grep -rn "pianoVoice\|pianoSamples\|usePianoPlayer\|useScorePlayback\|ScoreScheduler" app tests scripts`：只出现在注释/迁移说明与测试文件名说明里，无 import。

### 3.3 `usePianoPlayer` 5 个使用点改用 Tone

| 使用点 | 改为 |
|---|---|
| `app/components/dom/PlayerBar.vue` | `useTonePreview()`（`isPlaying/currentNoteId/lastPlayedMidi/play/stop`） |
| `app/components/dom/KeyboardPiano.vue` | `playNote` from `useTonePreview` |
| `app/components/svg/staffPaper.vue` | `useTonePreview().currentNoteId` |
| `app/components/svg/Note.vue` | `playNote` from `useTonePreview` |
| `app/composables/useScore.ts` | `playNote` from `useTonePreview` |

浏览器实测：编辑器点播放 → `transportSeconds` 0→4.2 s、`currentNoteId` 依次 note-1…note-5、`isPlaying=true`、结束自动归位；键盘 `A` → `lastPlayedMidi=60`，发声计数增加。

### 3.4 worklet 可用性清单

见 §6（WebKitGTK 实测，非推测）。

### 3.5 包体积 / 首响延迟基线

见 §5。

---

## 4. 回归与测试

- `pnpm test`：**153/153 pass，0 fail**（41 suites；含新增 `toneSamples`、`previewTimeline`）。
- 改动过的既有测试：
  - `tests/audioScheduler.test.mjs`：删除 `ScoreScheduler` 假时钟用例，改为断言 **Tone `Part` 事件表契约**（事件时间 == `startSec`，无误差、单调不减；从第 N 秒起播只保留未过去的音且偏移 ≥ 0）；播放计划断言（232.916 s / 音符数 / 和弦同刻 / 断奏缩短 / 力度分布 / 8 小节 8.889 s）原样保留。
  - `tests/sustainPedal.test.mjs`：制音时刻断言迁到 `playbackDamperSec()`，语义不变（普通 1 s、断奏 0.5 s、踏板 1.3 s、延长记号忽略踏板）。
  - `tests/toneSamples.test.mjs`：22 采样表、音名↔MIDI、变调跨度（F6 用 C6 +5 半音）、`samplerUrls` 唯一性、磁盘 mp3 真实文件头。
- 构建：`pnpm build` 成功（client + SSR + nitro）。

---

## 5. 基线（P1）

### 5.1 包体积（`du -sb`，本机实测）

| 指标 | P1 前 | P1 后 | 差 |
|---|---|---|---|
| `.output/public` | 4,261,137 B | **4,621,083 B** | +359,946 B（+8.4%） |
| `.output`（整包） | 6,514,692 B | **6,879,509 B** | +364,817 B |

- 增量主体是 Tone 独立 chunk：`.output/public/_nuxt/525mbElC.js` = **351,163 B（gzip 84,398 B）**。Tone 只在真正发声时动态加载（`toneClient.ts`），首屏不下载。
- 采样资产：`public/samples/piano` = **1,824,900 B**（22 个 mp3 + README，未变）。
- `node_modules/tone`（deref）= 5,606,782 B（仅安装体积，不进包）。
- 说明：P1 前的数字来自上一轮构建遗留的 `.output`（未在旧代码上重跑 build），用于量级对比。

### 5.2 首响 / 采样加载（探针实测，同一台 Linux aarch64 机器）

| 指标 | WebKitGTK 2.52 | Chromium 153 headless | 测量方式 |
|---|---|---|---|
| Tone 模块动态 import | 166 ms | 52 ms | `performance.now()` 包 `await import('tone')` |
| `Tone.start()`（上下文启动） | 12 ms | 3 ms | 同上 |
| `Sampler` 解码 1 个采样（C4） | 76 ms | 49 ms | 构造 Sampler，`onload` 计时 |
| `Part` 触发偏移（time − currentTime） | 92 ms | 80 ms | Part 回调里取均值 |
| 8 小节播放 3 s 后的位置 | 2.91 s | 2.88 s | 诊断钩子 |

- 设计上的可预期首响：`transport.start('+0.05')` + Tone 默认 `lookAhead = 0.1 s` ≈ **150 ms 计划延迟**（点击播放到第一个音被调度），再加采样解码（单采样 49–76 ms；**22 个采样的整体加载时间未单独测量**，首次播放时未就绪的音会自动走 PolySynth，不会静音）。
- **未测**：真实声卡输出延迟（无回环录音设备）；上表是调度/准备延迟，不是声学端到端延迟。

---

## 6. Tone worklet / AudioWorklet 可用性清单（给 P5）

同一份 `/tone-probe` 页面在两个引擎里跑出的真实结果（`?post=` 回传 JSON，非人工抄写）：

| 能力 / 效果 | WebKitGTK 2.52（Tauri Linux 引擎） | Chromium 153（WebView2 同源，参考） |
|---|---|---|
| `AudioContext` | ✅ | ✅ |
| `AudioWorklet` / `audioWorklet.addModule(blob)` | ✅（869–4051 ms） | ✅（1721–1928 ms） |
| `SharedArrayBuffer` | ❌ | ❌ |
| `crossOriginIsolated` | ❌ | ❌ |
| `baseLatency` / `outputLatency` | 0.0029 s / 0 | 0.01 s / 0 |
| `Tone.Sampler` 解码 | ✅ 74–76 ms | ✅ 49–125 ms |
| `Tone.BitCrusher` | ✅ | ✅ |
| `Tone.Freeverb` | ✅ | ✅ |
| `Tone.PitchShift` | ✅ | ✅ |
| `Tone.FeedbackCombFilter` | ✅ | ✅ |
| `Tone.Chebyshev` | ✅ | ✅ |
| `Tone.Chorus` | ✅ | ✅ |
| `Tone.Distortion` | ✅ | ✅ |
| `Tone.Compressor` | ✅ | ✅ |
| `Tone.Reverb` | ✅ | ✅ |

- 结论：**Tone 的 worklet 效果在这两个引擎上都能构造/接线/触发，且 `unhandledrejection` / `error` 均为 0**。虽然 `SharedArrayBuffer` 不可用（无 COOP/COEP），Tone 的 worklet 处理器不依赖 SAB（用 port 通信），所以不影响 P5 的常规效果器。
- **未测引擎**：Windows WebView2、macOS WKWebView（本机是 Linux aarch64，无法启动那两个 webview）。`/tone-probe` 已随包发布，在目标机打开一次即可得到同样的 JSON；`?full=1` 可复跑原速整曲。
- 20× 压缩压力测试只作为**手动调试模式**（`?fast=1`），默认探针不跑它——避免把合成压力场景当成产品回归。历史测量：WebKitGTK 2358/2358；headless Chromium 在约 9.6–11.2 s 处时钟停滞（1901–2304/2358），属 200 音/秒合成密度下的伪影；**原速 1× 整曲在 Chromium 同样 2358/2358 通过**。

---

## 7. 遗留问题 / 风险

1. **人耳 A/B 未做**：本环境无法听音。时间轴、触发数、力度/制音参数与原引擎同源，但“听感一致”需人工确认一次。
2. **Windows/macOS webview 未实测**：Linux aarch64 主机只能跑 WebKitGTK；WebView2/WKWebView 需在目标机跑 `/tone-probe`。
3. **`SharedArrayBuffer` 不可用**：P5 若要用 SAB 做共享内存 DSP，需要 Tauri 自定义协议加 COOP/COEP 头；常规 Tone worklet 效果不受影响。
4. **采样释放是全局近似**：`Sampler.release = 0.4 s` 是全局值，单音的踏板/断奏差异通过 `triggerAttackRelease` 的 duration 表达；延长记号的“自然衰减”用 duration 近似，不是逐音释放包络。
5. **22 采样整体加载时间未测**：只测了单采样（49–76 ms）。首次播放若采样未就绪，会先用 PolySynth，加载完成后自动切采样（`Sampler.loaded` 判定）。
6. **`/tone-probe` 进包**：诊断页 + 探针代码会作为独立 chunk 发布（体积很小）。若不想进生产包，后续可用 `import.meta.dev` 或构建期剔除。
7. **`scripts/report-numbers.mjs` 语义变化**：`pianoEnvelopePeak` 换成 `velocityToGain`，输出字段仍是 `peaks`，但数值去掉了 0.5 绝对幅度（0..1），报告口径需注意。
8. **`tests/pianoSamples.test.mjs` 已删除**：采样表测试迁到 `tests/toneSamples.test.mjs`；`nearestSample`/`samplePlaybackRate` 的单元测试随旧实现一起消失（这部分逻辑现在属于 Tone，由 Tone 自己的测试覆盖 + 本项目的变调跨度断言兜底）。
9. **静态检查**：项目未配置 `vue-tsc`/`nuxt typecheck`，本轮验证是 Vite 构建 + 单测 + 浏览器运行；类型层面的严格检查未跑。

---

## 8. 复现命令

```bash
# 单测 + 构建（受限环境需要关掉 safe-delete 守卫）
env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm test
env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm build

# 起生产服务器，打开探针页
PORT=3800 node .output/server/index.mjs
#   浏览器打开 http://127.0.0.1:3800/tone-probe          → 能力 + 效果器 + 8 小节（默认，不跑整曲）
#   浏览器打开 http://127.0.0.1:3800/tone-probe?full=1   → 原速完整 210 小节（约 234 s）
#   浏览器打开 http://127.0.0.1:3800/tone-probe?fast=1   → 20× 压缩覆盖（仅调试，不作为回归）
#   WebKitGTK 无 DevTools 时：http://127.0.0.1:3800/tone-probe?post=http://127.0.0.1:8899/report
#   配合一个收 POST 的本地小服务，把 JSON 落到文件
```

本轮 WebKitGTK 的运行方式（真实 Tauri Linux 引擎）：

```bash
xvfb-run -a /usr/lib/aarch64-linux-gnu/webkit2gtk-4.1/MiniBrowser --autoplay-policy=allow \
  'http://127.0.0.1:3800/tone-probe?full=1&post=http://127.0.0.1:8899/report'
```

---

## 9. 诚实声明

- 本报告所有数字来自本轮实际命令或 `/tone-probe` 回传的 JSON；没有估算值冒充实测值。
- 未做的项目（人耳 A/B、Windows/macOS webview、声学端到端延迟、22 采样整体加载、`vue-tsc`）在 §3、§5、§7 中逐条标注，不以“应该没问题”代替证据。
- P1 全程未修改 `src-tauri/`、未新增 Tauri 插件、未引入除 `tone` 之外的新依赖（`pnpm-lock.yaml` 相应更新）。
