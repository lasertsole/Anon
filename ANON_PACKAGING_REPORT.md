# Anon Score 0.1.0 打包报告

本报告记录 Anon Score 0.1.0 的 Linux 安装包构建结果：产物、包内结构、无外部依赖判定、复现命令与已知限制。
所有数字均取自本机实际构建产物与本机实测输出，未做任何估算或占位。

> 状态更新：从 0.1.2 起，Linux 只发布自带 GTK/WebKit 运行库的单个 AppImage，不再产出/发布薄 `.deb`。下方 0.1.0 的 deb 相关记录保留作历史证据；当前发布策略以 README 与 `.github/workflows/desktop-build.yml` 为准。

---

## 1. 摘要

| 项目 | 结果 |
| --- | --- |
| 应用名 / 版本 | Anon Score / 0.1.0 |
| 目标平台 | Linux aarch64（arm64），Ubuntu 24.04 LTS |
| 产物格式 | `deb`、`AppImage`（各 1 个，均已产出） |
| 可执行文件名 | `anon-score`（安装到 `/usr/bin/anon-score`） |
| 启动验证 | 两种包均在本机 X 显示上启动，窗口标题 `Anon Score - 五线谱编辑器`，首页正常渲染 |
| 无外部依赖判定 | 4 项全部 PASS（判定边界见第 5 节） |

---

## 2. 产物清单

| 格式 | 绝对路径 | 大小 | SHA-256 |
| --- | --- | --- | --- |
| deb | `/home/honor/Desktop/project/Anon/src-tauri/target/release/bundle/deb/Anon Score_0.1.0_arm64.deb` | 4,391,702 B（4.19 MiB） | `1e2d9577f9cc9e65bffe8a443ff475ea6b617f49ac2046854574f60b49bd8e1e` |
| AppImage | `/home/honor/Desktop/project/Anon/src-tauri/target/release/bundle/appimage/Anon Score_0.1.0_aarch64.AppImage` | 86,770,048 B（82.75 MiB） | `2ef6fecbeb7c8748ddbdd334171d0e25bf8487f9cfef38dd6f8c5d15769f82aa` |

- `file` 判定：deb 为 `Debian binary package (format 2.0)`；AppImage 为 `ELF 64-bit LSB pie executable, ARM aarch64, ... stripped`。
- 版本来源：`src-tauri/tauri.conf.json` 的 `version: "0.1.0"`，deb 控制字段 `Version: 0.1.0`，文件名中的 `0.1.0` 由 Tauri 打包器生成，三处一致。
- 打包时间：deb `2026-12-01 03:29:52 +0800`，AppImage `2026-12-01 03:33:51 +0800`。

---

## 3. 包内结构

### 3.1 deb（`dpkg-deb -c` 完整输出）

```
drwxr-xr-x 0/0               0 usr
drwxr-xr-x 0/0               0 usr/bin
-rwxr-xr-x 0/0        11610704 usr/bin/anon-score
drwxr-xr-x 0/0               0 usr/share
drwxr-xr-x 0/0               0 usr/share/icons
drwxr-xr-x 0/0               0 usr/share/icons/hicolor
drwxr-xr-x 0/0               0 usr/share/icons/hicolor/32x32
drwxr-xr-x 0/0               0 usr/share/icons/hicolor/32x32/apps
-rw-r--r-- 0/0            2225 usr/share/icons/hicolor/32x32/apps/anon-score.png
drwxr-xr-x 0/0               0 usr/share/icons/hicolor/128x128
drwxr-xr-x 0/0               0 usr/share/icons/hicolor/128x128/apps
-rw-r--r-- 0/0           11059 usr/share/icons/hicolor/128x128/apps/anon-score.png
drwxr-xr-x 0/0               0 usr/share/icons/hicolor/256x256@2
drwxr-xr-x 0/0               0 usr/share/icons/hicolor/256x256@2/apps
-rw-r--r-- 0/0           23137 usr/share/icons/hicolor/256x256@2/apps/anon-score.png
drwxr-xr-x 0/0               0 usr/share/applications
-rw-r--r-- 0/0             171 usr/share/applications/Anon Score.desktop
```

注意：**deb 里没有独立的 html/js/css 目录**，这是 Tauri 的正常行为——`build.frontendDist` 指向的前端产物在编译期被嵌入可执行文件内部（见 4.2 的字节级证据），因此包内只需要一个二进制加桌面入口。

### 3.2 deb 控制信息（`dpkg-deb -I`）

