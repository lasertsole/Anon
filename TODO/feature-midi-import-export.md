# 计划：MIDI 导入/导出（面向用户）

**日期**:2026-12-07  **类型**:功能  **范围**:edition `/` + `/score` + 谱文件库 `/scores`

## 目标

给用户两件事：
1. **导入 .mid 文件 → 谱**：选一个 MIDI 文件，导入到 edition 编辑器或谱文件库。
2. **导出谱 → .mid 文件**：把当前编辑/打开的谱导出成标准 MIDI 文件下载。

## 现状（已核实）

- **导入能力存在**：`app/composables/import/midiImporter.ts:529` `importMidi(data: Uint8Array, options): MidiImportResult`，零依赖解析 SMF（format 0/1、PPQ、note on/off `0x80/0x90`、tempo meta `0x51`、time-sig meta `0x58`、track name `0x03`），产出 `Score`。`/score` 页用它加载内置 `pathetique-3.mid`。
- **导出能力不存在**：全仓无 MIDI 写出逻辑（`writeVarInt`/`MThd` 写出/`buildMidiFile` 零命中）。没有任何 `Score → MIDI bytes` 的编码器。
- **UI**：`ScoreFileBar.vue` 只处理 `.anon.json`（`save`/`open`）；`/scores` 库无 `.mid` 入口。用户无法选任意 .mid 导入，也无法导出 .mid。
- **Score 顶层字段**（导出要用）：`title`、`parts: Part[]`（measures/events，含 onset/offset/duration/pitches）、`tempoMap`、`ticksPerQuarter`、`timeSignature`、`keySignature`。
- **edition 源是 `ScoreNote[]`**（简化），但有 `editorScoreBridge.ts` 把 `ScoreNote[]` 转成 `Score`（渲染用）——导出可复用这条桥。

## 设计

### 导出：`exportMidi(score): Uint8Array`（新，零依赖，mirror importMidi）

`app/composables/import/midiExporter.ts`（与 importer 对称放同目录）：
- 写 SMF 容器：`MThd`（format 1、nTracks=parts.length+1、division=ticksPerQuarter）。
- 每个 `Part` 一个 `MTrk`：
  - track name meta（`0x03`，用 part.id 或 title）。
  - tempo meta（`0x51 03`，从 `tempoMap` 取，μs/quarter = 60_000_000/bpm）放在 track 0 开头。
  - time-sig meta（`0x58`，`num/den`，clocks per click 24/36）。
  - 遍历该 part 所有 `NoteEvent`：每个 pitch → note-on（`0x90 | channel`，pitch, velocity）在 onset tick、note-off（`0x80`）在 onset+durTicks。
  - 按绝对 tick 排序所有事件，转 delta-time（var-int 编码）。
  - end of track meta（`0xff 0x2f 0x00`）。
- 和弦（`pitches[]`）：同 onset 多个 note-on，note-off 各自按 duration。
- 力度：`NoteEvent.velocity` 直接用；无则 96。
- 休止：不写事件（自然留空）。
- 三连音/附点：`duration: Fraction` → ticks（`fractionToNumber(duration) * ticksPerQuarter`），MIDI 不表达 tuplet 语义，只按时值。
- 谱号/调号：MIDI 不记谱号；调号可写 key-signature meta（`0x59`，可选）。

### 导入 UI：选 .mid 文件 → importMidi → 载入

- `ScoreFileBar.vue`（edition）加"导入 MIDI"按钮 → `<input type="file" accept=".mid,.midi">` → 读 ArrayBuffer → `importMidi(new Uint8Array(buf))` → 得 `Score`。
  - edition 源是 `ScoreNote[]`：若第 12 项（edition 统一 Score）未做，需 `Score → ScoreNote[]` 反向转换（editorScoreBridge 的逆）——简化：只取第一 part 的主声部单音 + onset→小节位置，和弦取首音、丢 tuplet/articulation（编辑器不支持的那些自然丢）。**建议导出/导入 MIDI 主要走 `/score`（concert Score）路径，edition 待第 12 项统一后再完整支持。**
- `/scores` 库加"导入 MIDI 到库"入口：导入后作为库条目（`kind:'concert'`），可点开到 `/score` 查看/播放。

