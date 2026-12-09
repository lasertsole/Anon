# 计划：新增架子鼓、贝斯两种乐器的谱编辑 + 示范谱

**日期**:2026-12-07  **类型**:新功能（架构扩展）  **页面**:edition `/`、谱文件库 `/scores`

## 目标

在现有 piano、guitar 两种乐器基础上，新增：
- **贝斯（bass）**：谱编辑 + 示范谱。
- **架子鼓（drum kit）**：谱编辑 + 示范谱。

每种都能在 edition 编辑、播放发声、在谱文件库里有示范曲目。

## 现状（已核实）

- 文件 kind：`'editor'`（钢琴 ScoreNote[] + 反复 + BPM）、`'concert'`（结构化钢琴 Score）、`'tab'`（吉他 TabScore）。`scoreFile.ts:132/140/157`。
- edition 视图：`viewMode: 'piano' | 'tab'`（`index.vue:172`），两按钮切换。`isTabView` 分派 StaffPaper（piano）或 EditorTabScore（guitar）。
- 模型：piano 用 `ScoreNote[]`（`score.ts`，pitched）+ StaffPaper SVG（支持 clef）；guitar 用 `TabScore`（`tabModel.ts`，string/fret）+ EditorTabScore。
- 播放：piano 走 `useTonePreview.play(notes)`；guitar 当前哑的（见 `feature-guitar-playback.md`，计划用 `fretToMidi` 接 `useTonePreview`）。
- 库 `/scores`：entry 有 `kind` 字段，计划分 piano/guitar Tab（`feature-edition-score-library.md`）。

## 设计决策（先定路线）

### 贝斯：复用钢琴 pitched 模型（最省）
- 贝斯是**有音高**乐器（E1–G2），用**标准低音谱号五线谱**最自然，且能直接复用 `ScoreNote[]` + StaffPaper（已支持 clef，含 bass）。
- 不另建模型：`ScoreNote[]` + 一个 `instrument: 'bass'` profile（clef=bass、音域 E1–G2、音色=bass 合成）。
- 播放：`useTonePreview` 的 Tone Synth 换 bass 音色（`oscillator: 'sawtooth'` + 低通滤波，或 Tone `MonoSynth` bass preset）；MIDI 不变（pitched）。
- 备选（远期）：4 弦 tab 视图（复用 TabScore，4 弦贝斯定弦 E1 A1 D2 G2）。MVP 先五线谱。

### 架子鼓：新模型 + 打击声部（最重）
- 鼓是**非音高**乐器，`ScoreNote[]`（pitched）不适用，需新 `DrumScore` 模型。
- `DrumNote`：`{ id, drum: DrumKind, onset, duration, velocity }`，`DrumKind = 'kick'|'snare'|'hihat'|'tom1'|'tom2'|'floor'|'ride'|'crash'`。
- 谱面：**打击谱**（单线/五线 + 每件鼓的位置约定，如 kick 在底、snare 中、hihat 顶），新 `EditorDrumScore.vue`。
- 播放：**合成鼓声**（零依赖，不引采样）：
  - kick：低频 sine + 快衰减。
  - snare：白噪声 + bandpass + 短衰减。
  - hihat：白噪声 + highpass + 极短衰减。
  - tom：sine（按 tom 高低定频）+ 衰减。
  - cymbal：白噪声 + 长衰减 + highpass。
  - 可用 Tone `NoiseSynth`/`MembraneSynth`/`MetalSynth`（Tone 已有！）拼，或自写 oscillator+noise。
- `DrumScore` → `PreviewEvent[]`：每个 `DrumNote` 产一个 `{ time, midi, durationSec, noteId }`，但 `midi` 这里当**鼓触发 key**用（如 kick=36, snare=38, hihat=42…通用 MIDI 打击映射），播放器按 key 选鼓声。

### 文件 kind 扩展
- `scoreFile.ts`：加 `'drum'` kind（`DrumScore`）；贝斯**复用 `'editor'`** + 新增 `instrument?: 'piano'|'bass'` 字段（默认 piano）。这样不破坏既有 editor 文件，贝斯只是带 instrument 标记的 editor。
- `canon*` 校验族加 `canonDrumScore`；`editor` 的校验加可选 `instrument` 字段。

### edition 视图：2 档 → 4 档乐器选择
- `viewMode: 'piano' | 'guitar' | 'bass' | 'drum'`（或更语义化 `instrument`）。
- 顶部两按钮换成**乐器选择器**（4 个 tab/chip：钢琴/吉他/贝斯/鼓），i18n 四语。
- 分派：piano/bass 都画 StaffPaper（bass 用 bass 谱号 + bass 音色）；guitar 画 EditorTabScore；drum 画 EditorDrumScore。
- PlayerBar 播放按当前乐器分派：piano→`play(notes)`、bass→`playBass(notes)`（bass 音色）、guitar→`playTab(tabScore)`（第 8 项）、drum→`playDrum(drumScore)`。

### 谱文件库：4 个乐器 Tab
- `/scores` 的 Tab 从 piano/guitar 扩到 **piano/guitar/bass/drum**（+全部）。
- entry.kind 增加 `'bass'`、`'drum'`；`instrument` 字段映射到 tab。

### 示范谱（每种一首）
- **钢琴**：现有示范或新建一首（如简单练习曲）。
- **吉他**：《命运之花》（已有 `hope-flower-guitar.json`，第 7 项移入库）。
- **贝斯**：新建一首示范 bassline（如 8 小节 funk/rock bassline，bass 谱号）。
- **鼓**：新建一首示范 beat（如 8 小节 rock beat，kick/snare/hihat 组合）。
- 示范谱作为库条目（`kind`/`instrument` 对应），点开载入 edition 对应视图。

