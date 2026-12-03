# 设计模式审查

GoF 23 种模式里哪些能**实质性改进**当前代码,以及哪里违反了某模式。每条带 `file:line` + 当前问题 + 改法。不是"没用某模式就当问题"——只在模式真能改进时才提。审查日期 2026-12-03。

---

## 1. Template Method — 消除两套播放器重复

- **位置**:`app/composables/audio/useTonePlayback.ts:102-113,226-263` 与 `app/composables/audio/useTonePreview.ts:69-77,202-232`
- **模式**:Template Method
- **问题**:两个播放器结构同构:`ensureXxx()` 单例+Promise 双检缓存、`ActiveXxx` 运行期状态(part/ticker/cursor/timeline)、`stop()` 的 try/catch 清理序列(part.stop().dispose()→transport.stop().cancel(0)→releaseAll())、`installDiagnostics()` 钩子、Part+ticker 的"推进 cursor 高亮 + 到点 stop"循环(useTonePlayback:234-254 与 useTonePreview:214-230 是同一算法两副本)。教科书级重复。
- **改法**:抽 `abstract class ToneSequencePlayer<TEvent>`,固定模板:`abstract buildPart(events)`/`abstract trigger(event,time)`/`abstract makeEngine()`,基类提供 play/stop/tick 公共骨架 + installDiagnostics。两子类填差异(采样器 vs 单音 Synth)。消 ~60% 重复,ticker 周期/cancel 语义/dispose 顺序只一处维护。

## 2. State — 播放状态机散在布尔+字符串+计数器

- **位置**:`useTonePreview.ts:31,88,91-94,139-140,189,229` 与 `useTonePlayback.ts:27-34,115,185-188,203-211,253`
- **模式**:State
- **问题**:状态由 `isPlaying:boolean` + `active:ActiveXxx|null` + `lastStopReason:string`('none'/'manual'/'end...') + `previewVoices`/`triggeredNotes` 拼出,转换散落 play/stop/ticker/Part 回调多处。`stop()` 的 reason 字符串是手工状态枚举坏味道;`play()` 还要在 await 后回查 `if(!isPlaying.value) return`(useTonePlayback:211/useTonePreview:196)防"await 期间被 stop"竞态——正是状态机无显式 transition 守卫的症状。
- **改法**:显式状态 `Idle|Starting|Playing|Stopping`,转换集中在一个 `transition(event)` 方法,Starting→Playing 自动忽略过期 stop、Stopping 拒绝新 play。消除"await 后手动查 isPlaying"补丁。

## 3. Strategy — sampler-vs-synth 触发分支

- **位置**:`useTonePlayback.ts:118-133`
- **模式**:Strategy
- **问题**:`triggerNote` 里 `if(sampler.loaded) sampler.trigger... else synth.trigger...`,声源选择与触发逻辑耦合,兜底写死。加第三种源(离线渲染/调试方波)要改函数。
- **改法**:`interface Voice { trigger(pitch,dur,time,vel); releaseAll(); dispose() }`,`SamplerVoice`/`SynthVoice` 实现,`ActivePlayback` 持当前 voice,`VoicePolicy`(如 `FallbackVoice(sampler,synth)`)决定委托。`triggerNote` 退化为 `voice.trigger(...)`。配合 Template Method 更干净。

## 4. Adapter(违反)— `ProbeEffect` 畸形适配器

- **位置**:`app/composables/audio/toneProbe.ts:43-47,69,195-205`
- **模式**:Adapter(当前违反)
- **问题**:`ProbeEffect` 本意把 BitCrusher/Freeverb 等异构效果器适配成统一 connect/toDestination/dispose 接口,思路对。但实现用 `connect:(node:never)=>unknown` + `as unknown as ProbeEffect` + `synth.connect(fx as never)`,类型系统完全关掉,适配器形同虚设——任何错误签名都过。
- **改法**:`connect` 接收 `Tone.InputNode`(或效果器实际接受类型),工厂返回 `Tone.InputNode & {dispose}`,去掉所有 `as never`/`as unknown`。适配器才真提供类型安全。

## 5. Observer(违反)— mitt 事件总线空转

