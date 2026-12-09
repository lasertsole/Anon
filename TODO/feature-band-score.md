# 计划：多乐器合成乐队总谱（严格遵循现实记谱规范）

**日期**:2026-12-07  **类型**:新功能（记谱引擎扩展）  **约束**:**完全符合现实乐队谱规范,不自创逻辑**——乐器顺序、移调、括号、打击谱位置一律遵循既有记谱标准。

## 目标

把已编辑完成的多个乐器谱（piano / guitar / bass / drum）合成**一份乐队总谱（conductor score / full score）**:
- 多乐器在同一谱面上纵向排列,共享时间轴(小节对齐)。
- 严格遵循现实记谱规范:乐器顺序、移调、括号分组、打击谱记法。
- 可播放(各乐器齐奏)、可导出。

## 现状（已核实）

- `scoreModel.ts:256` `Part.id = 'up' | 'down'` —— **硬编码两声部**(钢琴大谱表),不通用。
- `scoreLayout.ts`:`SystemPlacement.staffLines = { upper, lower }`、`mergeGrandStaffSystems` —— **写死双谱表**,只能排钢琴大谱表。
- `Clef = 'treble'|'bass'|'alto'|'tenor'`(`scoreModel.ts:116`)——**无 percussion(打击)谱号**。
- 无"乐队谱"概念:无多乐器聚合模型、无跨乐器小节对齐、无移调、无括号分组。

> 结论:现有排版引擎是"单钢琴大谱表专用",乐队总谱需要**把声部从 2 泛化到 N、加打击谱号、加移调、加括号、加跨乐器小节对齐**。

## 遵循的现实规范（不自创,引用既有标准）

### 1. 乐器顺序（top → bottom）
遵循**节奏组(rhythm section)总谱顺序**(爵士/商业乐队惯例,打击乐永在底部):
```
Piano（大谱表）
Guitar（单谱表）
Bass（低音谱表）
Drum Set（打击谱表）—— 永远最底
```
> 来源:节奏组总谱惯例(treble 和声乐器在上、bass 次之、percussion 最底);打击乐在底部是普遍规则(Gould《Behind Bars》及各总谱惯例)。若将来加管弦乐器,按 woodwinds→brass→percussion→rhythm 的标准顺序扩展,**不另起顺序**。

### 2. 移调（written vs sounding）
- **Piano**:音乐会音高(concert),不移调。
- **Guitar**:记谱比实际高一个八度(8vb)——标准吉他记谱惯例。
- **Bass(电贝斯)**:记谱比实际高一个八度(8vb),低音谱号——标准。
- **Drum**:非音高,无移调。
- 产出**两种谱**:
  - **Concert score(C 谱)**:所有乐器按实际音高显示(吉他/贝斯移低八度回实际)——指挥用。
  - **Transposed score**:各乐器按记谱音高显示(吉他/贝斯高八度)——演奏员读。
- 默认给 concert score;UI 切换 concert/transposed。

### 3. 括号分组（bracketing）
- **Piano 大谱表**:两谱表左用**花括号 brace `{`** 连(键盘类惯例)。
- **Guitar / Bass / Drum**:各单谱表,无花括号。
- **整系统左侧**:用**方括号 bracket `[`** 把同一行的所有乐器谱表框起(多乐器系统惯例)。
- 同类乐器多件时(如两把吉他)用次方括号分组——MVP 各一件,先不做。

### 4. 打击谱记法（drum notation）
- 用**打击谱号(percussion clef)**:两条实心斜线(neutral clef)——加 `'percussion'` 到 `Clef` 类型。
- **鼓件在五线谱上的位置**遵循通用鼓谱约定(如 Weinberg《Guide to Standardized Drumset Notation》或 GM percussion map):
  - Kick(bass drum):最低间(F 空间,五线谱底)
  - Snare:第三间(C 空间)
  - Hi-hat:最上线(F 顶线)
  - Tom1/Tom2/Floor:按音高排在中线附近
  - Cymbal(ride/crash):最上线或上加,用 × 符头(区别于鼓的实心符头)
