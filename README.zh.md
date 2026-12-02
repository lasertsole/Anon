# 🎹 Anon — 乐谱编辑器与钢琴演奏器

[**English**](README.md) · [**简体中文**](README.zh.md) · [**한국어**](README.ko.md) · [**日本語**](README.ja.md)

[GitHub](https://github.com/lasertsole/Anon) · [Wiki](https://github.com/lasertsole/Anon/wiki) · [Releases](https://github.com/lasertsole/Anon/releases/latest)

> 一个本地优先的浏览器乐谱编辑器与钢琴演奏器：打开乐谱、编辑音符，按原速听见它。

## ✨ Anon 是什么

Anon 是一间只为一架钢琴准备的小工作室。它铺开一张大谱表，让你用鼠标或电脑键盘把音符放上去，再用真实的钢琴音色把它们演奏出来。所有东西都在本地运行——不用注册、不用上传、不依赖云端。你的谱子就是自己硬盘上的普通文件，应用也可以作为一个桌面窗口打开。

## 🚀 你可以用它做什么

- **在五线谱上写谱。** 点一下加一个音符，上下拖动符头改音高，左右拖动把它挪到别的位置；全音符、二分、四分、八分、十六分任选，不要的音符随手删掉。
- **让演奏有表情。** 用 BPM 调整速度，把跨小节的音连成连音，并按印刷谱的样子摆反复记号：`‖: :‖` 段落反复、一二房跳房子、`D.C.` / `D.S.` 配 `al Fine` / `al Coda`、`To Coda`、Coda 记号与 `Fine`。播放会真的按记号走，该反复的地方会反复。
- **留住你的谱。** 把一首谱存成一个 `.anon.json` 文件，之后随时打开。内置的谱文件库会把它们列成卡片，点一下就能完整恢复——音符、速度、记号都在。
- **用自己的语言。** 界面提供 English、简体中文、日本語、한국어 四种语言，下次打开还记得你的选择。
- **听一首真正的作品。** 谱文件库里放着贝多芬《悲怆》Op.13 第三乐章——完整 210 小节、2375 个音、♩=216——双谱表排版，换谱号、符杠、临时记号、休止与力度记号一应俱全。
- **听见像样的演奏。** 音频由 Tone.js 与 Salamander 三角钢琴采样构成：多声部和弦、延音踏板、断奏与延长记号都能听出来。

## 🖥️ 安装

### 桌面版

[Releases](https://github.com/lasertsole/Anon/releases/latest) 页面已提供预编译安装包。Linux 只发布一个自带运行环境的 AppImage（版本 0.1.2），不提供依赖系统 WebKit/GTK 的薄 `.deb`；也可以自行构建：

```bash
pnpm exec tauri build --bundles appimage
```

生成的 AppImage 位于 `src-tauri/target/release/bundle/`。这是 Linux 唯一发布的包，完整运行环境都在一个文件里。其他平台请按下面的步骤从源码构建。

### 从源码运行

需要 **Node.js 20 或更新版本** 和 **pnpm**。只有构建桌面版才需要 Rust 与 Tauri 的前置依赖。

```bash
git clone https://github.com/lasertsole/Anon.git
cd Anon
pnpm install
pnpm dev
```

然后打开 <http://localhost:3000>。

想要桌面窗口：

```bash
pnpm tauri dev      # 开发模式窗口
pnpm tauri build    # 生成可安装的包
```

## 🧭 快速上手

1. 运行 `pnpm dev` 并打开页面——编辑器会带着一段示例旋律出现。
2. 按 **▶ 播放** 听一遍，再改改 **速度** 或换一个 **时值**，重新播放。
3. 加自己的音符：按 `A`–`K` 键，或点 **＋**；拖动符头可以移动它，**⌒** 把它与后一个音连起来，**－** 删掉它。
4. 打开左侧的 **反复记号**，点一下 *套用示例：‖: 1. 2. :‖*，看看播放顺序怎么变。
5. 点 **保存谱文件** 留住作品，再到 **谱文件库** 打开 **Pathétique Op.13 · III**，边看谱边听完整乐章。

## ⌨️ 键盘与操作

| 按键 | 作用 |
| --- | --- |
| `A` `W` `S` `E` `D` `F` `T` `G` `Y` `H` `U` `J` `K` | 以半音阶弹奏 C4–C5；开启「按键加入谱面」时会同时写进谱里 |

- **左上角导航**在 **编辑器**、**乐谱** 和 **谱文件库** 之间切换。
- **播放条**上有播放/停止、速度、时值、加音符、删音符、连音，以及 *重置示例旋律*。
- **乐谱页**多了 **‹ ›** 翻页、小节数与力度记号数，以及 **保存当前谱文件**。
- 在输入框里打字不会触发钢琴键。

## 📚 致谢

Anon 由来自 [Sherry 项目](https://github.com/lasertsole/sherry_agent) 的桌面代理 **Sherry** 实现：编辑器、反复记号播放、四语界面、谱文件库，以及《悲怆》的排版与演奏，都来自她的工作；相关说明整理在[项目 Wiki](https://github.com/lasertsole/Anon/wiki)。

应用使用 Nuxt 与 Vue 构建，由 Tauri 打包，声音来自 Tone.js。
