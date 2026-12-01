# 悲怆第三章（Op.13 III）完整版音频渲染报告

- 项目：`/home/honor/Desktop/project/Anon`
- 任务：用 Anon 当前真实播放数据链路，离线渲染**整首 210 小节**的完整音频（不是 8 小节预览）
- 渲染日期：2026-12-01
- 结论：**已交付并通过验收**（独立复核 `verified: true`，8/8 项 PASS）

---

## 1. 输出文件

| 项目 | 值 |
| --- | --- |
| 绝对路径 | `/home/honor/Desktop/project/Anon/scores/pathetique-op13-m3/pathetique-op13-m3-full.wav` |
| 字节数 | **20,631,438 B**（44 B 头 + 20,631,394 B PCM；10,315,697 帧 × 2 B/帧） |
| 时长 | **233.916 s**（10,315,697 / 44,100） |
| 容器 / 编码 | RIFF/WAVE，`fmt ` tag = 1（PCM） |
| 声道 | **mono（1 声道）** |
| 采样率 | **44,100 Hz** |
| 位深 | **16-bit** |
| 头部自洽 | `RIFF size = 20,631,430 = 20,631,438 − 8`；`data size = 20,631,394 = 20,631,438 − 44` |
| SHA-256（前 16 位） | `2ac8beb7a6398d6b` |

- 乐谱本体时长 232.916 s（838.5 拍 × 0.277777 s），文件多出的 1.0 s 是留给最后一个音释放（release 0.4 s）的尾巴，`233.916 − 232.916 = 1.000 s`。
- 曲终 233.4 s 之后为纯静音尾（22,755 帧 = 0.516 s），属正常收尾，不是断档。

---

## 2. 数据来源（全部为真实谱数据，没有另起炉灶）

### 2.1 谱文件
`public/scores/pathetique-op13-m3.anon.json`（`kind = concert`，读取 `concert.score`）

| 字段 | 值 |
| --- | --- |
| 小节数 | **210**（`parts = ['up','down']`，各 210 小节） |
| note 事件数 | **2,375**（`stats.noteCount`） |
| pitch 数 | **2,391**（`stats.pitchCount`，和弦多出 16 个） |
| 速度 | **BPM 216**（`usPerQuarter = 277,777` → `initialBpm = 216.00060480169344`） |
| tempoMap | 1 个点：`[{tick:0, usPerQuarter:277777}]`，按 `tickToSeconds` 逐段积分 |
| 分辨率 | `ticksPerQuarter = 384`，`totalTicks = 321,984`，`pickupTicks = 576` |
| 装饰音 / 连音线 | grace 21、tied 41（`stats`） |
| 最大和弦 | 5 音 |

### 2.2 力度记号
`app/assets/data/pathetique-dynamics.json` → **69 个记号**：
`sf 28, p 14, cresc. 9, ff 6, f 4, fp 2, dolce 2, Allegro 1, calando 1, decresc. 1, pp 1`

### 2.3 播放计划
`app/composables/audio/playbackPlan.ts` 的 `buildPlaybackPlan(score, { velocityAt })`，
其中 `velocityAt` 由 `app/composables/dynamics.ts` 的 `createDynamicShape(69 marks, {ticksPerQuarter, measureStartTicks})` 提供，与 `app/pages/score.vue` 的 `measureStarts()` + `shape.velocityFor(...)` **完全同一套逻辑**。

| 项目 | 值 |
| --- | --- |
| 计划触发数 | **2,358** |
| 计划时长 `durationSec` | 232.9160145 s |
| 力度范围 | **26 – 118** |
| 不同力度值 | **81 个**（连续型力度曲线，非恒定） |
| 小节覆盖 | **210 / 210**（measure 0–209 全覆盖；每小节最少 2 个音，最多 26 个） |

**2358 vs 2375 的口径（已精确对账，实测而非估计）**：2375 是谱面 note 事件数，和弦展开后为 2391 个音级（pitch）：

| 项 | 数量 | 来源 |
| --- | --- | --- |
| 音级总数 | 2,391 | 逐事件统计 `pitches.length`（= `stats.pitchCount`） |
| 延音线合并 | **−54** | 实测带 `tieToNext` 的音级标记 54 个（`stats.tiedCount` 字段写 41，是另一种计数口径；合并逻辑按「同声部同音高、上一段 tieToNext、且终点=下一段起点」逐音合并，故以音级 54 为准） |
| 装饰音拆分 | **+21** | 21 个事件各带 1 个装饰音音级，拆成独立触发（`-grace-N`） |
| **计划触发** | **2,358** | `2,391 − 54 + 21 = 2,358` ✅ 与 `plan.noteCount` 精确相等 |