- **不自创位置**:照上述约定映射 `DrumKind → 谱表 step + 符头形状(实心/×)`。

### 5. 小节对齐（measure alignment）
- 所有乐器共享同一**拍号 / 小节边界 / 小节数**。某乐器某小节无声 → 该乐器该小节画**全休止符**(`rest` 占满小节)。
- 小节宽度按**该小节所有乐器中内容最多的**算(`maxTicks`),保证纵向小节线对齐——这是总谱排版核心规则,不自创。

## 设计

### 模型泛化

`scoreModel.ts`:
```ts
// Part.id 从 'up'|'down' 放宽为通用 string(乐器 id),并加乐器元数据
interface InstrumentSpec {
  id: string;                 // 'piano'|'guitar'|'bass'|'drum'
  name: string;               // 显示名(i18n)
  staves: number;             // 谱表数(piano=2, 其余=1)
  clef: Clef[];               // 每谱表谱号(piano=[treble,bass], bass=[bass], drum=[percussion])
  transposition: number;      // 半音移调(guitar=-12, bass=-12, piano/drum=0)
  notation: 'pitched'|'tab'|'percussion';
}
interface Part { id: string; instrument: InstrumentSpec; measures: Measure[]; ... }
```
- 新增 `Clef = 'treble'|'bass'|'alto'|'tenor'|'percussion'`。
- 新 `BandScore`:聚合多乐器 Part,共享 tempo/timeSignature/totalTicks。
- 各乐器 Part 由各自的编辑产物转换而来:
  - piano:现 `Score` 的 up/down 两 Part → 1 个 piano Part(staves=2)。
  - guitar:`TabScore` → pitched Part(`fretToMidi` 转音高,记谱高八度)。
  - bass:现 editor `ScoreNote[]`(bass)→ pitched Part(bass 谱号)。
  - drum:`DrumScore` → percussion Part(鼓件→谱表位置,非音高)。

### 排版引擎泛化

`scoreLayout.ts`:
- `SystemPlacement.staffLines` 从 `{upper,lower}` 改 `number[][]`(N 个谱表)。
- `layoutBandScore(bandScore)`:
  - 每系统 = 一组乐器,纵向堆叠各乐器的谱表(piano 两谱表在上、guitar/bass/drum 各一谱表依次)。
  - **小节对齐**:遍历所有 Part 的同序小节,取 `maxTicks`/内容最密者定宽,所有 Part 该小节用同宽。
  - **括号**:系统左侧画 bracket;钢琴两谱表画 brace。
  - 谱号/调号/拍号:每谱表各画;拍号系统内可只画一次或每谱表画(惯例:总谱每谱表画拍号)。
- 复用 `computeBeams`/`placeMeasureEvents` 等已有纯函数(它们按单谱表工作,可直接复用)。

### 渲染

- 新 `BandScorePage.vue`(或泛化 `ScorePage.vue`):消费 `layoutBandScore` 的 N 谱表系统,画 N 行谱表/小节线/括号/谱号。
- 打击谱:percussion 谱号字形 + 鼓件按约定 step/符头(× vs 实心)。
- 移调切换:concert/transposed 在布局时按 InstrumentSpec.transposition 调音高显示。

### 播放
- `playBand(bandScore)`:把所有 Part 的音符按 onset 喂给各乐器音色引擎(piano/guitar/bass/drum 各自),齐奏。
- 复用各乐器播放适配器(`play`/`playTab`/`playBass`/`playDrum`)的时间轴,合并调度。

### 导出
- 离线渲染:`OfflineContext` 跑 `playBand` 出 WAV(各乐器音色合成)。
- 谱面导出:SVG/PDF(总谱页面)。

## 改动清单

