# 修复计划：分页非首页谱面白屏（内容画在 viewBox 之外）

**日期**:2026-12-04  **严重度**:高（发行版桌面端任意翻页即触发，非首页整页空白）  **状态**:已用 CDP 直连运行中的 `anon-score.exe` 实测确认

## 现象

`anon-score.exe` 桌面发行版：第一页谱面显示完好，点 `›` 翻到任意后续页 → 整页空白（谱面消失），但工具栏、页码、播放按钮都在。

## 实测确认（不是读码推测）

通过 WebView2 CDP 端口直连运行中的 Tauri webview，量了实际 DOM 几何：

- 当前页（第 11 页）`<svg class="score-page">` 的 `viewBox = "0 0 1200 543.2"`（Y 视口范围 0..543）。
- 该页第一个系统组 `<g>` 的 `getBoundingClientRect().y = 5333`——**实际画在 Y=5333**。
- 四个系统组的 `transform` 全是 `translate(0 9)`，只加了 `topOffset`（lineGap=9），**没减本页首系统的全局基线 Y（≈5324）**。
- 结论：非首页的系统都落在 Y≈5333，远在 viewBox 0..543 之下，被整体裁掉 → 白屏。首页 `fromSystem=0`、基线 Y=0，恰好不触发。

## 根因

`app/composables/render/scoreLayout.ts:412` 每个系统的 Y 是**全局累计**的：

```ts
const y = systems.length * systemHeight;   // 系统 0 → 0，系统 4 → 4×H，系统 28 → 28×H…
// staffLines 也都带这个全局 Y
```

`app/components/svg/ScorePage.vue` 分页时只 **slice 系统**（page N 取系统 `[N*4, N*4+4)`），但渲染位移是固定 `topOffset`，没补偿全局基线：

```vue
<!-- ScorePage.vue:63-66 -->
<g v-for="system in systems" :transform="`translate(0 ${topOffset})`">
```

```ts
// ScorePage.vue:446 height 是页内高度
const height = computed(() => systems.value.length * layout.value.systemHeight + lineGap.value * 3 + topOffset.value);
```

```html
<!-- viewBox 永远从 Y=0 起 -->
<svg :viewBox="`0 0 ${width} ${height}`">
```

于是 page N 的系统带着全局 Y（`N*4*systemHeight`）+ 仅 `topOffset` 的位移，落到 viewBox 之外。`systemHeight ≈ 126.8`，第 2 页就偏 ~507，越往后越远。

## 修复方案

**主修（一行 + 一个 computed）**：位移减去本页第一个系统的全局 Y。

```diff
// app/components/svg/ScorePage.vue
+ const baseY = computed(() => systems.value[0]?.y ?? 0);
```
```diff
- <g v-for="system in systems" :transform="`translate(0 ${topOffset})`">
+ <g v-for="system in systems" :transform="`translate(0 ${topOffset - baseY})`">
```

依据：`scoreLayout.ts:470` 已把 `y` 写进 system 对象，`mergeGrandStaffSystems`（`scoreLayout.ts:554`）用 `...system` 保留了 `y`，`systems.value[0].y` 直接可取。

验算：
- 首页 `baseY = 0` → 位移 = `topOffset - 0 = topOffset`（与现状一致，不破坏首页）。
- 第 11 页 `baseY ≈ 5324` → 位移 = `9 - 5324 = -5315` → 系统从 Y=5333 落到 18（≈ topOffset，进入 viewBox 0..543）。
- 任意页同理：本页首系统落到 `topOffset`，后续系统依次排在下方，全部进入 viewBox。

**附带加固（非本次崩，但跨页迟早炸）**：`ScorePage.vue:742` slur 配对的非空断言。

```ts
// 当前：
const system = systems.value.find(item => item.index === n.system)!;
const top = system.staffLines[n.staff === 0 ? 'upper' : 'lower'][0]!;
```
```ts
// 改为找不到就跳过（跨页 slur 漏画半条，不崩）：
const system = systems.value.find(item => item.index === n.system);
if (!system) continue;
const lines = system.staffLines[n.staff === 0 ? 'upper' : 'lower'];
const top = lines[0];
if (top === undefined) continue;
```

## 执行步骤

1. `app/components/svg/ScorePage.vue`：加 `baseY` computed，改 `<g>` 的 `:transform`。
2. （可选）同文件 `slurPaths` 的 `:742-743` 两处 `!` 改为守卫跳过。
3. 回归：
   - 首页（page 1/14）谱面、标题区、播放按钮——与改前一致。
   - 逐页翻到 2..14：每页谱面都应可见，谱号/调号/小节线/音符/力度都在。
   - 翻回首页，再翻任意页，反复——无白屏、无错位。
   - 播放期间自动翻页（`activeMeasure` watcher）——翻到的页也正确。
4. 重新打包 Tauri 发行版（`src-tauri` build），用新 `anon-score.exe` 复测。

## 验收（用本次的 CDP 方法复测）

- 任意页：`document.querySelector('svg.score-page').getAttribute('viewBox')` 仍为 `0 0 1200 <页高>`。
- 任意页第一个系统组 `getBoundingClientRect().y` 落在 `< topOffset + lineGap`（即贴近视口顶，不再 ≈5333）。
- 所有页的 `transform` 不再全是 `translate(0 9)`，而是 `translate(0 <topOffset - baseY>)`（首页 9，后续页负值）。

## 风险

- `systems.value[0]` 理论上可能为空（slice 切到空）→ `baseY = 0`，位移 = `topOffset`，空页空 SVG，不崩（与现状一致）。
- `topOffset` 在首页是 `lineGap*11`（标题区）、非首页是 `lineGap`；`baseY` 是全局 Y，两者相减后首页系统落在 `lineGap*11`（标题下方）、非首页落在 `lineGap`（顶部留一格）——与设计意图一致。
- 若将来 `layoutScore` 改成页内相对 Y（另一种修法），本 `baseY` 修正可移除；两套修法不要叠加。

## 关联

- `TODO/code-quality.md` 已记 `ScorePage.vue` 超大单体、`stemOf` 重算、`findNextX` O(n²) 等——本次只修白屏，不顺手重构。
- `TODO/fix-nav-overlap.md` 是另一处 UI 修复（导航遮播放按钮），与本bug独立。