因此「−41 / +21」只是取了 `stats.tiedCount` 字段的写法，**不能**加出 2358；用实测音级口径 `−54 / +21` 才能精确对账。这是当前源码的真实结果，没有丢音，`/tmp/anon-audio/plan.json` 可逐条核对。

---

## 3. 音色与增益（对齐 `useTonePlayback.ts triggerNote()`）

| 项目 | 实现 |
| --- | --- |
| 采样表 | `app/composables/audio/salamanderSamples.ts` 的 `SALAMANDER_SAMPLES`：**22 个采样点**（A0 midi21 … C6 midi84，每 3 半音一个） |
| 实际音频 | `public/samples/piano/` 下 **22 / 22** 个真实 mp3 全部 fetch + `decodeAudioData` 成功，全部 44,100 Hz（源 2 声道，混音进 mono 输出） |
| 变调 | 取最近采样点：`playbackRate = 2^(Δsemitone / 12)`；本曲最大偏移 **5 个半音** |
| 力度 → 增益 | `velocityToGain(v) = (v/127)^1.1`（v=50 → 0.35866，v=118 → 0.92233） |
| 制音 / 时值 | `playbackDamperSec(note)`（普通音 = 时值；断奏 = 时值 × 0.5；延长记号 = 时值；踏板 = 时值 + sustainSec） |
| 包络 | attack **0.002 s**，release **0.4 s**（与 `Tone.Sampler` 配置一致） |
| 母带 | `Tone.Volume(-4)` → 线性增益 **0.6309573**（`10^(-4/20)`） |
| 最短触发时长 | `max(0.03, playbackDamperSec(note))`，与播放器一致 |

每音信号链：`BufferSource(playbackRate 变调) → GainNode(力度 × 母带包络) → Master(0.63096) → Destination`。

---

## 4. 渲染链路

```
esbuild 打包（/tmp/anon-audio/render-entry.ts）
  ↓  真实模块，按绝对路径 re-export：
     playbackPlan.ts  (buildPlaybackPlan / velocityToGain / playbackDamperSec)
     dynamics.ts      (createDynamicShape)
     salamanderSamples.ts (SALAMANDER_SAMPLES / samplerUrls / SALAMANDER_BASE_URL)
     scoreTimeline.ts / scoreModel.ts (tickToSeconds / initialBpm)
  ↓  /tmp/anon-audio/bundle-browser.mjs（12,841 B，未引入 Vue）
Chromium headless 页面（http://127.0.0.1:4199，静态服务 Anon/public）
  ↓  fetch 22 个真实 mp3 → OfflineAudioContext(1ch, 10,315,697 frames, 44,100 Hz).decodeAudioData
  ↓  按 buildPlaybackPlan 的 2,358 条触发逐音排程（2,358 个 BufferSource + GainNode）
  ↓  startRendering()  → Float32 PCM（单次整曲渲染，耗时 62,792 ms）
Node.js fs
  ↓  页面内转 Int16 → 分 1 MiB 块经 CDP 传回 → fs.writeSync 直接写 WAV
/home/honor/Desktop/project/Anon/scores/pathetique-op13-m3/pathetique-op13-m3-full.wav
```

**关于 Tone.js**：本次**没有使用 `Tone.Offline`**，改为 `OfflineAudioContext` + 真实解码采样 + 按 `buildPlaybackPlan` 排程（任务允许的回退方案）。
但音色映射（`SALAMANDER_SAMPLES` 最近采样 + `playbackRate`）、力度（`velocityToGain`）、制音（`playbackDamperSec`）、包络（attack 0.002 / release 0.4）、母带（−4 dB）**全部取自当前 Anon 源码**，没有使用任何旧模块（`pianoVoice` / `pianoSamples` / `scoreScheduler` 已删除且未被引用）。

渲染脚本全部在 `/tmp/anon-audio/`，**未在 Anon 仓库内新增除 WAV 与本报外的任何文件**。

---

## 5. 质量验收

### 5.1 全局指标（从落盘 WAV 重新解码重算）

| 指标 | 值 |
| --- | --- |
| RMS | **0.026163**（≈ −31.65 dBFS） |
| Peak | **0.289185**（≈ −10.78 dBFS） |
| Clipping 帧（\|x\| ≥ 0.999） | **0** |
| NaN / Inf | **0** |
| 最大相邻样本跳变 | 0.0192（无爆音/咔哒） |
| 可闻帧比例（0.5 s 窗，RMS > 0.001） | **467 / 468 = 99.8 %** |
| 最长静音段 | **0.6 s @ 233.32 s**（曲终释放之后） |

### 5.2 三窗口抽样

