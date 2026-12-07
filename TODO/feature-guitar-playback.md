# 计划：吉他谱发声（点播放 + 点音预览）

**日期**:2026-12-07  **类型**:功能（从第 7 项拆出的第一小步）  **页面**:edition `/`(吉他/tab 视图)

> 与 `feature-edition-score-library.md` 的关系：那份第 1 点（吉他谱播放对齐）拆出来单独做——它自包含、最小、可先落地。第 7 项保留第 2、3 点（干净起步 + 库分 Tab）。

## 目标

1. **点播放**：edition 吉他视图点"播放"，听到的是**当前 tabScore**（谱面显示的同一份），谱听一致。
2. **点音发声**：点 tab 上某个音/品，立刻听到那个音的音高（定弦+品+capo 算出的 MIDI）。

## 现状（已核实）

- 吉他视图显示 `tabScore`（`tabModel.ts`），但**无任何播放代码**：`EditorTabScore.vue` 无 play/tone；播放走 PlayerBar→`useTonePreview`→弹钢琴 `notes`，与 tab 无关。所以现在吉他谱是哑的、且整段播放对不上。
- 现成可复用：
  - `tabModel.ts:114` `fretToMidi(staff, fret) = tuning[str-1] + fret + capo` —— 算法已备好，**全仓无调用方**。
  - `scoreTimeline.ts:11` `tickToSeconds(tempoMap, tick, ticksPerQuarter)` —— tab 的 onset 是绝对 tick，`tabScore` 有 `tempoMap` + `ticksPerQuarter`，直接复用转秒。
  - `previewTimeline.ts:14` `PreviewEvent = { time, midi, durationSec, noteId }`。
  - `useTonePreview.ts`：`playNote(midi, duration)` 单音预览已实现（Tone Synth）；`play(notes, bpm, marks)` 走 `buildPreviewTimeline` + `Tone.Part`。

## 设计

### 第 1 点：整段播放（playTab）

新 `app/composables/tab/tabPlayback.ts`：

```ts
import { tickToSeconds } from '../scoreTimeline.ts';
import { fretToMidi, type TabScore } from './tabModel.ts';
import type { PreviewEvent } from '../audio/previewTimeline.ts';

export function buildTabPreviewTimeline(tabScore: TabScore): { events: PreviewEvent[]; totalSec: number } {
  const { tempoMap, ticksPerQuarter, staff } = tabScore;
  const events: PreviewEvent[] = [];
  for (const part of tabScore.parts) {
    for (const measure of part.measures) {
      for (const voice of measure.events) {
        for (const note of voice) {
          if (note.kind !== 'note') continue;
          const time = tickToSeconds(tempoMap, note.onset, ticksPerQuarter);
          // duration: Fraction → tick → 秒
          const durTicks = /* fractionToNumber(note.duration) * ticksPerQuarter */;
          const durationSec = tickToSeconds(tempoMap, note.onset + durTicks, ticksPerQuarter) - time;
          for (const fret of note.frets) {
            events.push({ time, midi: fretToMidi(staff, fret), durationSec, noteId: note.id });
          }
        }
      }
    }
  }
  events.sort((a, b) => a.time - b.time);
  return { events, totalSec: events.length ? events[events.length - 1]!.time + 1 : 0 };
}
```

> `fractionToNumber` 复用 `scoreModel.ts` 已有的；`staff` 取自 `tabScore.staff`（确认字段路径）。

`useTonePreview.ts` 加 `playTab(tabScore)`：
- 复用现有 synth 引擎（`ensureSynth`）+ `Tone.Part` 机制（与 `play()` 同构），只是输入从 `buildPreviewTimeline(notes,bpm,marks)` 换成 `buildTabPreviewTimeline(tabScore)`。
- 高亮：`currentNoteId` 跟随 `event.noteId`（tab note id），供 EditorTabScore 高亮当前音。

`index.vue`：`isTabView` 时，PlayerBar 的播放触发 `playTab(tabScore)` 而非钢琴 `play(notes)`。PlayerBar 不改，由 index.vue 按 `isTabView` 分派调用。

### 第 2 点：点音发声

`EditorTabScore.vue`：给每个品/音加 `@click` → 调 `useTonePreview().playNote(fretToMidi(staff, fret))`。
- `playNote(midi)` 已实现（`useTonePreview.ts:153`），Tone Synth 单音。
- 点某个 tab 音 → 听到 `tuning[str-1] + fret + capo` 对应的音高。
- 拖动改品时也可触发（可选，节流防叠音——QC 记过拖动 playNote 无节流）。

## 改动清单

- `app/composables/tab/tabPlayback.ts`（新）：`buildTabPreviewTimeline` + 单测。
- `app/composables/audio/useTonePreview.ts`：加 `playTab(tabScore)`（复用 synth + Part）；导出。
- `app/pages/index.vue`：`isTabView` 时 PlayerBar 触发 `playTab`；piano 视图不变。
- `app/components/dom/EditorTabScore.vue`：品/音 `@click` → `playNote(fretToMidi(...))`。
- 单测：`tabToPreviewTimeline.test.mjs`——给定一个简单 tabScore（C 弦空弦 + 5 品），断言 events 的 midi/时间正确（空弦=定弦音、5 品=定弦+5）。

## 执行步骤

1. 写 `tabPlayback.ts`：`buildTabPreviewTimeline`（tickToSeconds + fretToMidi）。
2. `useTonePreview` 加 `playTab`（复用 Part 机制）。
3. `index.vue`：tab 视图播放分派到 `playTab`。
4. `EditorTabScore`：点音 `playNote(fretToMidi)`。
5. 回归：吉他视图点播放→整段与谱逐音对应；点单音→听到对应音高；piano 视图播放不受影响。

## 验收

- **整段**：吉他视图点播放，每个 tab 音按 onset 顺序发声，音高 = 定弦+品+capo；谱面高亮与声音同步。
- **点音**：点 tab 上任一品，立即听到该音高；6 弦空弦=对应定弦音。
- piano 视图播放、预览不受影响。
- 单测：`fretToMidi` + `buildTabPreviewTimeline` 的 midi/时间正确。

## 风险

- **`tabScore.staff` 字段路径**：确认 staff（含 tuning/capo）在 tabScore 顶层还是 part 内；`fretToMidi` 要拿到正确 staff。
- **duration Fraction → 秒**：`note.duration` 是 `Fraction`，用 `fractionToNumber × ticksPerQuarter` 得 tick，再 tickToSeconds 差值；注意附点/三连音的 fraction 正确。
- **`playTab` 与 `play` 共用 synth/Part 状态**：两者都操作 `useTonePreview` 的 `active` 状态，切换时先 `stop()` 再起，避免叠加。
- **点音与整段播放冲突**：点音时若整段在播，先停整段或允许叠加（建议先停）。
- **Tuning 默认值**：若 tabScore 未指定 tuning，用标准吉他 E2 A2 D3 G3 B3 E4（`tabModel` 应有默认，确认）。