## 改动清单

### 模型
- `app/composables/drum/drumModel.ts`（新）：`DrumScore`/`DrumNote`/`DrumKind`/校验/统计（仿 tabModel）。
- `app/composables/scoreFile.ts`：加 `'drum'` kind + `canonDrumScore`；`editor` 加可选 `instrument: 'piano'|'bass'`。
- 贝斯不建新模型（复用 ScoreNote[] + instrument profile）。

### 编辑器
- `app/components/dom/EditorDrumScore.vue`（新）：打击谱网格编辑（鼓件×时间网格，点格放/删鼓击）。
- `app/pages/index.vue`：`viewMode` 扩 4 档；乐器选择器；分派 StaffPaper(bass)/EditorDrumScore。
- StaffPaper 支持 bass 谱号（核实 QC 记的 alto/tenor 不一致问题——bass 是核心谱号，必须可靠支持）。

### 播放
- `app/composables/audio/useTonePreview.ts`：加 `playBass(notes)`（bass 音色 Tone `MonoSynth`/`PolySynth` sawtooth+lowpass）；加 `playDrum(drumScore)`（每件鼓一个 Tone `NoiseSynth`/`MembraneSynth`/`MetalSynth` 或自写）。
- `app/composables/drum/drumPlayback.ts`（新）：`buildDrumPreviewTimeline(drumScore)` → `PreviewEvent[]`（midi 当鼓 key）。
- `app/composables/audio/drumVoices.ts`（新）：鼓 key → Tone 合成声（kick/snare/hihat/tom/cymbal）。

### 库 + 示范谱
- `app/pages/scores.vue`：Tab 扩 piano/guitar/bass/drum。
- 示范谱数据：`app/assets/data/demo-bass.json`、`app/assets/data/demo-drum.json`（新建）；钢琴示范（现有或新建）；吉他命运之花（已有）。
- 库索引登记 4 条示范。

### i18n
- 乐器名、视图切换、库 Tab、鼓件名（kick/snare/hihat/...）四语。

## 分阶段（按复用度从高到低）

### 阶段 A：贝斯（最省，先做）
1. `scoreFile` editor 加 `instrument` 字段。
2. StaffPaper 核实/修 bass 谱号（QC 已记谱号 Strategy 缺失）。
3. `useTonePreview.playBass(notes)`：bass 音色 Tone 合成。
4. edition 加 bass 视图（复用 StaffPaper + bass 谱号 + bass 音色）。
5. 示范 bassline 数据 + 库条目。
6. 回归：bass 视图编辑/播放/库示范。

### 阶段 B：架子鼓（最重，后做）
1. `drumModel.ts`：DrumScore/DrumNote/校验 + 单测。
2. `drumVoices.ts`：合成鼓声（kick/snare/hihat/tom/cymbal），单测音色可响。
3. `drumPlayback.ts`：DrumScore → PreviewEvent[]。
4. `EditorDrumScore.vue`：打击谱网格编辑。
5. `useTonePreview.playDrum`。
6. edition 加 drum 视图 + 乐器选择器（4 档）。
7. 示范 beat 数据 + 库条目。
8. 回归：drum 视图编辑/播放/库示范。

### 阶段 C：库 4 Tab + 示范谱齐
1. `/scores` Tab 扩 4 乐器。
2. 4 条示范谱登记入库。
3. 回归：每种乐器库里有示范、点开载入对应视图。

## 验收

- edition 乐器选择器有 4 档；切到任一乐器是空谱可编辑。
- 贝斯：五线谱（bass 谱号）编辑，播放 bass 音色，音域 E1–G2。
- 鼓：打击谱编辑（鼓件位置约定），播放听到 kick/snare/hihat 等对应鼓声。
- 库：4 个乐器 Tab，每个 Tab 下有示范谱；点示范载入 edition 对应视图能播放。
- piano/guitar 不回归破坏。

## 风险

- **鼓合成音色质量**：自写或 Tone `NoiseSynth`/`MembraneSynth` 拼的鼓声偏"电子"，达不到采样级；可接受作 MVP，后期换采样（参考 `tone-worklet-wasm.md` 的采样思路）。
- **打击谱排版**：鼓的谱面约定（哪件鼓画哪条线/哪个位置）需定一套规则，EditorDrumScore 是新渲染层，工作量等同当年 StaffPaper。
- **`ScoreNote[]` 复用于贝斯**：ScoreNote 的音域/谱号校验若硬编码 piano 范围（如 C4 起），要放宽到 E1；clef 切 bass 后 StaffPaper 渲染要正确（QC 记谱号 Strategy 缺失，bass 必须先稳）。
- **乐器选择器 vs 文件 kind**：用户切到 bass 视图但打开的是 piano 文件——需校验"文件 instrument 与当前视图匹配"，或切换时按文件 kind 自动切视图。
- **Tone 合成器数量**：bass + 5 件鼓各一个 Tone 合成节点，注意 dispose（QC 已记 useTonePreview 泄漏）。
- **示范谱创作**：贝斯/鼓示范需有人写内容（bassline + beat 数据），不是纯工程。
- **范围**：这是目前 plans 里最大的一项，建议先确认贝斯阶段 A 跑通再决定是否继续鼓阶段 B。
