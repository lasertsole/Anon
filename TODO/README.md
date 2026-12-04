# Anon 代码审查 TODO

本目录是两轮全项目代码审查的产物(2026-12-03),按文件/子系统分组,每条带 `file:line` 证据和严重度。审查覆盖 ~14k 行、66 个文件,分四区并行深读后综合。

## 文件

- [`release-blockers.md`](release-blockers.md) — **发行版 UI 阻断修复排期**(先做这两个):分页白屏 + 导航遮播放按钮。
- [`code-quality.md`](code-quality.md) — 代码质量问题:bug、类型安全、资源泄漏、重复、死代码、魔法数字、性能。
- [`design-patterns.md`](design-patterns.md) — 设计模式:GoF 23 种模式里哪些能实质性改进当前代码,以及哪里违反了某模式。
- [`fix-page-blank.md`](fix-page-blank.md) / [`fix-nav-overlap.md`](fix-nav-overlap.md) — 两个阻断 bug 的详细修复计划。

## 统计

| 严重度 | 数量(约) |
|---|---|
| 高 | ~16 |
| 中 | ~45 |
| 低 | ~40 |

## 最高优先级(真 bug / 数据正确性,先修这些)

按"影响正确性"排序,不是风格:

1. **`app/composables/dynamics.ts:48`** — `LEVEL_ORDER` 把 `mp` 与 `p` 顺序写反,渐变终点力度算错。数据 bug。
2. **`app/composables/import/lyParser.ts:290`** — 强制临时记号 `!` 把 `alter` 清零,音高从降 B 变 B 还原,与注释相反。音高 bug。
3. **`app/composables/import/midiImporter.ts:647-649`** — 声部溢出时回退 voice 0 并覆盖其 end,破坏"同声部无时间重叠"不变式。
4. **`app/components/svg/staff.vue:17-18`** — `const lineGap = props.heightPercent/5` 直接取值丢响应性,五线谱线距不随配置更新。
5. **`scripts/build-pathetique-from-ly.mjs:54`** — 给休止符写 velocity 漏 `kind!=='note'` guard,落盘 concert 文件休止符带 velocity。数据 bug。
6. **`src-tauri/Cargo.toml:24/30/31` + `package.json:49`** — Tauri 全线 RC 版本,`tauri-plugin-log` 未钉 patch,生产打包依赖未冻结轨道。
7. **`app/composables/audio/useTonePlayback.ts:51,91` + `useTonePreview.ts:40`** — `engine`/`synth` 全局单例永不 dispose,HMR/长会话下 AudioContext 节点与采样缓冲泄漏。
8. **`app/components/svg/ScorePage.vue:264-272,659-667`** — `stemOf` 每音符重算 4 次、`findNextX` O(n²),2375 音下性能负担明显。
9. **`app/composables/render/scoreLayout.ts:550`** — `durationInQuarters` 死代码(全仓无调用)。
10. **`app/components/dom/drawer.vue:31,21`** — 生产 `console.log` + 死状态 `drawerShow`。

## 设计模式最高价值项

1. **Template Method** — `useTonePlayback` 与 `useTonePreview` 结构同构(单例双检缓存 + Part+ticker 循环 + stop 清理序列),抽公共骨架可消 ~60% 重复。
2. **Composite + Visitor** — 渲染层是天然组合树,当前是 856 行单体 `ScorePage.vue`;布局树被 4 处重新遍历(slur/beam/findNextX/dynamics)。
3. **Strategy** — 谱号行为散落 `scoreLayout.ts` + `ScorePage.vue`,且 alto/tenor 支持不一致,新增谱号会崩。
4. **Command** — `useScore` 编辑操作无 undo 栈,`RepeatBar.applyDemo` 是典型批处理场景。
5. **Builder + Visitor** — `scoreFile.ts` 十二个 `canon*` 同构函数,加字段要改四处。
6. **State** — `repeatNavigation.buildPlaybackOrder` 6 步状态机散在局部变量;播放器状态散在布尔+字符串+计数器。
7. **Command/Interpreter** — `lyParser.parseCommand` 巨型 switch + `parseMusic` 135 行循环,开闭原则违反。

## 怎么用

- 改代码前先看 `code-quality.md` 对应文件的条目,按严重度从高到低。
- 设计模式条目不是"必须用",是"用了能实质性改进"——每条都标了当前问题和改法,自行判断 ROI。
- 跨文件 DRY 汇总在 `code-quality.md` 末尾。