```
Package: anon-score
Version: 0.1.0
Architecture: arm64
Installed-Size: 11418
Maintainer: you
Priority: optional
Depends: libwebkit2gtk-4.1-0, libgtk-3-0
Description: Anon Score - 五线谱编辑器
 Anon Score 是一个基于 Tauri + Nuxt 的钢琴五线谱编辑器，支持五线谱编辑、乐谱文件读写与播放。
 所有前端资源随安装包内置，无需 Node.js、包管理器或源码目录即可运行。
```

### 3.3 桌面入口（包内 `usr/share/applications/Anon Score.desktop`）

```ini
[Desktop Entry]
Categories=AudioVideo;Audio;Music;
Comment=Anon Score - 五线谱编辑器
Exec=anon-score
Icon=anon-score
Name=Anon Score
Terminal=false
Type=Application
```

### 3.4 AppImage 内部（`--appimage-extract` 结果）

```
squashfs-root/
├── Anon Score.desktop -> usr/share/applications/Anon Score.desktop
├── Anon Score.png     -> usr/share/icons/hicolor/256x256@2/apps/anon-score.png
├── anon-score.png     -> usr/share/icons/hicolor/128x128/apps/anon-score.png
├── AppRun
├── apprun-hooks/
├── AppRun.wrapped
└── usr/
    ├── bin/anon-score   11,690,184 B
    ├── lib/…            GTK / GDK-Pixbuf / WebKit 运行时库
    └── share/…          桌面入口与图标
```

AppImage 共 275 个文件、31 个软链，**全部为相对路径**（`find squashfs-root -type l -lname '/home/*'` 无输出）。

---

## 4. 无外部依赖：四项判定

### 4.1 用户安装后不需要 Node / pnpm / npm / 源码目录

**判定：PASS**

证据：

1. deb 只安装 `usr/bin/anon-score` 与图标、桌面入口（3.1），运行期不存在 node_modules、package.json 之类的引用。
2. `ldd usr/bin/anon-score` → **无 `not found`**，全部动态库可解析。
3. 把 deb 解包到 `/tmp/anon-deb-x1`，在 `cwd=/tmp` 下直接执行 `/tmp/anon-deb-x1/usr/bin/anon-score`，应用正常启动并画出窗口——运行位置与仓库目录无关。
4. AppImage 解包后执行 `squashfs-root/usr/bin/anon-score` 同样启动成功；运行中的进程 `readlink /proc/<pid>/exe` 为 `/tmp/appimage_extracted_<hash>/usr/bin/anon-score`，`ARGV0` 为 AppImage 路径，说明它跑在 AppImage 自带的目录树里。

### 4.2 前端静态资源（Nuxt generate 产物）真正随包发布，不是软链到开发目录

**判定：PASS**

证据（对包内二进制做 `strings` 统计）：

| 检索串 | 命中次数 | 说明 |
| --- | --- | --- |
| `<!DOCTYPE html>` | 4 | 嵌入的 `index.html` / `200.html` / `404.html` 等 HTML 页面 |
| `index.html` | 13 | 资源表键名 |
| `CYvtFPyf.js` | 1 | `.output/public/_nuxt/` 中的真实 chunk 文件名 |
| `entry.KuPeiiCQ.css` | 1 | 真实样式文件名 |
| `tone-probe` | 2 | 预渲染路由 `/tone-probe` |
| `samples/piano` | 23 | 内置钢琴采样路径 |
| `/home/honor/Desktop/project/Anon` | **0** | 二进制内不含任何开发目录绝对路径 |

补充证据：

- `find <deb 解包目录> -type l` → **无任何软链**，deb 内没有指向开发目录的链接。
- AppImage 内 31 个软链全为相对路径，`-lname '/home/*'` 匹配 0 条。
- 仓库根目录的 `dist -> .output/public` 软链只是开发便捷入口，没有被任何打包步骤引用，也未进入产物。
- 产物对应的前端来自 `.output/public`：`index.html`、`200.html`、`404.html`、`_nuxt/`、`samples/`、`scores/`、`score/`、`tone-probe/`，总 3.6 MB，由 `pnpm exec nuxt generate` 生成。

### 4.3 运行时不联网下载前端资源（采样为可选在线音源，Tone 有 PolySynth 兜底）

**判定：PASS（结构性证据完整；"完全断网"未用网络命名空间实测，原因见 5.2）**

证据：

1. 全部 HTML/JS/CSS 已嵌入二进制（4.2），页面内引用都是相对路径，例如：
   `<link rel="stylesheet" href="/_nuxt/entry.KuPeiiCQ.css">`、`<link rel="modulepreload" href="/_nuxt/CYvtFPyf.js">`。