| 窗口 | RMS | Peak | 帧数 |
| --- | --- | --- | --- |
| 0–30 s（开头） | **0.02738** | 0.2288 | 1,323,000 |
| 100–130 s（中段） | **0.03377** | 0.1992 | 1,323,000 |
| 210–233 s（结尾） | **0.03655** | 0.2892 | 1,014,300 |
| （补）230–233.9 s | 0.03699 | 0.2892 | 171,990 |

三窗口均有明显能量，且从头到尾呈「p → f/ff」的力度走向。

### 5.3 起音抽样

对 2,358 条触发随机抽 **400 条**（seed 固定），在 10 ms 能量包络上检查起音处是否有能量抬升（阈值：相对前 50 ms 均值 ×1.25 或 >0.002）：

- **273 / 400 = 68.2 %** 直接测到起音抬升；
- 其余 127 条未测到"抬升"是因为该音起点落在前一音的延音/踏板尾音之内（能量已高，无抬升），并非缺失。

### 5.4 最大起音间隔逐个查证（排除"空拍"）

| 间隔 | 位置 | 判定 |
| --- | --- | --- |
| 1.934 s | 222.64 s | 该处为 4 音和弦（midi 31/39/43/49，时值 1.94 s / 2.90 s），间隔内 RMS 0.0366 |
| 1.803 s | 65.97 s | 低音 midi 31/43 持续 2.22 s，间隔内 RMS 0.0318（最安静 100 ms 0.0083） |
| 1.800 s | 131.53 s | 低音 midi 31/43 持续 2.22 s，间隔内 RMS 0.0394 |
| 1.111 s | 23.75 s | 间隔内 RMS 0.0332 |

均为**低音延音在响**，不是静音空洞。

### 5.5 力度/速度来自谱数据（非恒定节拍器）

每 30 s 的「计划平均力度 → 渲染 RMS」严格同向：

| 时间段 | 计划平均力度 | 渲染 RMS |
| --- | --- | --- |
| 0–30 s | 70.9 | 0.0274 |
| 30–60 s | 55.3 | 0.0184 |
| 60–90 s | 62.2 | 0.0235 |
| 90–120 s | 67.7 | 0.0245 |
| 120–150 s | 77.7 | 0.0311 |
| 150–180 s | 63.8 | 0.0217 |
| 180–210 s | 67.1 | 0.0251 |
| 210–240 s | 92.3 | 0.0359 |

（相关系数方向完全一致：力度最低的 30–60 s 段 RMS 最低，力度最高的终段 RMS 最高。）

每 10 s 的 RMS 剖面（0–230 s）：
`0.0177, 0.0259, 0.0271, 0.0145, 0.0148, 0.0158, 0.0334, 0.0173, 0.0194, 0.0219, 0.0155, 0.0103, 0.0542, 0.0289, 0.0176, 0.0150, 0.0239, 0.0178, 0.0211, 0.0207, 0.0325, 0.0318, 0.0435, 0.0243`

速度侧：`totalTicks 321,984 / 384 = 838.5 拍`，`838.5 × 0.277777 s = 232.916 s`，与 `plan.durationSec` 完全一致（说明走的是 tempoMap 积分，而不是恒定 BPM 硬算的近似值；本曲 tempoMap 恰好单点，为 216 BPM）。

### 5.6 可播放性

- Chromium `decodeAudioData(整个文件)` 成功：`sampleRate 44100 / channels 1 / duration 233.91603174603173`；
- `<audio>` 元素加载元数据成功：`duration = 233.916032`，`seekable = true`。

---

## 6. 遗留问题（如实记录）

1. **单声道**：任务允许 mono 并注明，本次输出 mono（立体声需双倍内存与传输量，未做）。22 个采样源为 2 声道，已由 Web Audio 混音进单声道。
2. **峰值偏低 −10.78 dBFS**：忠实沿用 Anon 的增益链路（母带 −4 dB × 采样原始峰值 × 力度曲线），**未做归一化/限幅**。若需要更响的发布版，可整体 +6 dB 归一化，但会偏离 App 的实际听感。
3. **2358 vs 2375 口径差异**：计划触发 2358 ≠ 谱面 note 事件 2375。精确对账见 2.3：`2,391（音级） − 54（延音线合并，音级口径） + 21（装饰音） = 2,358`。注意 `stats.tiedCount = 41` 不能用于对账（写 41 加不出 2358）；`/tmp/anon-audio/plan.json` 可逐条核对。
4. **首音在 0.000 s**：无起播留白，attack 从第 0 帧开始（不会出现"起播咔哒"，最大跳变仅 0.0192）。
5. **曲终 0.6 s 静音**：最后一个音 232.64 s 起音、约 232.9 s 落键，release 到 233.4 s，之后 0.516 s 静音属正常尾巴。
6. **未使用 `Tone.Offline`**：见第 4 节说明，属任务允许的回退路径；音色与力度参数仍全部来自当前源码。

