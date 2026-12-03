# 代码质量问题

按子系统分组。每条带 `file:line` + 严重度(高/中/低)。审查日期 2026-12-03。

---

## 音频层

### `app/composables/audio/useTonePlayback.ts`

- **[高] 资源泄漏:engine 全局单例永不 dispose** — `:51,91`。`engine`(含 master Volume/Sampler/PolySynth/transport)创建后常驻,无 dispose/teardown,`stop()` 只销毁 `part`。HMR/长会话下 AudioContext 节点与采样缓冲不回收。应提供 `disposeEngine()` + `onScopeDispose`。
- **[中] `samplesReady` 与 `sampler.loaded` 双真相源** — `:32,79-84,125`。UI 看 `samplesReady`(onload/onerror 设),触发时看 `sampler.loaded`,加载中途/逐个加载时不同步,UI 显示就绪却走合成器。应统一一个来源。
- **[中] `transport.cancel(0)` 语义可疑** — `:215,172`。传 0 依赖"0 在过去所以全清"的隐含行为,应 `transport.cancel()` 或 `Tone.now()`。
- **[中] `triggeredNotes` 在 try 前自增** — `:123-132`。`triggerAttackRelease` 抛错被 catch 吞,计数仍+1,诊断高估。应放成功路径后。
- **[低] 魔法数字密集** — `:61,66-69,76-77,120,230,232,253,254,277,283`。-4dB/-6dB/maxPolyphony=48/attack 0.002/release 0.4/0.03/+0.05/0.2/50ms/15000/100。应抽常量。
- **[低] `preloadSamples` 轮询 busy-wait** — `:277-289`。100ms 轮询最多 15s,可改造 onload/onerror 的 Promise。
- **[低] `cursor` 初始 -1 边界半死代码** — `:261`。正常 cursorBase=0,-1 分支几乎不可达。

### `app/composables/audio/useTonePreview.ts`

- **[高] 重复定义 `PreviewEvent` 接口,遮蔽导入** — `:18,80-86`。行 18 从 `./previewTimeline` 导入 `type PreviewEvent`,行 80-86 又声明同名本地接口,导入成死导入。删本地接口。
- **[高] `PLAYER_NOTE_EVENT`/`PLAYER_STATE_EVENT` 死事件** — `:22-24,168-169,190,227-228`。注释自承"没人监听",全仓确认无消费者,每次播放多次 emit 污染 mitt 总线。删常量与 emit。
- **[中] `synthTone` 声明在 `ensureSynth` 之后却用 `!` 断言** — `:45,67`。靠 TDZ/调用时序保证正确,掩盖了 synth 与 synthTone 强耦合不变量。应移到 synth 旁声明或用对象统一持有。
- **[中] `stop()` 清空 `lastPlayedMidi` 与 `playNote` 语义冲突** — `:167`。键盘弹奏设 lastPlayedMidi 显示音名,序列播完 stop 清空,语义模糊。
- **[中] `previewVoices` 在 ensureSynth 前自增** — `:124`。同 useTonePlayback,加载失败计数虚高;且被 playNote 和 Part 回调两路混用。
- **[中] `synth` 全局单例永不 dispose** — `:40,49-54`。同 engine 泄漏。
- **[低] 轮询周期不一致** — `:230` 用 40ms vs `useTonePlayback:254` 用 50ms。统一常量。
- **[低] 魔法数字** — `:27,126,51-52,131`。0.72/0.25/1.2/-6dB/envelope 参数。

### `app/composables/audio/playbackPlan.ts`

- **[中] 延音线合并 O(n²)** — `:212`。`[...merged].reverse().find(...)` 每个音复制整个 merged 再线性找同音高。应 `Map<midi, RawVoiceNote>` O(n)。
- **[中] `measureStart` 只取 `parts[0]`,假设全声部小节时序一致** — `:152-157`。多声部小节长/拍号不同时其它声部时间算错。应按声部独立建或断言统一。
- **[中] 断奏双重缩短** — `:226,125`。行 226 `*staccatoRatio`(0.5),`pianoDamperSec` 再 `*0.5`,最终击弦=原时值×0.25。两处魔法 0.5 协同,应集中一处命名。
- **[低] `noteCount` 冗余字段** — `:53,278`。恒等于 `notes.length`。
- **[低] 装饰音力度魔法 0.85** — `:258`。无常量化无注释。
- **[低] `endTick` fallback 路径绕** — `:270-272`。`to=Infinity` 时 `get(Infinity)` 返回 undefined → fallback,结果对但可读性差。

