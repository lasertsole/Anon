# 计划：edition 编辑器记谱能力补齐（以悲怆第三章为基准）

**日期**:2026-12-07  **类型**:功能补齐（模型+编辑 UI）  **基准**:悲怆第三章 concert 谱的实际记号集合

## 目标

让 edition(`/`)能编辑出**悲怆第三章所含的全部记号**——目前 edition 模型太简,大部分记号编辑不出来。逐项补齐。

## 缺口分析（已核实）

| 记号类型 | 悲怆第三章有? | edition `ScoreNote` 支持? | 缺口 |
|---|---|---|---|
| 单音(pitched) | ✅ | ✅ `midi` | 无 |
| 时值(全/二/四/八/十六分) | ✅ | ✅ 5 档 | 无 |
| 连音线(tie,同音高) | ✅ | ✅ `tieToNext` | 无 |
| 反复记号(‖: :‖ 房子 D.C./D.S./Coda/Fine) | ✅ | ✅ `RepeatMark` | 无 |
| BPM | ✅ | ✅ | 无 |
| **和弦(多音同发)** | ✅(最多 5 音) | ❌ `midi` 单音 | **缺** |
| **休止符** | ✅ | ❌ 无 rest | **缺** |
| **三连音/连音(tuplet)** | ✅(482 个) | ❌ duration 是 5 档枚举,无 Fraction | **缺** |
| **附点(dotted)** | ✅ | ❌ duration 无附点 | **缺** |
| **倚音(grace note)** | ✅ | ❌ 无 | **缺** |
| **演奏法(articulation:断奏/延长)** | ✅(staccato/fermata) | ❌ 无 | **缺** |
| **slur(连音线弧,跨不同音高)** | ✅ | ❌ 只有 tie(同音高) | **缺** |
| **力度记号(p/f/cresc/sf 等)** | ✅(55 个) | ❌ 无 | **缺** |
| **谱号变更(小节中途换)** | ✅(22 处) | ❌ 只谱级 clef up/down | **缺** |
| **多声部(voice)** | ✅ | ❌ 无 voice | **缺** |
| **拍号/调号** | ✅(C 小调 2/2) | ❌ 无(只 BPM) | **缺** |
| **符杠(beaming)** | ✅(自动) | ⚠️ 自动,无手动控制 | 弱 |
| **临时记号拼写(显式升/降/还原)** | ✅ | ⚠️ midi 自动,无显式 | 弱 |

> 现状根源:`ScoreNote`(`score.ts`)是**扁平简化模型**——单音、5 档时值、tie、反复。而悲怆用的是 `NoteEvent`/`Score`(`scoreModel.ts`)——有 `pitches[]`(和弦)、`kind:'note'|'rest'`、`duration:Fraction`(附点/三连音)、`grace`、`articulations`、`slurStart/End`、`tuplet`、`voice`、`staff`、力度层、谱号变更。**两套模型并存**(QC 已记 ScoreNote vs NoteEvent 重复)。

## 路线决策

**统一到 `NoteEvent`/`Score` 模型**（不继续扩 `ScoreNote`）：
- edition 编辑器改用 `Score`/`NoteEvent` 作真值（与 concert 同模型），`ScoreNote` 逐步废弃。
- 编辑 UI 按 `NoteEvent` 字段逐项加录入/修改入口。
- 好处：一套模型、一份渲染（StaffPaper 消费 Score）、导入(MIDI)↔编辑↔concert 谱直通；消除 QC 记的模型重复。
- 代价：editor 现有 `useScore`(ScoreNote[])、`StaffPaper`、`PlayerBar` 等要改接 Score；改动面大，分阶段。

## 逐项补齐计划

### 阶段 1：模型统一 + 基础记号
1. **edition 改用 `Score` 模型**：`useScore` 从 `ScoreNote[]` 切到 `Score`/`NoteEvent`；`StaffPaper` 渲染 Score（复用 `/score` 页的 `scoreLayout`+`ScorePage`，或让 StaffPaper 消费 layout）。
2. **和弦**：编辑 UI 支持在同一 onset 叠加多音（`pitches: Pitch[]`）。录入：点加音时选音高+叠加到当前事件。
3. **休止符**：`kind:'rest'`，UI 加"插入休止"。
4. **附点**：`duration: Fraction` 支持附点（如 3/8=附点四分）；时值选择从 5 档枚举换成"基值+附点+连音"组合控件。
5. **拍号/调号**：Score 已有 `timeSignature`/`keySignature`；editor 加工程级拍号/调号设置。

