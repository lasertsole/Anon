# 计划：播放模式切换（单次 / 从头循环）

**日期**:2026-12-07  **类型**:UX 增强  **位置**:顶部播放按钮右侧（PlayerBar 与 score.vue 工具栏两处）

## 目标

播放按钮右边多一个**下拉选项**，控制播放模式：
- **单次（once）**：播到结尾停止（当前行为）。
- **循环（loop）**：播到结尾后**从头循环**，直到用户按停止。

## 现状（已核实）

### 两处播放按钮
- **PlayerBar**（`app/components/dom/PlayerBar.vue:3-6`，编辑器 `/`）：`<button @click="toggle">` 播放/停止，旁边是 BPM 滑块 + 时值选择。
- **score.vue**（`app/pages/score.vue:4-10`，`/score`）：`<button data-test="score-play" @click="toggle">`。

两处都调 `useTonePlayback` 的 `toggle`/`play`/`stop`。

### 播放引擎（`app/composables/audio/useTonePlayback.ts`）
- `ensureEngine` 里 `transport.loop = false`（`:123`）——**当前写死单次**。
- `play(plan, fromSec)`（`:306`）：建 `Tone.Part`、`part.start(0)`、`transport.start('+0.05')`；结尾由 ticker 检测 `position >= durationSec` 触发 `stop()`（`onEnd`）。
- `stop()`（`:268`）：停 transport、dispose part。
- **Tone.Transport 原生支持 `loop`/`loopStart`/`loopEnd`**——无需自造循环逻辑，设 `transport.loop = true; transport.loopStart = 0; transport.loopEnd = totalSec` 即可。

### 编辑器预览（`useTonePreview`）
- `play(notes, bpm, marks)`：`Tone.Part` + ticker，结尾 `stop('end...')`。
- 同样可走 `transport.loop`，或 ticker `onEnd` 时重新 `play(fromSec=0)`。

## 设计

### 模式状态
- `useTonePlayback` 新增 `loopMode = ref<'once'|'loop'>('once')`，导出。
- `useTonePreview` 同样新增（编辑器预览也支持循环）。
- 持久化到 localStorage（`anon:playbackLoop`），默认 once（沿用 `useScore` 的 storage 模式）。

### 引擎接 loop
- `play()` 里读 `loopMode.value`：
  ```ts
  const transport = Tone.getTransport();
  transport.loop = loopMode.value === 'loop';
  if (transport.loop) {
    transport.loopStart = fromSec;        // 从起播点循环（或 0）
    transport.loopEnd = plan.durationSec; // 到曲尾
  }
  ```
- Tone `Part` 事件在 `transport.loop` 下会随循环重放（Tone 原生）——无需自造重放。
- 备选（若 Tone `Part` 不自动随 loop 重放）：ticker 的 `onEnd`（当前检测到结尾就 `stop`）改成——`loopMode==='loop'` 时 `seek(0)` 重启而非 `stop`。建议先试 `transport.loop` 原生路径，不行再 fallback 到 ticker 重启。

### UI：播放按钮右边的下拉
两处（PlayerBar、score.vue 工具栏）播放按钮右侧各加一个 `<select>`：
```vue
<select v-model="loopMode" :disabled="isPlaying" :title="t('player.loopMode')">
  <option value="once">{{ t('player.loopOnce') }}</option>
  <option value="loop">{{ t('player.loopLoop') }}</option>
</select>
```
- 播放中锁定（`disabled`，避免边播边切造成状态混乱）；切模式要先停再播生效，或允许热切（Tone `transport.loop` 可运行时改，但 `loopStart/End` 改动需谨慎——建议播放中 disabled，停后切）。
- 文案 i18n：`player.loopMode`/`loopOnce`/`loopLoop` 四语。

### 视觉
- 下拉紧贴播放按钮右侧，样式复用 `player-bar__duration`/`toolbar__btn` 的 select 风格。
- 可选：循环模式下播放按钮文字变 "循环播放"/"停止"，或按钮旁显示一个小循环图标——MVP 先用 select 文字。

## 改动清单

- `app/composables/audio/useTonePlayback.ts`：
  - 加 `loopMode` ref + localStorage 持久化 + 导出。
  - `play()` 设 `transport.loop`/`loopStart`/`loopEnd`。
  - ticker `onEnd`：`loopMode==='loop'` 时不 `stop`，走循环（Tone 原生或 `seek(0)`）。
- `app/composables/audio/useTonePreview.ts`：同样 `loopMode` + `play()` 设 loop（编辑器预览循环）。
- `app/components/dom/PlayerBar.vue`：播放按钮右加 `<select v-model="loopMode">`。
- `app/pages/score.vue`：工具栏播放按钮右加同样 `<select>`（或共用一个组合式 `useLoopMode`）。
- i18n 四语：`player.loopMode`/`loopOnce`/`loopLoop`。

## 执行步骤

1. `useTonePlayback`：加 `loopMode` ref + 持久化；`play()` 接 `transport.loop`；ticker onEnd 分支。
2. 验证 Tone `Part` 在 `transport.loop=true` 下是否随循环重放（跑一段短 plan，看是否回到开头重响）。若不重放，fallback：onEnd 时 `stop()` + 立即 `play(plan, 0)` 重启。
3. `useTonePreview` 同样接 loop（编辑器预览）。
4. PlayerBar + score.vue 各加 `<select>`。
5. i18n 四语。
6. 回归：once 模式播完停（不变）；loop 模式播完自动回开头继续；按停止随时停；切模式（停后切）生效；持久化重启后保持。

## 验收

- 播放按钮右侧有下拉：单次 / 循环。
- 单次：播到结尾停止（与改前一致）。
- 循环：播到结尾自动从开头继续，直到手动停止。
- 停止按钮随时生效（循环中也能停）。
- 切换模式：停止状态下切，下次播放生效；播放中 select disabled。
- 重启应用：模式记忆（localStorage）。
- 编辑器预览（`/`）和 `/score` 两处都有该下拉、行为一致。

## 风险

- **Tone `Part` 与 `transport.loop` 的配合**：Tone 的 `Part` 事件理论上随 transport 循环重放，但若 `Part` 用绝对时间且 loopEnd 不含全部事件，可能漏。需实测；fallback 是 onEnd 重启。
- **`loopStart`**：从头循环 = `loopStart=0`；若用户从某秒起播又选循环，是从起播点循环还是从 0？建议循环时强制 `loopStart=0`（"从头循环"），即循环总是全曲 0→durationSec。
- **播放中切模式**：disabled 避免热切问题；若要支持热切，需运行时改 `transport.loop` + `loopStart/End` 并 seek，复杂——MVP 不做。
- **`useTonePlayback` 与 `useTonePreview` 各一份 loopMode**：若用户希望两处同步，可抽共享 `useLoopMode()`；MVP 各持一份可接受（编辑器与 /score 是不同场景）。
- **与反复记号（D.C./D.S.）的交互**：现有反复记号在 `buildPlaybackPlan`/`buildPlaybackOrder` 已展开成线性序列；循环是在"展开后的整曲"上循环，不与反复记号冲突。