### `app/composables/audio/toneProbe.ts`

- **[中] Sampler 探针超时分支不 dispose** — `:171-185`。setTimeout 8s 后只 resolve,sampler 未释放,onload/onerror 可能永不触发,泄漏。应超时分支 `sampler.dispose()` + settled 标志。
- **[中] `playback` 字段 `Record<string,unknown>` + 反复 `as`** — `:39,253-306`。类型安全靠手写断言。应定义 `interface PlaybackProbeResult`。
- **[中] `ProbeEffect.connect: (node: never)=>unknown` 类型逃逸** — `:44-47,69`。`synth.connect(fx as never)` 关掉类型校验。应接收 `Tone.InputNode`。
- **[中] 直接 `import('tone')` 绕过统一加载器 `loadTone()`** — `:163,58`。破坏"唯一 Tone 加载入口"不变量,探针结果可能与真实链路不一致。
- **[低] 探针 sine vs 真实 triangle** — `:66` vs `useTonePreview:50`。首响延迟对比时 envelope/release 行为差异影响指标可比性。
- **[低] 魔法数字** — `:71,73,184,250,282,284,322`。

### `app/pages/tone-probe.vue`

- **[中] `postTo` 参数无校验,任意 URL fetch** — `:62-71`。query 取 post 直接 POST,可向第三方发数据(含 navigator.userAgent)。应校验 127.0.0.1/localhost。
- **[低] 卸载时探针仍在后台运行** — `:78-80`。无 onUnmounted 取消。
- **[低] `json` 初始值 `'running...'` 与 report 类型耦合** — `:46-47`。状态文案混入数据通道。

---

## 谱面模型 + 导入

### `app/composables/dynamics.ts`

- **[高] `LEVEL_ORDER` 排序错误,mp 与 p 互换** — `:48`。`['pp','mp','p','mf','f','ff']`,但 `LEVEL_VELOCITY`(:38-45)是 pp:26/p:50/mp:64,正确应为 `['pp','p','mp','mf','f','ff']`。`stepLevel`(:91-96)按数组下标"上一档/下一档",从 p 升一档跳到 mf(跳过 mp),从 mp 降一档落到 pp(跳过 p)。影响所有 ramp 找不到目标档位的回退(:151-158)。**数据 bug。**
- **[中] `velocityFor` 突强容差过大** — `:189`。`tpq/4`(十六分音符)做命中窗口,和弦内多音被抬高、相邻音误命中。
- **[低] `tpq/4` 容差在 markAt/velocityFor 两处重复** — `:189,199`。应抽常量。

### `app/composables/import/lyParser.ts`(1157 行,重点)

- **[高] 强制临时记号 `!` 把 alter 改成还原** — `:290`。`if (matchRaw('!')) alter = 0;` 对 `bes!` 把刚设的 alter=-1 清零,音高从降 B 变 B 还原。注释(:66,305-306)说 `!` 是"强制画出记号,不改变音名",实现相反。`accidentalFor`(:388-391)连锁出错。应:保留 alter 不变,仅设 forced=true。**音高 bug。**
- **[中] `pickupTicks` 硬编码 1536 判弱起** — `:1137-1139`。1536=4×384,换拍号/PPQ 即失效。
- **[中] BPM 216 硬编码** — `:1129`。`60_000_000/216`,不从 `\tempo`/MIDI tempo map 取。
- **[中] `parseSimultaneous` 用 `measureIndex*16+cursor` 混单位** — `:707`。小节号×16+四分音符数拼标量选"最远"分支,16 是 2/2 每小节 4 拍的近似,换拍号即错。
- **[中] `parseMusic` 单函数 ~135 行、9 主分支、深嵌套** — `:805-940`。`-` 分支(:893-913)3 层 if/else,与 `^`/`_` 分支(:879-892)高度重复。
- **[中] `keySignatureAlter` 与 pitchSpelling.ts 重复实现** — `:136-142` vs `pitchSpelling.ts:34-38`。五度圈算法两份。
- **[低] `\key` 大调表缺升号调** — `:751`。只 `{c,g,d,a,e,b,f}`,无 f#/c#。
- **[低] `emit` 跨小节拆分 O(n) 反向查找** — `:444`。`[...list].reverse().find(...)` 每段复制+反转。
- **[低] 事件 id 拼接可能碰撞** — `:418`。`n-${partId}-${measureIndex}-${cursor*384}-${voice}`,建议计数器/UUID。
- **[低] `Scanner.skip` 逐字符正则** — `:159,179,209,257,266`。可批量跳过。

