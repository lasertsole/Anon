# 计划：edition 干净起步 + 吉他谱播放对齐 + 谱文件库分 Tab

**日期**:2026-12-07  **类型**:bug 修复 + UX 重构  **页面**:edition `/`、谱文件库 `/scores`

## 三个问题

1. **吉他谱与播放对不上**：edition 的吉他(tab)视图显示 `tabScore`，但播放走 PlayerBar→`useTonePreview`→弹的是钢琴 `notes`（`useScore`），**两套数据**，所以谱面和声音不一致。
2. **edition 应干净起步**：现在默认懒加载 `assets/data/hope-flower-guitar.json`（《命运之花》64 小节）。edition 是给用户自己编辑的，piano/guitar 点开应是**空谱面**。《命运之花》应移到谱文件库当示范曲目。
3. **谱文件库无 Tab**：`/scores` 现在是平铺网格，entry 已有 `kind` 字段（piano/guitar）但没分组，应分 piano/guitar 两个 Tab。

## 现状（已核实）

### edition（`app/pages/index.vue`）
- piano/guitar 切换：`isTabView` + `showTab`；piano 视图画 `<LazySvgStaffPaper>`，guitar 视图画 `<DomEditorTabScore :score="tabScore">`。
- 默认内容：`index.vue:105` 注释"默认内容：懒加载 `assets/data/hope-flower-guitar.json`"。
- `<DomEditorTabScore>` **无播放代码**（grep 无 play/tone/preview）；播放统一走 `PlayerBar`→`useTonePreview`→消费 `useScore().notes`（钢琴 ScoreNote[]）。
- 吉他真值 `tabScore`（`tabModel.ts`，`TabNote`：string/fret/onset，`fretToMidi(staff,fret)=tuning[str-1]+fret+capo`）与钢琴 `notes` **互相独立**（`index.vue:101` 注释自承"与 /score 页吉他视图各自独立"）。

### 谱文件库（`app/pages/scores.vue`）
- `files` = entry 数组，每条有 `id`/`kind`/`title`/`composer`/`summary`。
- 已有 `kindLabel(entry.kind)` 和 `library__kind--${entry.kind}` class——**kind 字段已存在**，只是 UI 没分组。
- 无 tab/筛选控件。

### 谱文件模型（`app/composables/scoreFile.ts`）
- `EditorScoreContent`（piano：notes+marks+bpm）与 tab 谱文件各自序列化；`canon*` 校验族。

## 修复方案

### 第 1 点：吉他谱播放对齐（让播放弹 tabScore，不是钢琴 notes）

**方案 A（推荐）**：按当前视图切换播放数据源。
- `useTonePreview` / PlayerBar 的"预览/播放"在 `isTabView` 时，消费 `tabScore` 而非 `notes`。
- 加一个**适配器** `tabToPreviewEvents(tabScore): PreviewEvent[]`：遍历 `tabScore.parts[].measures[].events`，每个 `TabNote` 用 `fretToMidi(staff, fret)` 算出 midi，onset 用 `tabModel` 的 onset（tick→秒按 tabScore.tempoMap 或固定 BPM），产出 `PreviewEvent { midi, startSec, durationSec, velocity }`，喂给现有的 `useTonePreview`。
- 这样吉他视图播放的就是谱面显示的同一份 tabScore，谱听一致。
- piano 视图不变（仍弹 `notes`）。

**方案 B（备选）**：tab 视图用独立 `useTabPlayback`。重复度高（QC 已记两套播放器 Template Method 重复），不推荐——除非 tab 播放需求差异大。

> 注意 `/score` 页（ concert 谱）的吉他视图是另一套（`index.vue:101` 注释），本计划只修 edition（`/`）的 edition tab 视图，不动 `/score`。

### 第 2 点：edition 干净起步 + 移走命运之花

- `app/pages/index.vue`：去掉懒加载 `hope-flower-guitar.json` 作默认的逻辑。
  - piano 视图：`useScore` 初始为空 `notes`（空 StaffPaper，等用户点 + 加音）。
  - guitar 视图：`tabScore` 初始为空（空 TabScore，等用户录入）。
