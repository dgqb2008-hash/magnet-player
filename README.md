# 磁力网页播放器 · Magnet Web Player

> 把磁力链接变成一个本机网页播放器 —— 粘贴链接、选中文件、边下边播。
> 无需下载完整文件即可在浏览器里播放磁力链接中的视频 / 音频，也可以一键交给 PotPlayer 接力解码。

[![License: MIT](https://img.shields.io/badge/License-MIT-2563eb.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933.svg)](https://nodejs.org/)
![Platform](https://img.shields.io/badge/Platform-Windows-0078d4.svg)
[![WebTorrent](https://img.shields.io/badge/powered%20by-WebTorrent-8b5cf6.svg)](https://webtorrent.io/)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](CONTRIBUTING.md)

---

## 目录

- [项目简介](#项目简介)
- [界面预览](#界面预览)
- [系统架构](#系统架构)
- [核心特性](#核心特性)
- [快速开始](#快速开始)
- [项目结构](#项目结构)
- [环境变量与配置](#环境变量与配置)
- [HTTP API 文档](#http-api-文档)
- [关键技术实现](#关键技术实现)
- [从源码构建单文件 EXE](#从源码构建单文件-exe)
- [常见问题](#常见问题)
- [已知限制](#已知限制)
- [安全与合规声明](#安全与合规声明)
- [更新日志](#更新日志)
- [致谢](#致谢)
- [贡献指南](#贡献指南)
- [License](#license)

---

## 项目简介

**磁力网页播放器** 是一个跑在本机的轻量级网页播放器，专门解决「磁力链接想看不想下全」这个需求。

把 `magnet:?xt=urn:btih:...` 粘进页面，服务会先拿到种子的文件清单，然后你点哪个文件，**只下载那个文件正在播放的部分**，通过 HTTP Range 流式喂给浏览器的 `<video>` / `<audio>` 标签。拖进度条时，播放器会按需向本机请求对应位置的分片。

整个服务**只监听 `127.0.0.1`，不向局域网或公网开放**。

| 维度 | 说明 |
| --- | --- |
| 运行形态 | Node.js 服务 + 单文件 HTML 前端；也可打包为单个 Windows EXE |
| 监听地址 | `127.0.0.1:8765`（仅本机可访问） |
| 传输协议 | 标准 BitTorrent（TCP/UDP）+ DHT + Tracker + LSD |
| 播放方式 | 浏览器原生解码；解不了时接力给 PotPlayer |
| 依赖 | 运行时仅 2 个 npm 包（`webtorrent`、`parse-torrent`） |

---

## 界面预览

### 1. 桌面启动器（WinForms 控制面板）

单文件 EXE 启动后的控制面板：查看运行状态与 PID、实时日志、启动 / 停止 / 重启服务、切换下载目录，服务就绪后自动拉起浏览器。

![启动器控制面板](docs/images/launcher-panel.png)

### 2. 网页主界面 · 待加载状态

单文件零依赖的界面，粘贴磁力链接即可开始。页面底部常驻合规提示。

![网页主界面](docs/images/web-ui-home.png)

### 3. 网页主界面 · 已加载种子

上方显示种子名称、进度、上下行速度与节点数；下方列出种子内所有可播放的音视频文件，点击「播放」即进入边下边播。

![网页主界面已加载](docs/images/web-ui-loaded.png)

---

## 系统架构

![系统架构](docs/architecture.svg)

整个系统分成三个层次：

- **用户层** —— 浏览器负责交互；页面是单个 HTML 文件，没有任何前端框架和构建产物依赖。
- **服务层** —— 一个 Node.js 进程同时承担四件事：托管静态页面、提供 REST API、按 HTTP Range 输出分片流、驱动 WebTorrent 引擎。
- **BT 网络层** —— Tracker、DHT、Peer 三条通路并行工作，24 个公共 Tracker + 6 个 DHT 引导节点是客户端级配置，会自动追加到每个加载的种子上。

底部是运行期产物与外部依赖：`data/` 落盘目录、WinForms 启动器、PotPlayer 外部播放器。

### 种子元数据获取链路

冷门种子最难的不是下载，而是**拿到文件清单**——没有 `.torrent` 文件就没法知道里面有哪些文件。本项目为此设计了一条四级回退链路：

![元数据获取链路](docs/metadata-pipeline.svg)

先走零网络路径（本地缓存 → 本机 BT 客户端缓存），再走轻量 HTTP（种子缓存站），最后才回落到 P2P 元数据交换。任意一级命中都会写回本地缓存，**同一个磁力链接第二次打开就是零网络秒开**。

---

## 核心特性

### 🎯 边下边播，只下你要看的

加载种子时使用 `deselect: true`，所有分片默认**不下载**。点击某个文件播放时才 `select()` 它的分片；切到别的文件会自动 `deselect()` 上一个，不浪费一个字节的带宽在无关内容上。

### ⚡ 起播优化

- **关键分片优先**：播放请求进来时，定位到文件对应的起始分片并标记为 critical，同时提前请求末尾几个分片——MP4 的 `moov` 索引常在文件尾部。
- **`moov` 主动探测**：解析 MP4 的 box 结构（`ftyp` → `free`/`mdat` → `moov`），找到 `moov` 的确切位置并优先拉取。点播放后几百 KB 就能起播，不必等浏览器先跳到中部再回头请求。
- **首尾预取**：对 `mp4` / `m4v` / `mov` 额外标记尾部 5 个分片为 critical。

### 🌐 完整 HTTP Range 支持

`/stream/:index` 实现了标准的 `Range` 解析：

- `bytes=0-` → 从头播放
- `bytes=1000-2000` → 定点续读
- `bytes=-500` → 后缀范围（读取文件末尾 500 字节）

响应带 `Content-Range`、`Accept-Ranges: bytes`，支持 `HEAD` 探活，拖动进度条体验与普通视频站一致。

### 🧩 多种可播放格式

| 类型 | 扩展名 |
| --- | --- |
| 视频 | `mkv` `mp4` `avi` `mov` `webm` `m4v` `ts` `m2ts` `wmv` `flv` `ogv` `mpg` `mpeg` `3gp` `vob` |
| 音频 | `mp3` `flac` `m4a` `aac` `ogg` `opus` `wav` `wma` `ape` `alac` |
| 字幕 | `srt` `ass` `ssa` `vtt`（识别并在列表中标记） |

每种扩展名都映射了正确的 MIME 类型，保证浏览器 `<video>` 能正常识别。

### 🎬 PotPlayer 接力

浏览器解不了的编码（HEVC、DTS、MKV、AVI 等）可以一键交给 PotPlayer：

- 自动探测常见安装路径（`Program Files\DAUM\PotPlayer` 等）；
- 浏览器 `<input type=file>` 不暴露完整路径，因此实现了**按文件名在常见目录反查**的 `/api/potplayer/scan` 接口；
- 用户指定的路径持久化在 `data/potplayer-path.json`，**指定后无需重启服务**即可直接播放。

### 🖥️ 单文件 EXE 交付

一个约 34 MB 的 `magnet-player.exe`，双击即用，目标机器**不需要安装 Node.js**。内嵌了 Node 运行时（SEA）、网页界面和应用图标。

### 🧹 隐私友好

- 服务只监听 `127.0.0.1`，不开放任何外部端口；
- **禁用 UPnP / NAT-PMP**：避免调用 `wmic` 并在路由器上开放端口映射；
- 关闭 uTP：单文件 EXE 无法携带 `utp-native` 原生模块，走标准 TCP/UDP 即可；
- 种子缓存、下载内容、配置全部落在本机 `data/` 目录，不上传任何数据。

---

## 快速开始

### 方式一：直接使用 EXE（推荐给普通用户）

1. 从 [Releases](https://github.com/<your-account>/magnet-web-player/releases) 下载 `magnet-player.exe`；
2. 双击运行，控制面板会自动拉起服务并打开浏览器；
3. 粘贴磁力链接 → 点「加载种子」→ 点「播放」。

EXE 会在**自身所在目录**创建 `data/` 作为下载与缓存目录；放到只读目录时会自动回退到 `%APPDATA%\MagnetPlayer\data`。

### 方式二：从源码运行（开发者）

需要 **Node.js 18 或更高版本**（服务用到了全局 `fetch`）。

```bash
# 1. 克隆
git clone https://github.com/<your-account>/magnet-web-player.git
cd magnet-web-player

# 2. 安装依赖（postinstall 会自动安装 node-datachannel 的 WebRTC 降级桩）
npm install

# 3. 启动
npm start
```

启动后访问 <http://127.0.0.1:8765>。

> `postinstall` 里的 `scripts/install-stub.cjs` 会在 `node-datachannel` 没有预编译二进制时写入一个空实现桩。本项目只走标准 TCP/UDP BitTorrent，**不需要 WebRTC**，因此这个桩是安全的。

### 方式三：Windows 便携模式

仓库根目录的 `start.bat` 提供一键启动：

- 优先使用 `runtime/node.exe`（便携运行时，放在 `start.bat` 同级）；
- 没有便携运行时则回退到系统 PATH 中的 `node`；
- 启动前先探测 `http://127.0.0.1:8765/api/state`，如果服务已在运行就直接打开浏览器而不重复启动。

```bat
start.bat
```

---

## 项目结构

```
magnet-web-player/
├── server.js                  # 服务端：HTTP + REST API + Range 流 + WebTorrent 引擎
├── embedded-html.js           # 由 public/index.html 生成的网页快照（构建产物）
├── build-exe.js               # 单文件 EXE 构建脚本（无 GUI 启动器版本）
├── start.bat                  # Windows 便携启动脚本
├── package.json
│
├── public/
│   └── index.html             # 前端全部代码：单文件 HTML + CSS + 原生 JS
│
├── launcher/                  # WinForms 启动器（C#）
│   ├── Launcher.cs            #   控制面板 + 内嵌服务解包 + 进程托管
│   ├── build.js               #   完整构建流水线（esbuild → SEA → csc → EXE）
│   └── make-icon.js           #   零依赖 ICO 生成器（16/32/48/256）
│
├── scripts/
│   ├── install-stub.cjs       # node-datachannel WebRTC 降级桩
│   └── embed-html.mjs         # 把 public/index.html 同步成 embedded-html.js
│
├── stubs/
│   └── node-datachannel/      # 降级桩的目标目录
│
├── build/                     # esbuild 打包产物（已 gitignore）
├── dist/                      # 最终 EXE（已 gitignore）
├── runtime/                   # 便携 Node.js 运行时（已 gitignore）
├── data/                      # 下载内容 / 种子缓存 / 配置（已 gitignore）
│
└── docs/
    ├── architecture.svg
    ├── metadata-pipeline.svg
    └── images/
        ├── launcher-panel.png
        ├── web-ui-home.png
        └── web-ui-loaded.png
```

---

## 环境变量与配置

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8765` | HTTP 监听端口。端口被占用时会提示服务可能已在运行。 |
| `MAGNET_PLAYER_DATA_DIR` | `<EXE 所在目录>/data` | 下载内容、种子缓存、PotPlayer 配置的落盘目录。由 WinForms 启动器通过环境变量注入。 |
| `MAGNET_PLAYER_NO_BROWSER` | 未设置 | 设为 `1` 时服务启动后不自动打开浏览器（WinForms 启动器会自行拉起浏览器）。 |

监听地址固定为 `127.0.0.1`，**不可通过环境变量改为 `0.0.0.0`**——这是刻意的安全约束。

### 目录布局

```
data/
├── torrents/
│   └── {infoHash}.torrent     # 种子缓存，命中后秒开
├── {种子名}/                   # 实际下载内容（按种子原始目录结构）
├── potplayer-path.json         # 用户指定的 PotPlayer 路径
└── download-dir.txt            # 启动器记录的下载目录
```

---

## HTTP API 文档

服务只监听 `127.0.0.1`，以下接口均无需鉴权，但**仅限本机访问**。

### `GET /` · `GET /index.html`

返回网页界面。优先读取磁盘上的 `public/index.html`，读不到时回退到内嵌快照 `embedded-html.js`（单文件 EXE 场景）。

### `GET /api/state`

返回当前任务状态。前端每 1.5 秒轮询一次。

```json
{
  "status": "ready",
  "error": null,
  "name": "31",
  "infoHash": "27e8fa45fe181e0397787b56b4901cdd6ceae1dd",
  "progress": 0,
  "downloadSpeed": 0,
  "uploadSpeed": 1.6,
  "numPeers": 3,
  "dhtNodes": 128,
  "files": [
    { "index": 0, "name": "movie.mp4", "path": "movie.mp4", "length": 8053587,
      "kind": "video", "progress": 0 }
  ]
}
```

`status` 取值：`idle`（空闲）、`loading-metadata`（正在获取元数据）、`ready`（就绪）、`error`（失败，此时 `error` 字段为原因）。

`files[].kind` 取值：`video`、`audio`、`subtitle`、`other`。

### `POST /api/add`

加载一个磁力链接。

```json
{ "magnet": "magnet:?xt=urn:btih:27e8fa45fe181e0397787b56b4901cdd6ceae1dd&dn=..." }
```

- **200** → 返回完整状态（`status` 为 `ready` 或 `error`）
- **400** → 请求体不是合法 JSON，或 `magnet` 不以 `magnet:?` 开头
- **409** → 上一个任务还在获取元数据，请稍候

内部行为：先按 `infoHash` 移除残留任务（避免 WebTorrent 报 duplicate），再依次尝试四级元数据链路，最后才回落到 DHT / Tracker（90 秒超时）。

### `POST /api/remove`

停止当前任务并释放连接。**磁盘上已下载的文件会保留**。

### `GET|HEAD /stream/:index`

按文件序号输出流。支持 HTTP `Range`，响应头包含 `Content-Type`、`Accept-Ranges: bytes`、`Content-Length`，分段请求额外返回 `Content-Range`。

- **200** → 完整内容
- **206** → 部分内容
- **404** → 文件不存在 / 没有已加载的种子
- **416** → Range 越界

### `POST /api/openpot?fileId=:index`

用 PotPlayer 打开本地已下载的文件。

- **200** → `{ "ok": true, "path": "...", "player": "..." }`
- **404** → `POTPLAYER_NOT_FOUND`（未安装）、`NO_TORRENT`、`NO_FILE` 或 `FILE_NOT_READY`（文件尚未下载到本地）

### `GET|POST /api/potplayer`

读取 / 设置 PotPlayer 路径。

- `GET` → `{ "found": true, "path": "C:\\...\\PotPlayerMini64.exe", "customPath": null }`
- `POST` `{ "path": "..." }` → 校验 `.exe` 是否存在后持久化到 `data/potplayer-path.json`；传空字符串则清除自定义路径。

### `POST /api/potplayer/scan`

按文件名在常见安装目录中反查完整路径。

```json
{ "name": "PotPlayerMini64.exe" }
```

→ `{ "matches": ["C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe"] }`

### `GET /api/peers`

导出当前连接的 Peer 地址与 DHT 路由表（**均在内存中，不落盘**），用于排查连接问题。

```json
{
  "torrent": "31",
  "peerCount": 3,
  "dhtCount": 128,
  "peers": [
    { "address": "1.2.3.4", "port": 51413, "downloadSpeed": 0, "uploaded": 0, "downloaded": 0 }
  ],
  "dhtNodes": [{ "address": "router.bittorrent.com", "port": 6881 }]
}
```

### URL 参数

网页界面支持通过查询参数直接跳转加载，方便浏览器扩展调用：

| 参数 | 说明 |
| --- | --- |
| `?magnet_url=<磁力链接>` | 自动填入并加载该磁力链接（自动兼容未做 URL 编码的 `&` 分隔形式） |
| `?magnet=<磁力链接>` | 同上，`magnet_url` 的别名 |
| `&autoplay=1` | 加载完成后自动播放第一个可播放文件 |

示例：`http://127.0.0.1:8765/?magnet_url=magnet:?xt=urn:btih:...&autoplay=1`

---

## 关键技术实现

### 分片优先级调度

WebTorrent 的 `torrent.critical(start, end)` 把指定分片区间标记为最高优先级，客户端会优先向 Peer 请求这些分片。本项目在三个时机调用它：

1. 播放请求到达时，标记**起始分片 + 后续 2 个**；
2. MP4 类文件额外标记**末尾 5 个分片**（`moov` 常在尾部）；
3. `probeMoovAndCritical()` 解析 box 结构后，精确标记 `moov` 所在分片。

每个文件只探测一次（`moovProbed` 集合去重），避免重复的读流开销。

### HTTP Range 解析

服务端完整实现了 `bytes=` 范围的解析与校验，包括后缀范围 `bytes=-N`，并正确处理各种非法情况：

- 格式非法 → **416** + `Content-Range: bytes */{size}`
- `start > end` 或 `start >= size` → **416**
- 结束位置超出文件尾 → 截断到 `size - 1`

### 元数据校验与防污染

从种子缓存站拉回的 `.torrent` 文件**一律不可信**。本项目用 `parse-torrent` 解析后校验 `infoHash` 是否与磁力链接中解析出的一致，不一致直接丢弃并继续下一级。同时校验文件头字节（`0x64` = `d`）与体积上限（20 MB）。

### 元数据缓存回写

任何一级命中都会把 `.torrent` 写回 `data/torrents/{infoHash}.torrent`，下次加载同一个 infoHash 时**零网络秒开**。

### 单文件 EXE 打包流水线

```
public/index.html ──┐
                    ├─► scripts/embed-html.mjs ─► embedded-html.js
                    │
server.js ─► esbuild (bundle, cjs, minify) ─► build/bundle.cjs
                    │
                    ├─► @yao-pkg/pkg --sea (node22-win-x64) ─► dist/bundle.exe
                    │        │
                    │        └─► zlib deflateRaw ─► launcher/payload.bin
                    │                     │
                    │                     └─► csc.exe /target:winexe
                    │                            /resource:payload.bin,magnet_player_payload
                    │                            /resource:app.ico,app_icon
                    │                            /r:System.Windows.Forms.dll /r:System.Drawing.dll
                    │                            launcher/Launcher.cs
                    │                                    │
                    │                                    └─► dist/magnet-player.exe (~34 MB)
                    │
launcher/make-icon.js ─► launcher/app.ico (16/32/48 BMP + 256 PNG，零依赖生成)
```

两个特殊处理：

- `webrtc-polyfill/lib/Blob.js` 的顶层 `await` 不兼容 CJS 打包 → esbuild 插件替换为同步导入 `node:buffer` 的 `Blob`；
- `webtorrent/lib/utp.cjs` 依赖原生模块，无法进单文件 → 替换为空对象并显式关闭 uTP。

WinForms 启动器启动时把内嵌的压缩 SEA 服务解到 `%TEMP%\magnet-player-{hash}\magnet-service.exe`，用 SHA-256 前 6 字节做版本标记，内容未变则复用不重复解压。

---

## 从源码构建单文件 EXE

### 前置条件

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | 22.x | 运行构建脚本与 SEA 运行时 |
| .NET Framework | 4.x（含 `csc.exe`） | 编译 WinForms 启动器 |
| `@yao-pkg/pkg` | 最新 | 把 CJS bundle 打成 Node SEA 单文件 |

`csc.exe` 默认路径为 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`，可通过环境变量 `CSC` 覆盖。

`pkg` 的 CLI 默认路径为项目**同级目录**的 `../pkg-tools/node_modules/@yao-pkg/pkg/lib-es5/bin.js`，可通过环境变量 `PKG_CLI` 覆盖。

```bash
# 安装构建依赖
npm install

# 确保 @yao-pkg/pkg 可用（示例：放在项目同级的 pkg-tools 目录）
npm install --prefix ../pkg-tools @yao-pkg/pkg

# 构建
npm run build:exe
```

产物：`dist/magnet-player.exe`。

> 如果只想要「无 GUI 的纯服务单文件」，用 `node build-exe.js`，产物同样是 `dist/magnet-player.exe`，但它是控制台程序。

---

## 常见问题

<details>
<summary><b>端口 8765 被占用怎么办？</b></summary>

服务启动时会提示：

```
端口 127.0.0.1:8765 已被占用，说明服务可能已经在运行。
直接打开 http://127.0.0.1:8765 即可；若占用者不是本程序，请结束对应进程后重试。
```

用 `netstat -ano | findstr :8765` 找到占用进程 PID，再 `taskkill /PID <pid> /F`。也可以用 `PORT=9000 npm start` 换一个端口。
</details>

<details>
<summary><b>加载磁力链接一直显示「正在通过 DHT / Tracker 获取种子文件列表」？</b></summary>

说明前三级元数据链路都没命中，正在走 P2P 元数据交换。冷门种子（无人做种）确实会失败，90 秒后会返回超时错误。

**加速办法**：把该 `.torrent` 文件放进 `data/torrents/{infoHash}.torrent`，或者放进本机 qBittorrent / uTorrent 的缓存目录，下一次立刻秒开。
</details>

<details>
<summary><b>点击播放没反应 / 一直转圈？</b></summary>

1. 先看 `GET /api/peers`——`peerCount` 为 0 说明一个 Peer 都没连上，多半是网络问题；
2. 试试 `GET /api/state` 的 `dhtNodes`——为 0 说明 DHT 引导失败；
3. 换用 MP4（H.264）测试，MKV / HEVC 在浏览器里本来就解不了；
4. 确认防火墙没有拦截 UDP 端口。
</details>

<details>
<summary><b>拖动进度条很慢？</b></summary>

首次跳转到某个位置时，该位置的分片还没下载到，需要等待几秒缓冲。缓存就绪后再次跳转就会很快。
</details>

<details>
<summary><b>浏览器放不了，但 PotPlayer 按钮也没用？</b></summary>

两点注意：

1. **文件必须已下载到本地**。PotPlayer 打开的是磁盘上的真实文件，如果该文件还没开始下载，服务会返回 `FILE_NOT_READY`；
2. **需要先指定路径**。浏览器不暴露完整路径，所以要用「浏览文件…」选一次，或直接粘贴完整路径。

路径保存后持久化在 `data/potplayer-path.json`，**无需重启服务**。
</details>

<details>
<summary><b>为什么禁用 UPnP / NAT-PMP？</b></summary>

UPnP 会调用 `wmic` 并在路由器上开放端口映射，对一个本机播放工具来说既没必要又扩大了攻击面。本项目只监听本机回环地址，关闭这两项更安全。
</details>

<details>
<summary><b>下载的文件存在哪？</b></summary>

在 `data/` 目录下，按种子的原始目录结构存放。EXE 模式下是 `<EXE 同级>/data`，源码模式下是 `<项目根>/data`，也可以用 `MAGNET_PLAYER_DATA_DIR` 或启动器的「下载目录」按钮改变。
</details>

<details>
<summary><b>停止任务后文件会被删吗？</b></summary>

不会。`POST /api/remove` 只断开连接、停止传输，磁盘上的文件保留。
</details>

---

## 已知限制

- **浏览器解码能力有限**。MKV 容器、HEVC / DTS 音频浏览器无法解码，需要 PotPlayer 接力；压缩分卷（RAR / ZIP）必须完整下载后解压才能播放。
- **冷门种子可能失败**。没有任何 Peer 的种子无法通过 DHT / Tracker 拿到元数据。
- **P2P 必然暴露 IP**。这是 BT 协议的工作方式，不是本项目的缺陷。任务结束后建议点「清空任务」。
- **单文件 EXE 目前只支持 Windows x64**。构建脚本硬编码了 `node22-win-x64` 目标与 `csc.exe`；跨平台需要另行适配。
- **`node-datachannel` 被降级为桩**。项目只用标准 TCP/UDP，不使用 WebRTC 数据通道。

---

## 安全与合规声明

> ⚠️ **请务必阅读**

- 本项目是一个**技术演示与个人工具**，仅供学习 BitTorrent 协议、HTTP Range 流式传输和单文件打包技术之用。
- **只播放你有权访问的内容。** 通过磁力链接获取的影视资源在绝大多数司法辖区都可能涉及著作权侵权，请勿用于传播、分享或商业用途。
- 服务**仅监听 `127.0.0.1`**，不提供任何对外访问能力。请勿修改 `HOST` 常量把服务暴露到局域网或公网——那会变成一个无鉴权的开放代理。
- BT 是 P2P 协议，**客户端默认会上传做种**。这意味着你的 IP 会对 Tracker 和 DHT 节点可见，且会向其他 Peer 发送数据。如果你不希望上传，任务结束后请点「清空任务」。
- 作者不对任何因使用本项目产生的版权争议、流量费用或法律后果承担责任。

---

## 更新日志

### v1.0.0

- 首个公开版本。
- 四级种子元数据回退链路（本地缓存 → BT 客户端缓存 → 种子缓存站 → DHT/Tracker），命中即写回本地缓存。
- HTTP Range 流式播放，支持后缀范围与 `HEAD` 探活。
- 分片优先级调度：`critical` 标记 + MP4 `moov` box 主动探测 + 首尾预取。
- PotPlayer 集成：自动探测、按文件名反查安装路径、路径持久化、无需重启即生效。
- WinForms 单文件 EXE 启动器：内嵌压缩 SEA 服务、实时日志、运行/停止/重启、下载目录切换。
- 禁用 UPnP / NAT-PMP，关闭 uTP，只监听 `127.0.0.1`。
- 修复：`/api/peers` 读取 DHT 路由表时，`bittorrent-dht` 的 `dht.nodes` 是 `KBucket` 而非数组，原先直接调用 `.map()` 会抛 `is not a function`；现统一通过 `dhtNodeList()` 兼容 `toArray()` / 数组 / 普通对象三种形态。`/api/state` 的 `dhtNodes` 计数同步修正（此前恒为 0）。
- 构建流程：`scripts/embed-html.mjs` 抽出网页内嵌步骤，`build-exe.js` 与 `launcher/build.js` 共用，避免逻辑重复。

---

## 致谢

- **[WebTorrent](https://webtorrent.io/)** —— 基于 Node.js 的流式 BT 客户端，本项目的传输内核。
- **[parse-torrent](https://github.com/webtorrent/parse-torrent)** —— 轻量 `.torrent` 解析器，用于元数据校验。
- **[esbuild](https://esbuild.github.io/)** —— 极速的 JS 打包器。
- **[@yao-pkg/pkg](https://github.com/yao-pkg/pkg)** —— Node.js 单文件应用（SEA）打包工具。
- **[PotPlayer](https://potplayer.tv/)** —— 外部播放器接力方案。

作者：**温度·时光**　｜　联系 Q 群：1147689415

---

## 贡献指南

欢迎参与改进。提交 Issue 或 PR 前请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，里面包含复现信息清单、本地自测清单和代码风格约定。

---

## License

本项目采用 [MIT License](LICENSE) 开源。

Copyright © 2026 Magnet Web Player Contributors