### `app/composables/import/midiImporter.ts`(800 行,重点)

- **[中] 声部溢出回退 voice 0 并覆盖其 end** — `:647-649`。`voices.length>=maxVoices` 时 `voice=0; voiceEnds[voice]=chord.offset+chord.ticks;`,破坏"同声部无时间重叠"不变式(:637 注释)。应新建 voice 或合并可容纳 voice。
- **[中] 和弦/音域统计与 scoreModel 重复** — `:741-758`。`byOnset`/`minMidi`/`maxMidi`/`maxChord` 与 `scoreModel.ts:289,301`(`maxChordSize`/`pitchRange`)重复。
- **[中] `restChunks` 时值表为魔法数组** — `:363`。`[4,3,2,1.5,1,0.75,0.5,0.375,0.25,0.125]` 无注释,与 `scoreModel.BASE_VALUES`(:333)概念重叠。
- **[中] `detectPickupTicks` 评分权重魔法数** — `:316-318,321`。`score+=4/+=2/+=1` + 偏置,无测试覆盖。
- **[低] `readVarInt` 截断静默** — `:97-103`。畸形文件静默截断不报错。
- **[低] `partIdOfTrack` 只看 `channels[0]`** — `:335-336`。多通道轨误判。
- **[低] `Math.min(...velocities)` 空集合** — `:789-790`。防御性应夹取。

### `app/composables/scoreFile.ts`(847 行,重点)

- **[中] source/summary 字段复用 `titleInvalid` 错误码** — `:681-682`。错误码与字段不符,UI 按 code 决定文案会误导。应新增 sourceInvalid/summaryInvalid。
- **[中] `canon*` 校验族大量样板** — `:310-604`。十二个函数结构同构(asRecord→逐字段 asXxx→组装),加字段改多处。
- **[低] `ValidationError` 用 `as` 断言造类型** — `:197`。`new Error(...) as ValidationError` 运行时无 code/detail 字段。
- **[低] `canonStats` 复用 `scoreInvalid` 错误码** — `:592`。

### `app/composables/scoreModel.ts`

- **[低] `measureStartTick` 重复调 `firstPartMeasures`** — `:249-250`。循环条件与体各调一次,应缓存。
- **[低] `inferTuplet` 候选 `{4,6}` 与 `{2,3}` 等价** — `:413`。4/6 既约=2/3,4/6 是死分支。

### `app/composables/repeatNavigation.ts`

- **[低] `repeatStartFor` 严格 `<` 排除同位置 start** — `:91`。repeatStart 与 repeatEnd 同 index 时不计入,可能回退到 0。
- **[低] `buildPlaybackOrder` 单函数 ~120 行、6 步状态机** — `:73-193`。状态散在局部变量,跳转靠注释编号。

### `app/composables/staffConfig.ts`

- **[中] 单例急切初始化,模块加载即跑 ref()/computed()** — `:2`。`private static instance = new StaffConfig();` SSR 下 reactivity scope 未建时 computed 依赖收集异常。应懒初始化。
- **[中] setter 静默拒绝非法值无反馈** — `:14-17,26-30,38-42,49-54,87-92`。越界 `return` 不抛错不返回 boolean。
- **[低] `heightPercent` 下界 10 与其他字段不一致** — `:38`。
- **[低] 命名拼写** — `:61,103`。`getBaisPerStaff`→`Bias`,`getStaffNumOfcurrentPage` 大小写不一致。

