# 计划：播放高亮——符干变色 + 同时值高低音齐亮

**日期**:2026-12-04  **类型**:UX/正确性  **页面**:`/score`(score.vue + ScorePage.vue + useTonePlayback)

## 目标

1. ~~分页非首页白屏~~ → **已修复**(用户反馈代码更新后分页正常)。本计划只做播放高亮两项。
2. 播放时**符干也变蓝**(目前只有符头变蓝);但**符杠(连音符链接部分)不变蓝**。
3. 播放时**同一大行(同一系统)同一进度下,高低音谱表同时发声的音符都变蓝**(目前只亮一个 `currentEventId`)。

## 现状（已核实）

### 高亮传递链
- `app/pages/score.vue:285`：`highlighted = computed(() => currentEventId.value ? [currentEventId.value] : [])` —— **只装一个** event id。
- `useTonePlayback.ts:29` `currentEventId = ref<string|null>`，ticker(`:350-361`)推进时设 `currentEventId.value = note?.eventId`（单值）。
- `ScorePage.vue:936` `isHighlighted(eventId) = props.highlighted.includes(eventId)`（线性 includes，QC 已记性能）。

### 符头/符干/符尾/符杠 渲染（`ScorePage.vue`）
| 部件 | 位置 | 当前 stroke/fill | 是否跟高亮 |
|---|---|---|---|
| 符头 ellipse | `:272-275` | `isHighlighted ? '#1971c2' : '#000'`（fill+stroke） | ✅ 是 |
| **符干 `<line>`** | `:283-288` | `stroke="#000"` 写死 | ❌ 否（要改） |
| **符尾 `<path>`** | `:290-295` | `stroke="#000"` 写死 | ❌ 否（要改，属符干部分） |
| **符杠 `<line>`** | `:222-231` | `stroke="#000"` 写死 | 保持不变（**不蓝**） |
| 附点 circle | `:305-313` | `fill="#000"` | 不变 |
| slur/tie | `slurPaths`/`tiePath` | 各自色 | 不变（"链接部分"不蓝） |

> "连音符链接部分" = 符杠(beam，把同拍八分/十六分连起来的横线)。符尾(flags)是单音的尾巴，属符干部分，**一起蓝**。slur/tie(连音线弧)本就不跟高亮，保持。

## 修复方案

### 第 2 点：符干 + 符尾跟高亮（符杠不跟）

`app/components/svg/ScorePage.vue`：

```diff
<!-- 符干 line :283-288 -->
  <line
    v-if="stemOf(placement, system).needed"
    ...
-   stroke="#000"
+   :stroke="isHighlighted(placement.event.id) ? '#1971c2' : '#000'"
    :stroke-width="lineStroke * 1.2" />
```
```diff
<!-- 符尾 path :290-295 -->
  <path
    v-for="flag in stemOf(placement, system).flags"
    ...
    fill="none"
-   stroke="#000"
+   :stroke="isHighlighted(placement.event.id) ? '#1971c2' : '#000'"
    :stroke-width="lineStroke * 1.4" />
```

符杠 `<line :222-231>` 的 `stroke="#000"` **不动**——组内多音共用一根符杠，若跟单音高亮会半蓝半黑，视觉错乱；保持黑色。

### 第 3 点：同时发声的音符都亮

核心：把"单个 currentEventId"扩成"当前时刻所有正在发声的 event id 集合"。

**`app/composables/audio/useTonePlayback.ts`**：
- 新增 `currentEventIds = ref<string[]>([])`（数组）。
- ticker（`:350-361` 附近）推进 `positionSec` 后，算活跃集合：
  ```ts
  // plan.notes 已按 startSec 升序；活跃 = startSec <= pos < startSec+durationSec
  const active = plan.notes
    .filter(n => n.startSec <= position && position < n.startSec + n.durationSec)
    .map(n => n.eventId);
  currentEventIds.value = active;
  ```
  - O(n) per tick（n≈2358，50ms 一次）≈ 12 万次比较/秒，可接受；要更优可维护滑动窗口（notes 已排序，双指针），但非必需。