- **位置**:`useTonePreview.ts:22-24,168-169,190,227-228`
- **模式**:Observer(当前违反)
- **问题**:`PLAYER_NOTE_EVENT`/`PLAYER_STATE_EVENT` 全仓无监听者(已搜索),却持续 emit。Observer 契约是"有订阅才通知";空转 emit 是误用,也是死代码。
- **改法**:删两事件及 emit;未来 UI 高亮同步用已有 `currentNoteId`/`isPlaying` 响应式 ref(State 推送),非事件总线——这本来就是 ref 存在的目的,当前重复了两套通知机制(ref + mitt)。

## 6. Composite — 渲染层天然组合树,当前是单体

- **位置**:`app/components/svg/ScorePage.vue:1-348`(856 行)
- **模式**:Composite
- **问题**:渲染层是"谱面→系统→小节→事件→音高"组合树,却是一个扁平巨型组件,五线谱/谱号/调号/拍号/小节线/符杠/音符/加线/休止/临时记号/符干/符尾/附点/连音/装饰音/延音线/slur/力度全在一层 v-for。无法分治测试、无法按需 memo、`stemOf` 重复计算是其后果。
- **改法**:拆 `<ScoreSystem><StaffLines/><ClefGlyph/><KeySignature/><TimeSignature/><Measure><BeamGroup/><NotePlacement/><RestGlyph/>...</Measure></ScoreSystem>`,每子组件接自己的 placement 切片。Composite 让"统一画一组"与"单元素画法"递归复用。

## 7. Visitor — 布局树被 4 处重新遍历

- **位置**:`ScorePage.vue:676-751`(slurPaths)/`:477-490`(beamIndex)/`:659-667`(findNextX)/`:759-784`(dynamicsIn),`scoreLayout.ts` 已产出 ScoreLayout→systems→measures→events 树
- **模式**:Visitor
- **问题**:每个功能都重新 `for system of systems for measure of system.measures for placement of measure.events`,无遍历抽象。`findNextX` 的 O(n²) flatMap 也是其后果。
- **改法**:`walkLayout(layout, visitor)` 一次遍历产出 `{slurNodes, beamIndex, nextXMap, dynamicAnchors}`,各 computed 共享。预建 `Map<eventId,nextX>` 消解 O(n²)。

## 8. Strategy — 谱号行为散落 + alto/tenor 支持不一致

- **位置**:`scoreLayout.ts:163-190`(BOTTOM_LINE_DIATONIC 表 + staffStep)、`ScorePage.vue:395-407`(clefUrl/clefTop/clefHeight 按 clef==='bass' 分支)、`ScorePage.vue:561-593`(FLAT_STEPS/SHARP_STEPS 只支持 treble/bass)
- **模式**:Strategy
- **问题**:每种谱号的行为(底线全音阶序、图形资源、top/height、调号位置表)分散在纯函数与组件里,且 `FLAT_STEPS/SHARP_STEPS` 只覆盖 treble/bass 而 `BOTTOM_LINE_DIATONIC` 已支持 alto/tenor——能力不一致,新增 alto 谱号时组件侧会崩。
- **改法**:`interface ClefStrategy { bottomLineDiatonic; glyphUrl; glyphTop(firstLineY,lineGap); glyphHeight(lineGap); flatSteps; sharpSteps }`,按谱号注册实例,`staffStep`/`ScorePage` 统一查 strategy。一处扩展全链生效。

## 9. Decorator — 音符装饰层平铺 v-if

- **位置**:`ScorePage.vue:236-321`、`Note.vue:1-51`
- **模式**:Decorator
- **问题**:一个音符渲染里嵌套 6 层 `<template v-if>`(accidental/stem/flags/dots/tuplet/grace/tie)。新增一种装饰(如断奏点)必须再插一层 v-if。
- **改法**:`NoteRenderer` 基础符头被 `AccidentalDecorator`/`DotDecorator`/`TieDecorator` 逐层包装,各自独立。与 Composite 配合。

## 10. Strategy — 图元 path 构造用 switch/巨型字符串