### 阶段 2：连音与装饰
6. **三连音/连音(tuplet)**：`tuplet: TupletMark`；UI 选"三连音/五连音"模式后录入的音自动归组。
7. **倚音(grace)**：`grace: GraceGroup`；UI 加"加倚音"（不占主时值的小音）。
8. **slur(连音线弧)**：`slurStart/slurEnd`；UI 加"画 slur"（选起止音，区别于同音 tie）。

### 阶段 3：表现记号
9. **演奏法(articulation)**：`articulations: Articulation[]`（断奏/延长/重音等）；UI 给音加断奏点/延长记号。
10. **力度记号(dynamics)**：editor 接 `dynamics.ts` 的力度层；UI 加力度记号（p/f/cresc 等），按 onset 锚到事件。
11. **谱号变更**：editor 支持 `ClefChangeMark`（小节中途换谱号）；UI 在某小节某拍加换谱号。

### 阶段 4：进阶
12. **多声部(voice)**：`NoteEvent.voice`；editor 支持切声部录入（主声部 + 第二声部）。
13. **符杠手动控制**：默认自动（`computeBeams`），可选手动覆盖。
14. **临时记号显式**：音高显示拼写允许显式指定升/降/还原（`pitchSpelling` 已有）。

## 改动清单（高层）

- `app/composables/useScore.ts`：从 `ScoreNote[]` 切到 `Score`/`NoteEvent`；编辑操作（加/删/移/改音高/改时值）全部按 NoteEvent 字段重写。
- `app/components/svg/staffPaper.vue`：改消费 `Score`+`layoutScore`（与 `/score` 的 `ScorePage` 对齐，或直接复用 ScorePage 渲染）。
- `app/components/dom/PlayerBar.vue` / 编辑面板：时值选择换成"基值+附点+连音"；加休止/和弦叠加/slur/演奏法/倚音/力度/谱号变更入口。
- `app/composables/scoreFile.ts`：editor 文件 kind 从 `'editor'(ScoreNote[])` 迁到 `'concert'(Score)` 或新统一 kind；兼容旧 editor 文件（读时转换）。
- `app/composables/audio/useTonePreview.ts`：播放从 ScoreNote[] 改消费 Score/NoteEvent（复用 `buildPlaybackPlan`）。
- i18n：新增记号的四语词条。

## 验收（以悲怆第三章为基准）

能在 edition 里**从零编辑出**悲怆第三章所含的全部记号：
- 单音、和弦(≤5 音)、休止、附点、三连音/连音、倚音、slur、断奏/延长、力度记号、谱号变更、多声部、拍号/调号。
- 编辑结果可播放（各记号影响播放：断奏缩短、延长加长、力度→velocity、slur 不影响发声只画弧）。
- 编辑结果能存成文件并重新打开（含全部记号）。
- 导入悲怆 MIDI → 在 edition 里逐音可改、改完导出 → 与原谱对照不丢记号。

## 风险

- **改动面大**：`useScore`/`StaffPaper`/`PlayerBar`/`scoreFile`/`useTonePreview` 全要改接 Score——是 plans 里最大的单项之一。建议分 4 阶段，每阶段独立可验。
- **旧 editor 文件兼容**：现有 `.anon.json`(kind:'editor', ScoreNote[]) 要能读；加转换器 `ScoreNote[] → Score`，反向不必。
- **StaffPaper vs ScorePage 两套渲染**（QC 已记重复）：本计划顺带推动统一到 ScorePage 渲染，消除两套。
- **编辑 UI 复杂度**：和弦叠加、slur 起止选、力度锚点等交互都不简单；参考现有 `RepeatBar` 的"选位置+加记号"模式。
- **与第 7 项(edition 干净起步)、第 9 项(鼓/贝斯)、第 10 项(乐队谱)的耦合**：本项统一模型后，那些功能都受益（共用 Score）；建议本项阶段 1(模型统一)先做，再叠加乐器扩展。
- **悲怆基准**：482 三连音、55 力度、22 谱号变更——量大，编辑 UI 要支持批量/高效录入（如"选区设断奏"），否则逐音加不可用。