### `app/composables/useLocaleSwitch.ts`

- **[低] `current` 用 `as LocaleCode` 强转不校验** — `:54`。配置了 fr/de 时运行时非法值,下游按四语处理出错。应 `LOCALE_CODES.includes` 守卫。

### `app/composables/useScore.ts`

- **[低] `restore` 的 bpm 夹取重复 setBpm 逻辑** — `:342`。`Math.min(300,Math.max(40,...))` 与 `setBpm`(:120)和 `scoreFile.SCORE_FILE_BPM_MIN/MAX` 三处。
- **[低] `reset` 不重置 `keyboardAddsNote`/`selectedDuration`** — `:292-298`。

### `app/composables/import/articulations.ts`

- **[中] `target` 类型逃逸 `NoteEvent`** — `:74`。窄化成只有 articulations 字段的对象,丢失事件身份。应直接 `NoteEvent | undefined`。

### `app/composables/import/lyNotation.ts`

- **[中] `applySpellingMarks` 容差 `SPELLING_TOLERANCE + 24` 魔法 24** — `:180`。导出常量 `SPELLING_TOLERANCE=8`(:64),实际用 `+24` 无注释。

### `app/composables/scoreTimeline.ts`

- **[低] `secondsToTick` 返回小数 tick** — `:49,55`。下游假设整数需自行取整。

---

## 渲染 + 组件 + 页面

### `app/composables/render/scoreLayout.ts`(552 行)

- **[高] 死代码 `durationInQuarters`** — `:550-552`。全仓无调用。删或接进渲染链。
- **[中] `layoutPart` 仅取 slice 首小节拍号** — `:451-460`。跨小节换拍号静默丢弃,与"换拍号才重画"注释矛盾。
- **[中] `mergeGrandStaffSystems` 假定上下声部系统数相等** — `:524-535`。不等长时下声部上一系统谱号回填,几何/事件错配。
- **[中] `computeBeams` bucket 逻辑魔法数字密集** — `:344-348`。三元嵌套 + `Math.abs(tick-prevEnd)<=1` 容差,全字面量无常量。
- **[中] 魔法数字密集** — `:376,397,403,323`。
- **[低] `measureTicks` 无意义包装** — `:204-206`。仅 `return measure.lengthTicks`。
- **[低] `layoutScore` 依赖 part id `'up'/'down'` 约定** — `:495-496`。缺则回退前两 part,无校验。

### `app/components/svg/ScorePage.vue`(856 行,重点)

- **[高] 超大单体组件,模板未拆分** — `:1-348`。五线谱/谱号/调号/拍号/小节线/符杠/音符/加线/休止/临时记号/符干/符尾/附点/连音/装饰音/延音线/slur/力度全扁平在一层 v-for。856 行无法分治测试,任一处改动触发整体重渲染。
- **[高] `stemOf` 每音符重算 4+ 次** — `:264-272`。`:264 .needed / :265 .x / :266-268 .y1/.y2 / :272 .flags`,内部又调 symbolOf/noteSymbol/查 beamIndex/算 max/min/拼 path。2375 音下明显负担。应预建 `Map<eventId, StemInfo>` computed。
- **[中] `findNextX` O(n²)** — `:659-667`。每个 tied 音符调一次 flatMap+filter+findIndex。应预建 `Map<eventId, nextX>`。
- **[中] 多个常量包成 computed 无响应式输入** — `:410-414`。`lineGap/lineStroke/headerWidth/width/marginRight` 全从模块常量算,永远只算一次,徒增依赖追踪。要么真用 props 传 layout options,要么直接 const。
- **[中] `clefUrl/clefTop/clefHeight` 用 `clef: string` 而非 `Clef` 类型** — `:395-407`。丢类型,任意字符串静默回退 treble。
- **[中] `stepOfMidi` 用 `parts[staff===0?0:1]` 把 part 顺序与 staff 编号硬绑** — `:523-527`。与 `layoutScore` 的 `find(id)` 寻址冲突,parts 顺序非 [up,down] 时装饰音谱号/fifths 全错。
- **[中] 魔法数字遍布标题区与几何** — `:14,22,30,38,46,54,107,243-249,283-288,606,618`。
- **[中] `slurPaths` computed 内非空断言** — `:724`。`systems.value.find(...)!`,slur 跨 systemsPerPage 切片外会崩。
- **[中] `defineExpose({layout,systems,width,height})` 把内部状态暴露给测试** — `:802`。破坏封装。
- **[中] `measureStarts` 与 score.vue 重复实现** — `:448-456` vs `score.vue:155-163`。
- **[低] `tupletNumber` 语义可疑** — `:551-553`。`num===2?'3':String(den)`,二连音 num=2 den=2 也画 '3'?
- **[低] `tempoLabel` 正则识别速度词** — `:441-444`。`/^[A-Z][a-z]+$/`,换语种/`Allegro molto` 失效。
- **[低] `dynamicsIn` 过滤 tempoLabel 逻辑耦合渲染** — `:765`。