- **位置**:`ScorePage.vue:626-642`(restPath 按 symbol.name 分 whole/half vs quarter)、`:645-656`(tiePath)、`:787-794`(bracePath)
- **模式**:Strategy
- **问题**:每种图元的 path 构造是独立可换算法,却全塞进同一个 `<script setup>`。
- **改法**:`interface GlyphRenderer { path(ctx): string|null }`,按图元类型注册,组件只做 `renderer.path(...)`。

## 11. Command — 编辑操作无 undo

- **位置**:`app/composables/useScore.ts:228-289`(addMark/toggleMark/removeMark/clearMarks)、`RepeatBar.vue:95,179-184`(applyDemo 先 clearMarks 再连加 4 个)
- **模式**:Command
- **问题**:所有编辑操作直接 mutate `marks` ref,`clearMarks` 一键全清无法 undo。`applyDemo` 正是 Command 批处理典型场景。
- **改法**:每个编辑动作封装 `{do(),undo()}` Command,维护栈。RepeatBar.applyDemo 成为一个 macro command。

## 12. Builder + Visitor — scoreFile canon* 样板族

- **位置**:`app/composables/scoreFile.ts:310-604`(十二个 canon* 同构函数)、`:613`(deriveScoreStats 另一套遍历)
- **模式**:Builder(构造)+ Visitor(校验/统计)
- **问题**:十二个 `canonX`(asRecord→逐字段校验→组装)既校验又构造,职责混合。加字段(NoteEvent 加 ornament)要同时改 canonEvent/canonStats/deriveScoreStats/序列化四处。
- **改法**:Builder(`ScoreBuilder`/`MeasureBuilder`)集中 id 生成/onset 计算/默认值;Visitor(`ValidationVisitor`/`StatsVisitor`)遍历校验与统计。canon* 退化为 `visitor.visit(raw)`。lyParser/midiImporter 也复用同一套 Builder,消除两处各自 id 拼接。

## 13. Builder — 两个导入器的 NoteEvent 构造重复

- **位置**:`midiImporter.ts:658-668` vs `lyParser.ts:417-426`
- **模式**:Builder
- **问题**:两处手写 NoteEvent 字面量,id 拼接规则不同(midi `n-${partId}-${index}-${voice}-${len}` vs ly `n-${partId}-${measure}-${cursor*384}-${voice}`),onset 计算分散。
- **改法**:`NoteEventBuilder` 统一 id 生成(计数器/UUID)、onset 计算、跨小节拆分。两导入器都调 `builder.note()/rest()/chord()`。与第 12 条的 Builder 合并。

## 14. Command/Interpreter — lyParser 巨型 switch + 循环

- **位置**:`app/composables/import/lyParser.ts:717-801`(parseCommand switch)、`:805-940`(parseMusic 135 行循环)
- **模式**:Command/Strategy(命令分发表)+ Composite/Interpreter(解析节点树)
- **问题**:`parseCommand` 一个 switch + 内嵌正则分发十余种命令(\times/\grace/\trill/\fermata/\clef/\key/\time/\partial/\bar/\property/\override/\revert/\set),每 case 逻辑各异,新增命令改 switch,开闭原则违反。`parseMusic` 135 行循环靠 char 分派到各 parseX,各 parseX 直接 mutate Stream(推进 cursor/pushEvent/改 tuplet 栈),时间推进/跨小节拆分/装饰音收集全揉在副作用里,无法对单个构造单独测试。
- **改法**:① Command 分发表:`interface CommandHandler { try(stream,scanner,ctx):boolean }`,`Map<string,CommandHandler>` 注册,\property/\override 共用 SkipToLineEndHandler,parseCommand 退化为查表+默认 warning。② Composite+Interpreter:先扫描成节点树(NoteNode/RestNode/ChordNode/TupletNode/GraceNode/SimultaneousNode),再由 TimeWalker 遍历产出 NoteEvent,emit 跨小节拆分下沉到 Interpreter,与 midiImporter 共用 splitAcrossMeasures。

## 15. State — repeatNavigation 6 步状态机