- `app/assets/data/hope-flower-guitar.json` 保留文件，改为**谱文件库条目**：在 `/scores` 的索引里登记一条 `kind:'guitar'`、title《命运之花 / 運命の華》、summary"64 小节完整编配示范"。
- 索引来源：若是硬编码列表，加这一条；若是扫描目录，把该 JSON 放进被扫描的库目录。
- 用户在库里点《命运之花》→ 打开到 edition（guitar 视图）载入该谱。

### 第 3 点：谱文件库 piano/guitar Tab

`app/pages/scores.vue`：
- 顶部加 Tab 切换：`全部 / 钢琴 / 吉他`（或只 piano/guitar 两档，无"全部"）。
- `files` 按 `entry.kind` 过滤：`filtered = activeTab==='all' ? files : files.filter(e => e.kind===activeTab)`。
- `activeTab` ref，默认 'all' 或 'piano'。
- Tab 文案 i18n：`library.tabAll`/`tabPiano`/`tabGuitar`，四语。
- 现有 `library__kind--${kind}` 标签保留（每个卡片仍标种类），Tab 是额外筛选层。

## 改动清单

- `app/composables/tab/tabPlayback.ts`（新）：`tabToPreviewEvents(tabScore)` 适配器（用 `fretToMidi` + onset→秒）。
- `app/pages/index.vue`：`isTabView` 时把 `useTonePreview` 的输入从 `notes` 切到 `tabToPreviewEvents(tabScore)`；去掉默认载入 `hope-flower-guitar.json`；piano/guitar 空起步。
- `app/components/dom/PlayerBar.vue`：播放按钮在 tab 视图时触发 tab 预览（或由 index.vue 统一分派，PlayerBar 不变）。
- `app/pages/scores.vue`：加 piano/guitar Tab + `activeTab` 过滤；登记《命运之花》条目。
- `app/composables/scoreFile.ts` 或库索引：加 `hope-flower-guitar.json` 为库条目（`kind:'guitar'`）。
- i18n 四语：`library.tabAll/tabPiano/tabGuitar` + 命运之花条目文案。

## 执行步骤

1. 写 `tabPlayback.ts`：`tabToPreviewEvents`（fretToMidi + onset→秒）+ 单测（与 `previewTimeline` 对齐）。
2. `index.vue`：tab 视图播放切到 tab 适配器；piano 视图不变。
3. 回归吉他视图：显示的 tab 与播放的音逐一对应（点某个音听到对应音高/时机）。
4. `index.vue`：去默认载入命运之花；piano/guitar 空起步。
5. `scores.vue`：加 piano/guitar Tab + 过滤；登记命运之花为库条目。
6. 回归：edition 打开是空谱；库里有 piano/guitar 两 Tab；点命运之花→edition guitar 视图载入该谱并能播放对齐。

## 验收

- **第 1 点**：edition 吉他视图，点播放听到的与谱面显示的 tab 逐音一致（音高=定弦+品、时机=onset）。
- **第 2 点**：edition 首次打开（piano 或 guitar）是空谱，无预填内容；命运之花不再默认出现。
- **第 3 点**：`/scores` 有 piano/guitar（+全部）Tab，切换过滤正常；命运之花在 guitar Tab 下可见；点开载入 edition。
- piano 视图播放不受影响（回归）。

## 风险

- **tab onset→秒**：`tabModel` 的 onset 是 tick 还是秒？需确认 `tabScore` 有 tempoMap/PPQ；若无，用 edition BPM 固定换算。`tabToPreviewEvents` 要处理。
- **tab 视图与 piano 视图共用 PlayerBar**：PlayerBar 当前绑 `notes`；切视图时要切数据源，注意 `isPlaying` 中途切换的停止/重启。
- **空起步的 `useScore.restore`**：localStorage 里可能还存着旧命运之花；首次进入若 localStorage 有值会 restore 回来——需决定空起步是否清 localStorage，或加"恢复上次编辑"与"新建空谱"两条路径。建议：保留 localStorage 恢复（用户上次编辑），但移除"默认载入示范谱"的代码路径；示范谱只在库入口可达。
- **库索引格式**：若是硬编码数组，加一条即可；若是目录扫描，需把 JSON 放对位置并确保 `kind` 字段在库索引生成时被识别为 guitar。
- **`/score` 页吉他视图**：本计划不动，但若 `/score` 也有同样的"显示 vs 播放"分离，后续单独修。