### 导出 UI：当前谱 → .mid 下载

- `/score` 工具栏（score.vue）加"导出 MIDI"按钮 → `exportMidi(score)` → `downloadFile(name + '.mid', bytes)`。
- `ScoreFileBar`（edition）加"导出 MIDI"：`ScoreNote[] → editorScoreBridge → Score → exportMidi`（复用桥）。
- `downloadFile` 已有（QC 提过 `downloadFile.ts`）。

## 改动清单

- `app/composables/import/midiExporter.ts`（新）：`exportMidi(score): Uint8Array`，零依赖，对称于 importer。
- `app/composables/import/midiImporter.ts`：已存在，无需改（除非补 import options）。
- `app/components/dom/ScoreFileBar.vue`：加"导入 MIDI"file input + "导出 MIDI"按钮（edition 路径：ScoreNote→Score→exportMidi）。
- `app/pages/score.vue`：工具栏加"导出 MIDI"按钮（concert 路径：直接 exportMidi(score)）。
- `app/pages/scores.vue`：库加"导入 MIDI 到库"入口。
- `app/composables/editorScoreBridge.ts`：确认 `ScoreNote[] → Score` 可用；若需 `Score → ScoreNote[]`（导入到 edition），新增反向转换。
- `tests/midiRoundTrip.test.mjs`（新）：导出→导入往返，断言音符/onset/时长一致（允许丢 tuplet/articulation，但音高和时间轴对齐）。
- i18n：`scorePage.importMidi`/`exportMidi`/`library.importMidi` 四语。

## 执行步骤

1. 写 `midiExporter.ts`：`exportMidi`（MThd/MTrk/var-int/note-on-off/tempo/time-sig/EOT）。
2. 单测：导出一个简单 Score（几个音 + tempo + 拍号），字节结构正确（MThd/MTrk 头、var-int、delta-time）。
3. 往返测试：`exportMidi(score)` → `importMidi(bytes)` → 与原 Score 比对（音高/onset/时长）。
4. `/score` 工具栏加"导出 MIDI"按钮 → 下载。
5. ScoreFileBar 加"导出 MIDI"（edition：经 editorScoreBridge）。
6. ScoreFileBar / 库加"导入 MIDI"file input → importMidi → 载入。
7. 回归：导入悲怆原 .mid → 与现有 `/score` 一致；导出悲怆 → 再导回 → 音高/时间轴一致；edition 简单谱导出→导回可用。

## 验收

- **导出**：`/score` 打开悲怆 → 点"导出 MIDI"→ 得 `pathetique-3.mid`；用外部播放器/DAW 打开能响、音高/节奏对。
- **导入**：选任意 .mid → 导入 `/score` 或库 → 谱面显示、能播放。
- **往返**：导出再导回，音高/onset/时长不丢（tuplet/articulation/力度记号可丢，MIDI 不表达那些语义——可接受）。
- edition 简单谱也能导出 .mid。
- 悲怆原 .mid 导入与现有内置加载结果一致。

## 风险

- **MIDI 不表达记谱语义**：三连音的"3"标注、slur、演奏法、谱号、调号拼写——MIDI 只记音高+时间+力度。导出→导入往返会丢这些（正常，MIDI 本就如此）。计划接受这个边界，不试图往 MIDI 里塞非标 meta。
- **edition `ScoreNote[]` 的局限**：导入 MIDI 到 edition 会丢和弦/休止/tuplet（ScoreNote 不支持）——建议 MIDI 导入主走 `/score`(concert) 路径，edition 完整支持待第 12 项。
- **var-int/delta-time 编码**：写错会让 MIDI 文件损坏；单测必须覆盖字节级正确性（对照已知 good MIDI 字节）。
- **多 track vs 单 track**：format 1 多 track（每 part 一轨）更标准；注意 delta-time 是每 track 内部相对。
- **PPQ 一致性**：导出用 `score.ticksPerQuarter`（导入时保留的源 PPQ）；若用户编辑后改了 PPQ 要换算。
- **与第 12 项耦合**：edition 统一 Score 后，导出/导入 MIDI 在 edition 也完整可用；在那之前 edition 走桥+丢记号。