### `app/components/svg/staffPaper.vue`(308 行)

- **[高] 服务定位反模式:直接 `StaffConfig.getInstance()`+`useScore()`+`useTonePreview()` 单例** — `:113-122`。组件不接收任何 prop,无法参数化复用/隔离测试。
- **[高] 与 ScorePage.vue 大量重复渲染概念** — 整个文件 vs ScorePage。加线/符干/符头/连音线/rest/repeat bar 各自实现,几何单位还不同(viewBox 0..100 vs user units)。改一处忘另一处。
- **[中] `staffPaper` ref 初始化** — `:119`。`ref<SVGSVGElement|undefined>()` 应显式 undefined。
- **[中] 魔法数字** — `:131-132,25-43,158-159,176,204,219,222`。
- **[中] `textLabels` computed 内嵌大量业务逻辑** — `:228-271`。endingText 闭包 + 4 个 if 分支 + rows Map 错行算法。
- **[低] `paddingY`/`heightPercent` 从单例取 Ref 但 `noteY` 直接 `.value`** — `:142`。混用响应式链路隐晦。

### `app/components/svg/Note.vue`(167 行)

- **[中] `ledgerOffsets` 硬编码 64(E4) 仅适用高音谱号** — `:99-101`。下声部(低音谱号)复用画错加线。
- **[中] 魔法数字密集** — `:13,22,29-31,37-39,45-50,107,134,145`。
- **[中] `playNote` 拖动时每半音步进触发,无节流** — `:140`。快速拖动叠音到 Tone 时间轴。
- **[低] Prop 类型写法不一致** — `:62,66`。`as () => T` vs `PropType<T>`。
- **[低] `let` 在 setup 顶层非响应** — `:78-82`。可接受。

### `app/components/svg/staff.vue`(19 行)

- **[高] 响应式 bug:`lineGap`/`lineBold` 直接赋值丢响应性** — `:17-18`。`const lineGap = props.heightPercent/5`。父改 heightPercent 线距不更新。应 `computed(() => props.heightPercent/5)`。
- **[中] `widthPercent` prop 声明未使用** — `:14`。死 prop,`x2="100"` 写死。
- **[中] `v-for="value in 5"` 缺 `:key`** — `:3`。
- **[低] `.staff{display:flex}` 对 SVG `<g>` 无意义** — `:26`。

### `app/components/dom/RepeatBar.vue`(378 行)

- **[中] `watch(selectedId)` 与本地 position ref 竞争** — `:116-120`。两写入源无优先级声明。
- **[中] `applyDemo` 魔法数字** — `:179-184`。`half=floor(count/2)`/`second=min(count,half+max(1,ceil(count/4)))` 无注释。

### `app/components/dom/ScoreFileBar.vue`(253 行)

- **[低] `status`/`detail` 手动同步,catch 漏清 detail** — `:68-74,108-112`。`:110` catch 只设 status 不清 detail,残留显示。

### `app/components/dom/PlayerBar.vue`(155 行)

- **[低] 模板用 `removeNote(selectedId!)` 非空断言** — `:24`。虽有 `:disabled` 守卫,守卫与调用分离。

### `app/components/dom/KeyboardPiano.vue`(164 行)