- **位置**:`app/composables/repeatNavigation.ts:73-193`(buildPlaybackOrder)
- **模式**:State
- **问题**:播放顺序由 jumped/ending/codaTaken/passes 四个散落局部变量 + 6 步编号 if 控制,状态转移靠注释编号。新增记号(如 D.S. al Fine with Coda)要在正确编号步骤插 if,状态空间隐式扩张。
- **改法**:`PlaybackState`(NormalPlay/InRepeat/AfterDaCapo/InCoda),每状态实现 `handle(here):{action,nextState}`,ending/codaTaken 成状态对象字段。转移集中可见。

## 16. Strategy — dynamics 记号种类分派

- **位置**:`app/composables/dynamics.ts:121-164`(createDynamicShape 主循环 if kind==='level'/if 'accent'/if 'ramp')
- **模式**:Strategy
- **问题**:三段并列 if,accent 内特判 fp,ramp 内特判方向。加一种记号(<发夹/sfp)要循环里插 if。
- **改法**:`Map<DynamicKind, MarkStrategy>`,每 Strategy 实现 `apply(mark,ctx)` 读写 points/accents/currentLevel。循环退化为 `strategies.get(mark.kind)?.apply(mark,ctx)`。

## 17. Visitor — 合并 .ly 抽取事件到 Score

- **位置**:`app/composables/import/articulations.ts:56-104`、`lyNotation.ts:76-134,150-213`
- **模式**:Visitor
- **问题**:`applyNotations`/`applyClefMarks`/`applySpellingMarks` 三个都是"按(part,measure,offset)定位事件→就地改字段"的同构遍历,各自写一遍 byIndex 分组 + 容差匹配 + missed 计数。
- **改法**:`ScoreMarkVisitor` 提供"按(part,measure,offset)找最近事件"通用遍历,每合并器只实现 `visit(event,mark)` 字段改写。消三份 byIndex/missed/tolerance 样板。

## 18. Singleton(违反懒初始化)— staffConfig

- **位置**:`app/composables/staffConfig.ts:1-6`
- **模式**:Singleton(已用,但急切实例化)
- **问题**:`private static instance = new StaffConfig();` 模块加载时触发 ref()/computed(),SSF/SSR 下 reactivity scope 未建时 computed 依赖收集异常。
- **改法**:懒初始化(`getInstance` 首次 `instance ??= new StaffConfig()`),或改 `useStaffConfig()` composable(Nuxt 更自然,状态随 app 实例)。

## 19. Factory(已雏形)— 效果器探针表

- **位置**:`app/composables/audio/toneProbe.ts:195-208`(effectProbes 数组)
- **模式**:Factory(已部分实现)
- **问题**:思路正确(简单工厂表),但因 ProbeEffect 类型畸形(见第 4 条)失去工厂的类型价值。
- **改法**:配合第 4 条修好 ProbeEffect 后即合格 Factory 注册表,无需大改。

## 20. Factory/Helper — measureStartTicks 单一来源缺失

- **位置**:`tests/dynamics.test:28`/`audioScheduler.test:32`/`scoreFile.test:176`/`build-score-file:57`/`build-pathetique:40`/`report-numbers:18`(6 处手抄)
- **模式**:Factory/Helper
- **问题**:`build-score-file:57` 已抽 `function measureStartTicks(score)` 但只本文件用未导出。`scoreModel.ts:247` 已有 `measureStartTick(FIXTURE,i)`(scoreModel.test:127 验证过)——模型层有能力,众人却在测试里手抄循环。
- **改法**:把 `measureStartTick`/`measureStartTicks` 提升为可复用导出,测试与脚本统一 import。

## 21. Template Method — concert 文件生成器行为分叉

- **位置**:`scripts/build-score-file.mjs:90-107` vs `scripts/build-pathetique-from-ly.mjs:51-59`
- **模式**:Template Method
- **问题**:两脚本都把力度曲线写进 velocity,但 build-pathetique:54 漏 `kind!=='note'` guard(给休止符写 velocity)——复制粘贴改一半的典型症状。
- **改法**:抽 `writeVelocityIntoScore(score,shape)`(含 guard)+ `buildConcertFile(score,{dynamics,source})` 共享步骤;两脚本只覆写"Score 从哪来"(MIDI import vs parseLy)。结构上消除分叉。