- 保留 `currentEventId`（取 `active[0]` 或第一个新进的）给 UI 文案/`activeMeasure`，避免破坏其它消费者。
- `onProgress` 回调 / diagnostics 多带一个 `currentEventIds`。

**`app/pages/score.vue:285`**：
```diff
- const highlighted = computed<string[]>(() => (currentEventId.value ? [currentEventId.value] : []));
+ const highlighted = computed<string[]>(() => currentEventIds.value);
```
（从 `useTonePlayback` 解构 `currentEventIds`。）

**`ScorePage.vue:936 isHighlighted`**：`props.highlighted.includes(eventId)` 在数组变大后每音符 O(n) 线性。建议改成 Set：
```diff
+ const highlightedSet = computed(() => new Set(props.highlighted));
- function isHighlighted(eventId: string): boolean {
-   return props.highlighted.includes(eventId);
- }
+ function isHighlighted(eventId: string): boolean {
+   return highlightedSet.value.has(eventId);
+ }
```
顺带缓解 QC 里"`isHighlighted` 每音符 includes"的性能项。

### "同一大行" 自然满足
活跃集合是全曲所有正在发声的 event id（不分声部/系统）；ScorePage 只渲染当前页的可见系统，跨页/跨系统的活跃音不在视图内不被画——所以"同一系统内高低音同时亮"自动成立，无需额外按系统过滤。

## 改动清单

- `app/components/svg/ScorePage.vue`：
  - 符干 `<line>` stroke 改条件蓝（`:283-288`）。
  - 符尾 `<path>` stroke 改条件蓝（`:290-295`）。
  - `isHighlighted` 改用 `Set`（`:936` + 新 `highlightedSet` computed）。
  - 符杠 `<line :222-231>` 不动。
- `app/composables/audio/useTonePlayback.ts`：
  - 新增 `currentEventIds` ref；ticker 算活跃集合；导出；diagnostics/onProgress 带上。
- `app/pages/score.vue`：`highlighted` 改读 `currentEventIds`。

## 执行步骤

1. useTonePlayback：加 `currentEventIds`，ticker 里按 `positionSec` 算活跃集合。
2. score.vue：`highlighted = currentEventIds`。
3. ScorePage.vue：符干/符尾 stroke 条件蓝；`isHighlighted` 改 Set。
4. 回归：
   - 播放：当前音的符头+符干+符尾全蓝；符杠保持黑；slur/tie 不蓝。
   - 同一系统同时值：高音谱表和低音谱表同时响的音都蓝（和弦/左右手齐奏）。
   - 跨页：翻页后新页的当前音高亮正常。
   - 停止：高亮全部回落黑色。
5. 性能：长曲播放期间 UI 帧率不掉（Set 查询 O(1)）。

## 验收

- 单音播放：符头、符干、符尾同色蓝；符杠(若有)黑。
- 和弦/左右手齐奏：同系统同时刻多个音全蓝。
- 符杠组内：相邻被连杠的音各自符头/符干蓝，中间的符杠横线黑。
- 停止/暂停：所有蓝回落。
- 播放流畅度不退化。

## 风险

- **活跃集合边界**：`position < startSec+durationSec` 用 durationSec（已含断奏缩短/踏板延音？取决于 plan.notes 的 durationSec 语义）。若 durationSec 是击弦时长（不含踏板延音尾），则音在"还在响"的尾巴上不再被亮——符合"正在击弦"的直觉，可接受。若要"延音尾巴也亮"，改用 `startSec <= pos < damperAt`。建议先用 durationSec，听感不对再换。
- **currentEventId 兼容**：保留单值 ref 不破坏现有消费者；新 `currentEventIds` 是新增。
- **Set 重算**：`highlightedSet` 是 computed，`props.highlighted` 变一次重建一次 Set——播放时每 tick 变，可接受（Set 构造 O(n) 一次/tick）。
- **符干重复调用 stemOf**：QC 记 `stemOf` 每音符调 4 次；本改动不增加调用，但若顺手缓存 StemInfo（`Map<eventId, StemInfo>`）可一并解。可选，不强制。