- **[低] `BLACK_PITCHES` 模块级魔法集合** — `:45`。
- 事件监听清理正确。良好。

### `app/components/dom/drawer.vue`(96 行)

- **[高] 生产 `console.log`** — `:31`。`console.log(event.target)` 调试遗留。
- **[高] 死状态 `drawerShow`** — `:21`。声明从未被读取。
- **[中] `v-for="(item,index) in 9"` 魔法 9 缺 `:key`** — `:5`。9 个空 div 用途不明,疑似占位 demo。
- **[中] 空 `.item` CSS 块** — `:86-88`。
- **[低] 命名 `drawerButtonHideFunc`/`ShowFunc`** — `:24,29`。`Func` 后缀冗余。

### `app/components/dom/I18nPanel.vue`(101 行)

质量良好,无明显问题。

### `app/pages/score.vue`(392 行)

- **[中] `onMounted` catch 静默吞错** — `:287-289`。错误对象完全丢弃,无日志,与 loadScoreFile 精心区分的 errorKey 脱节。
- **[中] `:score="score!"` 模板非空断言** — `:67`。守卫与断言分离。
- **[中] `measureStarts` 与 ScorePage 重复** — `:155-163`。
- **[中] `notice`/`status`/`errorKey` 三态不收敛** — `:125-142`。失败路径反馈不一致(:235-239 设 errorKey+notice,:246-247 只设 errorKey+status)。
- **[低] `tempoLabel` 拼字符串不走 i18n** — `:150`。

### `app/pages/scores.vue`(253 行)

质量良好,无明显问题。

### `app/pages/tone-probe.vue`(160 行)

(音频层条目已列,页面侧:postTo 无校验中、卸载无取消低、json 类型耦合低。)

### `app/app.vue`(69 行)

- **[中] `<NuxtPage keepalive/>` 全量保活** — `:3`。score 页 210 小节/2375 音大对象常驻,应选择性保活或 score 页 `defineOptions({keepalive:false})`。

### `app/layouts/default.vue`(58 行)

质量良好。

---

## 测试 + 脚本 + 配置

### 配置/依赖

- **[高] Tauri 全线 RC 版本** — `src-tauri/Cargo.toml:24,30,31` + `package.json:49`。`tauri 2.0.0-rc.17`/`tauri-plugin-log 2.0.0-rc`(未钉 patch)/`tauri-build 2.0.0-rc.13`/`@tauri-apps/cli 2.0.0-rc.18`。生产打包依赖未冻结。
- **[中] `tauri.conf.json:23` `csp: null`** — 关闭 CSP,应至少 `default-src 'self'`。
- **[中] 同一产物两个生成器时间戳冲突** — `scripts/build-score-file.mjs:37`(2026-11-30) vs `scripts/build-pathetique-from-ly.mjs:27`(2026-12-03),换脚本 git diff 噪声。
- **[低] `.gitignore` 漏 `src-tauri/target`、`*.tsbuildinfo`、`src-tauri/gen/schemas`** — `:1-25`。
- **[低] `src-tauri/Cargo.toml:5-7`** — `authors:["you"]`/`license:""`/`repository:""` 占位。

### Rust 错误处理

- **[中] `src-tauri/src/lib.rs:15`** — `.expect("error while running tauri application")` 顶层 panic 不带 cause。应 `if let Err(e)=...{eprintln!}` 或接 log 插件。
- **[低] `src-tauri/src/lib.rs:6-10`** — release 构建完全无日志通道。
- **[低] `src-tauri/src/lib.rs:1`** — `#[cfg_attr(mobile,...)]` 声明未实现的 mobile 入口,死分支。

### 测试覆盖缺口

- **[高] `useTonePlayback`/`useTonePreview`/`toneClient` 接线无测试** — 调度链路最后一公里无守门。`audioScheduler.test.mjs` 只测 `buildPlaybackPlan` 纯数据。
- **[高] `lyParser.parseLy` 无直接单测** — 只靠 `.anon.json` 间接验证,build 脚本没跑就退化无人察觉。
- **[中] `pitchSpelling`/`useScore`/`downloadFile`/`staffConfig` 无/薄覆盖** — pitchSpelling 只在 spellingOverride 顺带两行断言。
- **[中] `articulations.applyNotations` 无直接语义用例** — 只 `applied>=280`/`missed<=20` 两行。

