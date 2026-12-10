# 计划：架子鼓编辑器改正五线谱打击谱（弃网格）

**日期**:2026-12-10  **类型**:UX 修正  **页面**:edition `/`（鼓视图）

## 问题

`EditorDrumScore.vue` 现在画的是**打击谱网格**（行=鼓件、列=16 分音符、点格放击）——鼓机步进编辑器,**不是谱**。用户说得对:"架子鼓谱怎么不是谱"。

## 现状（已核实，比预想好）

**谱面渲染能力已具备**:
- `scoreModel.ts:121` `Clef = 'treble'|'bass'|'alto'|'tenor'|'percussion'` —— 打击谱号已在类型里。
- `scoreLayout.ts:963` `const percussion = part.instrument?.notation === 'percussion'` —— 排版引擎已识别打击声部。
- `scoreLayout.ts:984` `const position = percussionPositionOfMidi(pitch.midi)` —— 鼓音按 `drumNotation` 的 step 定位到五线谱。
- `scoreLayout.ts:1088` 注明"鼓是 percussion"谱号。
- `drumNotation.ts`:`PERCUSSION_POSITIONS`（鼓件→step+符头形状）、`percussionPositionOfMidi`、`percussionPositionOfKind` —— 记法数据齐全（Weinberg/GM 约定）。

**缺的只是 edition 编辑器用这套渲染**:`EditorDrumScore.vue` 没复用 `layoutScore`,自己画了个网格。

## 修复方案

把 edition 鼓视图改成**正五线谱打击谱**,与 piano/guitar 一样走 `layoutScore` + 谱面渲染:

### 主视图:五线谱打击谱
- `EditorDrumScore.vue` 改为消费 `layoutScore(drumScoreAsScore)` 的产物（鼓作为 percussion Part），渲染:
  - **打击谱号**（percussion clef，两条实心斜线）。
  - **五线谱** + 小节线 + 拍号。
  - **符头按 `drumNotation` 位置画**:鼓件（kick/snare/tom）实心符头、镲（hihat/ride/crash）× 符头,落在对应 step。
  - **符干 + 符杠**（同拍相邻鼓击连杠,复用 `computeBeams`）。
  - 与 piano 的 StaffPaper/ScorePage 视觉一致。
- 复用现有 `scoreLayout` 的 percussion 分支（已实现）,不新写渲染逻辑。

### 编辑交互（在谱面上）
- **点谱面某位置加鼓击**:点击某小节某拍的某鼓件 step 位置 → 在该 (小节,拍,鼓件) 放一个 `DrumNote`。
- **点已有符头删除/选中**:点符头选中（高亮）、再点删除（复用 useScore 的选中/删除模式）。
- **拖动改位置**:拖符头改到另一拍（可选）。
- 鼓件选择:侧栏选当前要录入的鼓件（kick/snare/hihat/...）,点谱面该拍的对应位置即加。

### 网格降为可选辅助（不删）
- 网格（步进录入）对鼓有用（快速画 beat）,保留为**可选切换视图**（谱 / 网格）,默认显示谱。
- 切换按钮在鼓视图顶部（"谱面 / 步进"）。

## 改动清单

- `app/components/dom/EditorDrumScore.vue`:重写——从网格改为消费 `layoutScore` 的五线谱打击谱渲染 + 谱面点击编辑;网格作为可选子视图。
- `app/composables/drum/`:加 `drumScoreToScore(drumScore): Score`（把 DrumScore 包成 percussion Part 的 Score,供 layoutScore 消费）——若已有则复用。
- 谱面点击命中:把点击坐标 → (小节,拍 tick,鼓件 step) 的逆映射（复用 layout 的 x→tick 反查 + staff step 命中）。
- i18n:鼓视图"谱面/步进"切换文案。

## 执行步骤

1. 确认/写 `drumScoreToScore`（DrumScore → percussion Part 的 Score）。
2. `EditorDrumScore` 重写:用 `layoutScore` 渲染打击谱（谱号/符头/符干/符杠/小节线）。
3. 加谱面点击编辑:点位置 → 加 `DrumNote`;点符头 → 选中/删除。
4. 网格保留为可选视图（切换）。
5. 回归:鼓视图默认是五线谱打击谱;点谱面加击、符头位置符合 `drumNotation` 约定;播放高亮在谱面上;网格切换仍可用。

## 验收

- edition 鼓视图默认显示**五线谱打击谱**（打击谱号 + 鼓件符头在约定位置 + 符干/符杠 + 小节线）,不再是网格。
- 点谱面能加鼓击;点符头能选中/删除。
- 镲用 × 符头、鼓用实心符头（`drumNotation` 约定）。
- 网格作为可选切换仍可用。
- 与 piano/guitar 视图视觉风格一致（同一套 layoutScore）。

## 风险

- **谱面点击命中逆映射**:x 坐标 → 小节/拍 tick、y 坐标 → 鼓件 step,需要 layout 的反查;鼓件 step 是离散固定位置（`PERCUSSION_POSITIONS`）,y 命中取最近 step。
- **符头重叠**:同拍多件鼓（如 kick+hihat 同时）在同一 x 不同 step,不重叠;同件鼓同拍不会重复（数据约束）。
- **`drumScoreToScore` 转换**:确保 DrumNote 的 onset/duration 正确映射成 NoteEvent（pitches 用 `DRUM_MIDI` 的 key 作 midi,layout 用 `percussionPositionOfMidi` 反查位置）。
- **网格保留成本**:两套视图（谱/网格）要维护,但网格已存在,保留成本低;若不想维护也可删网格,只留谱——建议先保留,看用户反馈。