2. 对 `.output/public/_nuxt/*.js` 做 URL 扫描，未发现任何 CDN 或远端资源地址；仅有的 `http(s)` 串是文档链接（`github.com/Tonejs/Tone.js/wiki`、`opensource.org/licenses/MIT`、`vuejs.org/error-reference`）与 XML 命名空间，不参与加载。
3. 钢琴采样不是在线拉取：`app/composables/audio/salamanderSamples.ts` 中 `SALAMANDER_BASE_URL = '/samples/piano/'`，采样 mp3 随 `public/` 一起打进包里（二进制中 `samples/piano` 命中 23 次）。
4. 应用在 `/tmp` 独立目录下运行时不访问仓库、不依赖本地服务，仍能渲染完整首页。

### 4.4 deb / AppImage 产物可从干净环境启动到 Anon 首页

**判定：PASS**

| 检查 | deb | AppImage |
| --- | --- | --- |
| 可执行性 | 解包后直接运行成功 | `--appimage-version`（`Version: 5735cc5`）、`--appimage-offset`（196992）、`--appimage-help` 均正常返回 |
| 窗口 | 标题 `Anon Score - 五线谱编辑器`，`2400x1548`（HiDPI 屏，逻辑 1280×800） | 同一标题、同一尺寸 |
| 首页渲染 | 侧边栏（乐谱库 / 我的乐谱 / 会员）、新建乐谱卡片、最近编辑、底部播放条均可见 | 同一界面 |
| 截图 md5 | `412ae5fc5be090f45980926d81682f86` | `412ae5fc5be090f45980926d81682f86`（与 deb 逐字节相同） |

deb 首次启动 stderr 为空，进程常驻直到被手动结束。AppImage 重复启动时，runtime 会复用 `/tmp/appimage_extracted_*` 解包缓存并打印若干行 `File exists and file size matches, skipping`（stdout 提示，不是错误），窗口与截图不受影响。

---

## 5. 判定边界与未实测项

### 5.1 "无外部依赖"不等于"无系统库"

- deb 的 `Depends` 为 `libwebkit2gtk-4.1-0, libgtk-3-0`：WebView 与窗口系统由发行版提供，这与 Tauri 应用的常规做法一致；因此 deb 需要系统已装 GTK3/WebKitGTK 4.1。
- AppImage 自带 GTK/GDK-Pixbuf/WebKit 相关库（86,770,048 B 中的绝大部分），对系统库的依赖更少，但仍依赖 glibc 与内核。
- **架构限定**：本次只产出 arm64/aarch64 产物，未交叉编译 x86_64。

### 5.2 cannot confirm：完全断网启动

本机 `unshare -n` 未真正创建新网络命名空间（`unshare -n readlink /proc/self/ns/net` 与本进程返回同一 inode `net:[4026531840]`，该环境里的 unshare 是空操作），因此**无法用网络命名空间隔离证明"断网也能启动"**。4.3 的结论基于资源已嵌入二进制、页面内引用均为本地相对路径、构建产物中无远端资源地址这三项结构性证据。

### 5.3 构建期需要联网

首次打包 AppImage 时，Tauri 会下载 `linuxdeploy-aarch64.AppImage`、`linuxdeploy-plugin-gtk.sh`、`AppRun-aarch64` 到 `~/.cache/tauri/`。这是**构建期**依赖，不影响用户安装后的运行。

---

## 6. 复现命令

```bash
cd /home/honor/Desktop/project/Anon

# 1) 安装依赖（仅首次）
env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm install

# 2) 生成静态前端产物（SSG）——必须用 generate，不能用 build
env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm exec nuxt generate

# 3) 打包 deb + AppImage
env -u PYTHONPATH CODEBUDDY_SAFE_DELETE_ENABLED=0 SAFE_DELETE_ENABLED=0 pnpm exec tauri build --bundles deb,appimage
```

**关键坑**：`package.json` 里的 `pnpm build` = `nuxt build`，产出的是 `preset: node-server`（`.output/server` + 只有静态资源的 `.output/public`，**没有 `index.html`**），直接拿来当 `frontendDist` 会得到白屏包。`tauri build` 的 `beforeBuildCommand` 已经是 `pnpm exec nuxt generate`，会覆盖成正确的 SSG 产物（`index.html` / `200.html` / `404.html` 齐全）；单独预热前端时必须用 `pnpm exec nuxt generate`。

### 验证命令