### 断言薄弱

- **[中] `tests/audioScheduler.test.mjs:73-77`** — `Math.abs(noteCount-2375)<=40`,容差 ±40 音,退化方向(少音)被吞。
- **[中] `tests/pathetiqueParity.test.mjs:42`** — `tuplets.length>400 && <600`,已知真值 482 却用宽区间。
- **[中] `tests/beaming.test.mjs:24`** — `beams.length>300` 只测下限,数暴涨也过。
- **[中] `tests/spellingOverride.test.mjs:5-8`** — 文件头自承"4 处 ais 没进 JSON、m114 没命中",已知 bug 被测试纵容。
- **[低] `tests/repeatNavigation.test.mjs:96-99`** — 异常组合(`start>end`/`volta=0`/嵌套)覆盖薄。
- **[低] `tests/scoreFile.test.mjs:95-101`** — 往返断言耦合序列化字节顺序而非语义。

### 测试耦合/昂贵 fixture

- **[高] 三测试直接读已构建 `.anon.json`** — `grandStaffClefs.test.mjs:23-25`/`pathetiqueParity.test.mjs:20-25`/`scoreFile.test.mjs:323-324`。`pnpm test` 不依赖 `score-files`,可能读过期产物或文件不存在。
- **[中] 昂贵 fixture 重复构造** — `clefImport.test.mjs:101/112/136` 同用例内 `importMidi(DATA).score` 调 4 次。

### 脚本重复/行为分叉

- **[高] `build-pathetique-from-ly.mjs:54` 漏 `kind!=='note'` guard** — 给休止符写 velocity,而 `build-score-file.mjs:98` 有 guard。两套生成器对同一产物行为分叉。**数据 bug。**
- **[中] `report-numbers.mjs:24` 硬编码 384** — 其它脚本用 `score.ticksPerQuarter`,此处换谱即错。
- **[中] `report-numbers.mjs` 与 `report-numbers-p3.mjs` 90% 重复** — p3 还内联 `count()/far()/absurd()`,与 `clefImport.test.mjs:119-135` 的 `countAbsurd` 近副本。
- **[低] `read-midi-notes.mjs:86-94` `near()` 线性扫描** — ticks 已排序却没用二分。

### 配置硬编码

- **[低] `tauri.conf.json:15-18`** — 窗口 1280×800 硬编码。
- **[低] `nuxt.config.ts:51-56`** — 四语 locales 数组与 `i18n.test.mjs:25`、`useLocaleSwitch.ts` 的 `LOCALE_OPTIONS` 三处各自维护。

---

## 跨文件 DRY 汇总

| 重复点 | 位置 | 说明 |
|---|---|---|
| `measureStartTicks`(累加 lengthTicks 得起点) | `dynamics.test:28`/`audioScheduler.test:32`/`scoreFile.test:176`/`build-score-file:57`/`build-pathetique:40`/`report-numbers:18` + `scoreModel.ts:247`/`lyNotation.ts:221` | 6+ 处手抄循环,模型层已有 `measureStartTick` 未被复用 |
| `keySignatureAlter`(五度圈) | `pitchSpelling.ts:34` vs `lyParser.ts:136` | 两份实现 |
| 和弦/音域统计 | `midiImporter.ts:741` vs `scoreModel.ts:289,301` | byOnset/maxChord/pitchRange 重复 |
| BPM 夹取 40/300 | `useScore.ts:120,342` vs `scoreFile.ts:53-54` | 三处 |
| 时值表 | `midiImporter.ts:363` vs `scoreModel.ts:333`(BASE_VALUES) | 概念重叠 |
| `measureStarts`(score.vue vs ScorePage.vue) | `score.vue:155` vs `ScorePage.vue:448` | 两份 |
| 渲染概念(staffPaper vs ScorePage) | 整个文件 | 加线/符干/符头/连音线/rest 各自实现 |
| `countAbsurd` 统计 | `clefImport.test:119` vs `report-numbers-p3.mjs:30` | 近副本 |