## 22. Strategy — 报告脚本双胞胎

- **位置**:`scripts/report-numbers.mjs` vs `scripts/report-numbers-p3.mjs`
- **模式**:Strategy/Template Method
- **问题**:90% 结构相同,只有"采集哪些指标"不同。p3 内联 count()/far()/absurd() 与 clefImport.test:119 的 countAbsurd 近副本。
- **改法**:`reporters={p1:collectP1,p3:collectP3}`,主入口 `node scripts/report-numbers.mjs <phase>` 分派;合并 stats 工具。

## 23. Builder — 测试夹具

- **位置**:`tests/scoreFile.test.mjs:56-69(fixtureScore)`/`:72-92(sampleEditorContent)`/`:209-211(parsePatched)`/`:237-303`(8 个坏文件用例各自深拷贝)
- **模式**:Builder + Factory
- **问题**:`sampleEditorContent()` 返回固定字面量,改坏用例每次重抄 `{id,midi,...}`;8 个坏文件用例各自 `{...file,editor:{...file.editor,notes:[...]}}` 深拷贝,重复且易错。
- **改法**:`editorContent().withNote({midi:200}).build()` Builder;`mutate(base,patch)` Factory 泛化"取 good→应用 patch→parse"。

## 24. Strategy — read-midi-notes 二分查找替换线性

- **位置**:`scripts/lib/read-midi-notes.mjs:86-94`(near() 线性扫描)
- **模式**:Strategy(查找策略)
- **问题**:ticks 已排序(line 85 .sort()),near 却 O(n) 线性扫 + continue/break。
- **改法**:lowerBound/upperBound 二分定位窗口起点,O(events×ticks)→O(events×log ticks)。

## 25. Strategy — run-layer summary 解析分派脆弱

- **位置**:`tests/run-layer.mjs:79-93`(parseNodeTestSummary/parseCustomSummary)、`:128`(`isCustom = index>0 || layer.files.length===0`)
- **模式**:Strategy(两 parser),但分派用位置启发式
- **问题**:分派应由"子进程是什么"决定,而非"在 results 数组第几位"。当前在某层有多个 --test 批次或 scripts 排在 files 前时会静默用错 parser,计数归零。`parseCustomSummary` 整个为 repeatNavigation.test 一个例外文件存在,属"为特例污染通用 runner"。
- **改法**:`run()` 返回带 `{kind:'node-test'|'custom'}`,parser 按 kind 选;repeatNavigation.test 改写成 `node:test` 的 describe/it,删 parseCustomSummary 及 isCustom 启发式。

---

## 模式覆盖速查

| 模式 | 出现处 | 建议 |
|---|---|---|
| Template Method | 播放器双胞胎(1)/concert 生成器(21) | 抽公共骨架 |
| State | 播放状态机(2)/repeatNavigation(15) | 显式状态+transition |
| Strategy | Voice(3)/Clef(8)/Glyph(10)/dynamics(16)/查找(24)/报告(22)/run-layer(25) | 分发表/策略对象 |
| Adapter(违反) | ProbeEffect(4) | 修类型,去掉 as never |
| Observer(违反) | mitt 死事件(5) | 删 emit,用 ref |
| Composite | 渲染树(6)/lyParser 节点树(14) | 拆组件/建树 |
| Visitor | 布局树遍历(7)/scoreFile 校验(12)/.ly 合并(17) | 统一遍历 |
| Decorator | 音符装饰层(9) | 包装链 |
| Command | 编辑 undo(11)/lyParser 命令(14) | 命令栈/分发表 |
| Builder | NoteEvent(13)/scoreFile(12)/测试夹具(23) | 构造器集中 |
| Singleton(违反) | staffConfig(18) | 懒初始化/composable |
| Factory | 效果器探针(19)/measureStartTicks(20) | 正式化/导出 |
| Interpreter | lyParser(14) | 节点树+TimeWalker |

未出现的模式(Abstract Factory/Bridge/Composite 已用/Flyweight/Memento/Prototype/Chain of Responsibility/Mediator/Responsibility Chain)——不是缺陷,本项目场景用不上,不强求。