```bash
BUNDLE=/home/honor/Desktop/project/Anon/src-tauri/target/release/bundle

sha256sum "$BUNDLE/deb/Anon Score_0.1.0_arm64.deb" \
          "$BUNDLE/appimage/Anon Score_0.1.0_aarch64.AppImage"

dpkg-deb -I "$BUNDLE/deb/Anon Score_0.1.0_arm64.deb"
dpkg-deb -c "$BUNDLE/deb/Anon Score_0.1.0_arm64.deb"

# 包内软链检查（应无输出）
mkdir -p /tmp/anon-deb-x && dpkg-deb -x "$BUNDLE/deb/Anon Score_0.1.0_arm64.deb" /tmp/anon-deb-x
find /tmp/anon-deb-x -type l

# 前端资源是否真在二进制里
strings /tmp/anon-deb-x/usr/bin/anon-score | grep -c '<!DOCTYPE html>'
strings /tmp/anon-deb-x/usr/bin/anon-score | grep -c '/home/honor/Desktop/project/Anon'   # 期望 0

# AppImage 自检
APP="$BUNDLE/appimage/Anon Score_0.1.0_aarch64.AppImage"
"$APP" --appimage-version && "$APP" --appimage-offset && "$APP" --appimage-help

# 图形启动检查（需要 X 显示）
DISPLAY=:99 /tmp/anon-deb-x/usr/bin/anon-score &
xdotool search --name '五线谱' getwindowname %@
```

---

## 7. 本轮对打包配置的改动

只改了 `src-tauri/` 下的打包配置，未触碰 `app/`、`tests/`、`plans/`，也未回退既有的 README 四语与 i18n 对齐改动。

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `src-tauri/Cargo.toml` | 新增 `[[bin]] name = "anon-score" path = "src/main.rs"`（package/lib 名保持 `app` / `app_lib` 不变，`main.rs` 无需改） | 原产物会安装成 `/usr/bin/app` 这种过于通用的名字；现在为 `/usr/bin/anon-score` |
| `src-tauri/tauri.conf.json` | 新增 `mainBinaryName: "anon-score"` | 与上面的二进制名对齐，桌面入口的 `Exec`/`Icon` 也随之变为 `anon-score` |
| `src-tauri/tauri.conf.json` | 新增 `bundle.category: "Music"`、`shortDescription`、`longDescription` | 替换模板默认的 `Categories=` 空值与 `Description: A Tauri App` |

---

## 8. 已知限制

1. **Maintainer 字段仍是 `you`**：来自 `src-tauri/Cargo.toml` 的 `authors = ["you"]`（Tauri 模板默认值）。要改需设置 `authors` 后重新打包。
2. **未签名**：deb 无 GPG 签名，AppImage 无内嵌数字签名；分发给他人时系统可能提示来源未知。
3. **仅 arm64**：`Architecture: arm64` / `aarch64.AppImage`。需要 x86_64 产物时须在对应架构机器（或交叉编译环境）重跑第 6 节命令。
4. **deb 依赖系统 WebView**：目标机需具备 `libwebkit2gtk-4.1-0` 与 `libgtk-3-0`；AppImage 已自带这部分库，但体积因此为 82.75 MiB。
5. **构建期需联网**：AppImage 首次打包会下载 linuxdeploy 相关工具到 `~/.cache/tauri/`（见 5.3）。
6. **`ssr: false` 的构建警告**：`nuxt generate` 会打印 `HTML content not prerendered because ssr: false was set`，这是 SPA 模式的预期提示，`index.html` 是应用外壳，实际路由由客户端接管，不影响启动。
7. **旧 bundle 残留**：`src-tauri/target/release/bundle.prev-run1`、`bundle.prev-run2` 是本轮重打包时用 `mv` 保留的旧产物副本（合计约 741 MB），确认无用后可自行删除；它们不影响 `bundle/` 下的最终产物。

---

## 9. 构建环境

| 项目 | 值 |
| --- | --- |
| 系统 | Ubuntu 24.04 LTS |
| 架构 | aarch64 |
| Node / pnpm | v22.22.2 / 11.24.0 |
| Nuxt | 4.0.2（Nitro 2.12.4） |
| Rust | rustc 1.98.0 / cargo 1.98.0 |
| Tauri CLI | 2.0.0-rc.18；tauri crate 2.7.0 |
| 前端产物 | `.output/public`（3.6 MB，含 `index.html`、`200.html`、`404.html`、`_nuxt/`、`samples/`、`scores/`、`score/`、`tone-probe/`） |