- `scoreModel.ts`:`Part.id` 放宽 + `InstrumentSpec` + `Clef` 加 percussion + `BandScore` 聚合。
- `app/composables/band/bandScore.ts`(新):各乐器编辑产物 → BandScore Part 的转换器(piano/guitar/bass/drum → pitched/percussion Part,含移调)。
- `scoreLayout.ts`:`layoutBandScore`(N 谱表系统、小节对齐、括号);`SystemPlacement.staffLines` 改 `number[][]`。
- `app/components/svg/BandScorePage.vue`(新):N 谱表渲染 + bracket/brace + percussion 谱号 + 鼓件符头。
- `app/composables/audio/useTonePlayback.ts` 或新 `bandPlayback.ts`:`playBand` 合并调度。
- 移调:concert/transposed 切换(布局层按 transposition 调显示音高)。
- i18n:乐器名、concert/transposed 标签。

## 分阶段

### 阶段 1:模型 + 单 piano 总谱(泛化地基)
- `Part.id` 放宽、`InstrumentSpec`、`Clef` 加 percussion。
- `layoutBandScore` 先支持单乐器(piano 大谱表),验证 N 谱表泛化不破坏现有 `/score`。
- 回归:现有钢琴 concert 谱仍正常。

### 阶段 2:多乐器聚合 + 小节对齐
- `bandScore.ts` 转换器:把 piano/guitar/bass/drum 各自 Part 聚成 BandScore,共享拍号/小节边界(对齐:无声小节补全休止)。
- `layoutBandScore` 多乐器系统纵向堆叠 + 跨乐器小节同宽。
- `BandScorePage` 渲染 + bracket/brace。

### 阶段 3:移调 + 打击谱记法
- concert/transposed 切换(guitar/bass 8vb)。
- percussion 谱号 + 鼓件位置/符头(GM/Weinberg 约定)。

### 阶段 4:播放 + 导出
- `playBand` 齐奏。
- WAV 离线导出。

## 验收（按"完全符合现实"判据）

- **乐器顺序**:Piano → Guitar → Bass → Drum(顶到底),打击在底。
- **括号**:钢琴两谱表花括号、系统左侧方括号;单谱表乐器无花括号。
- **移调**:transposed 谱里吉他/贝斯记谱高八度;concert 谱里回实际音高。两种都正确。
- **打击谱**:percussion 谱号、鼓件位置符合通用鼓谱约定(kick 底/snare 中/hihat 顶/cymbal × 符头)。
- **小节对齐**:所有乐器同小节纵向小节线对齐;无声小节画全休止。
- **拍号/调号**:每谱表画(或按总谱惯例)。
- 播放齐奏:各乐器同步、音色正确。
- 导出 WAV 可用。

## 风险

- **"完全符合现实"的判据**:记谱规范有细节差异(如总谱拍号是否每谱表画、drum 位置流派不同)。计划遵循主流约定(Gould《Behind Bars》/Weinberg/GM),但实现时需对照真实总谱样本核对——建议找 1–2 份真实乐队总谱 PDF 作回归对照,不靠主观判断。
- **泛化 `Part.id`/`staffLines` 的回归面**:现有钢琴 `/score` 全靠 `up`/`down`/`upper`/`lower`,泛化要保证钢琴路径不破(阶段 1 就验)。
- **打击谱渲染**:percussion 谱号字形 + 鼓件 ×/实心符头 + 位置映射是新渲染逻辑,工作量大。
- **移调音高显示**:guitar/bass 8vb 要在布局层改音高→谱表 step 的映射(移调后音名/位置变),别只改播放。
- **跨乐器小节对齐**:不同乐器若小节数不一致(编辑时各自长度不同),需先校验/裁齐——bandScore.ts 要处理"补齐缺失小节"。
- **范围**:这是目前 plans 里仅次于第 9 项的大项,且依赖第 9 项(鼓/贝斯模型)先就位。建议第 9 项阶段 A/B 完成后再启动本项阶段 2。