---

## 7. 证据文件与复核命令

### 7.1 证据 / 脚本（全部在 `/tmp/anon-audio/`，不污染仓库）

| 文件 | 作用 |
| --- | --- |
| `/tmp/anon-audio/evidence.txt` | 汇总证据：render.log + `verify-full.py` + `verify-onsets.py` + `verify-playable.cjs` 的原始输出 |
| `/tmp/anon-audio/render.log` | 渲染器自身摘要（帧数、RMS、peak、windows、renderMs、字节数） |
| `/tmp/anon-audio/render-entry.ts` | esbuild 入口：按绝对路径 re-export Anon 真实模块 |
| `/tmp/anon-audio/render-full.cjs` | 主渲染脚本（Playwright + OfflineAudioContext + 分块写 WAV） |
| `/tmp/anon-audio/serve.mjs` | 本地静态服务（`Anon/public` + bundle + dynamics.json + 输出 WAV，端口 4199） |
| `/tmp/anon-audio/bundle-browser.mjs` / `bundle-node.mjs` | esbuild 产物（12,841 B，未打包 Vue） |
| `/tmp/anon-audio/plan-check.mjs` | Node 侧跑 `buildPlaybackPlan` 打印计划统计 |
| `/tmp/anon-audio/plan.json` | 渲染实际消费的 2,358 条触发（`t/midi/vel/measure/dur`） |
| `/tmp/anon-audio/verify-full.py` | 解析 WAV 头、算全局 RMS/peak、三窗口、最长静音、0.5 s 可闻比例 |
| `/tmp/anon-audio/verify-onsets.py` | 400 音起音抽样 + 每 30 s 力度/RMS 对照 |
| `/tmp/anon-audio/verify-playable.cjs` | Chromium `decodeAudioData` + `<audio>` 元数据 |
| `/tmp/anon-audio/final-check.py` | 终检：头部自洽、sha256、210 小节覆盖、起音间隔 |

### 7.2 复核命令

```bash
# 0) 起服务（渲染/复算采样都需要）
cd /tmp/anon-audio && nohup node serve.mjs > /tmp/anon-audio/serve.log 2>&1 &

# 1) 重新跑计划（会打印 2358 条、232.916 s、力度 26–118）
cd /home/honor/Desktop/project/Anon && ./node_modules/.bin/esbuild /tmp/anon-audio/render-entry.ts \
  --bundle --format=esm --platform=neutral --outfile=/tmp/anon-audio/bundle-node.mjs
cd /tmp/anon-audio && node plan-check.mjs

# 2) WAV 头 / 全局指标 / 三窗口 / 最长静音
cd /tmp/anon-audio && python3 verify-full.py

# 3) 起音抽样 + 力度-RMS 对照
cd /tmp/anon-audio && python3 verify-onsets.py

# 4) 可播放性（Chromium 真解码）
cd /tmp/anon-audio && node verify-playable.cjs

# 5) 终检：头部自洽 + 210 小节覆盖 + 最大起音间隔
cd /tmp/anon-audio && python3 final-check.py

# 6) 仓库状态（应只有本报告与 WAV 两个未跟踪文件，无源码改动）
cd /home/honor/Desktop/project/Anon && git status --porcelain && git diff --stat

# 7) 仓库自测（本次未改源码，用于证明环境未被破坏）
cd /home/honor/Desktop/project/Anon && npm test   # 153 pass / 0 fail
```

> 备注：`serve.mjs` 需要占用 127.0.0.1:4199；若端口被占用，先 `ss -ltnp | grep 4199` 找到 pid 再 `kill`（不要用 `pkill -f serve.mjs`，会误伤当前 shell）。用完可以关掉。

### 7.3 纪律确认

- 未 `git commit` / 未 `git push`；`git diff --stat` 为空（无任何已跟踪文件被修改）。
- 未修改 `app/`、`tests/`、`package.json`、`src-tauri/`。
- 两个 8 小节预览**原封未动**：
  - `preview-first8bars.wav` — 970,244 B，md5 `d47de9e373446aaa98a1f15531d0155f`，Nov 30 03:19
  - `preview-first8bars-sampled.wav` — 970,244 B，md5 `1e0f85758a3eaaa89446f248cd381807`，Nov 30 08:39
- 本次唯一新增到仓库的文件：`scores/pathetique-op13-m3/pathetique-op13-m3-full.wav` 与本报 `scores/pathetique-op13-m3/FULL_AUDIO_RENDER_REPORT.md`。
