tauri2 + nuxt4

## 实现说明

本项目的**反复记号（Repeat Signs）功能由桌面 Sherry 自主实现**，包括：

- `‖: :‖` 段落反复、`1. 2.` 跳房子；
- `D.C.` / `D.S.` 及 `al Fine` / `al Coda`；
- `To Coda` / `𝄌 Coda`、`Fine`；
- 谱面记号渲染、添加/清除交互，以及按记号展开的播放顺序。

实现来源：桌面 Sherry 在真实后端会话中读取代码、制定计划、写入文件并运行构建（session `e3c311c5-c319-42d3-9522-5b8813ed7da0`，2026-11-30）。

助手侧只负责：验证交付结果、Visual/构建回归，以及修复 Sherry 后端自身的续写 bug；**没有代替 Sherry 编写上述功能代码**。

> 注：每谱 BPM 持久化与连音（tie）是此前已有能力，不由本次 Sherry 任务实现。

本项目的**四语界面国际化（en / zh / ja / ko）同样由桌面 Sherry 自主实现**，参考了 Sherry 客户端自身的 i18n 工程范式（session `7aa9a7ac-dd47-4031-bd23-b3b3b4c70173`，2026-11-30）。包括：

- `no_prefix` + `detectBrowserLanguage: false`，URL 不带语言前缀；
- 语言偏好 cookie `i18n_redirected`，刷新后保持；恢复优先级为 cookie > 浏览器语言 > en；
- 四种语言各用自身语言命名，点击即切换；
- 中央四语词条、key parity / 语言正确性 / 静态 key 可解析测试。

助手侧依旧只做验收、构建回归与 Sherry 后端 bug 判断，没有代替 Sherry 编写上述 i18n 功能代码。
