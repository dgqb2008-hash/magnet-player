# 贡献指南

感谢你愿意为「磁力网页播放器」付出时间！这个项目很小，代码都在一个仓库里，欢迎任何形式的贡献。

## 报 Bug

开一个 Issue 时，麻烦带上这些信息，能省下很多来回沟通：

- 你的系统版本（Windows 10 / 11，具体版本号）
- 运行方式：单文件 EXE 还是源码 `npm start`
- 复现步骤：贴出磁力链接的 infoHash（**不要贴完整的磁力链接**，尤其涉及版权内容的）
- 页面上的错误提示截图，或 `GET /api/state` 与 `GET /api/peers` 的返回
- 服务端控制台 / 启动器日志里 `[metadata]`、`[stream error]` 开头的行

## 提 PR

1. Fork 仓库，从 `main` 切一个分支：`git checkout -b fix/xxx`
2. 改动保持聚焦，一个 PR 只做一件事
3. 提交信息用中文或英文都可以，格式建议：`fix: 修复 xxx` / `feat: 新增 xxx` / `docs: 补充 xxx`
4. 跑一遍基本自测（见下）再提交

### 本地自测清单

```bash
npm install
npm start
```

- [ ] 打开 <http://127.0.0.1:8765> 页面正常渲染
- [ ] 粘贴一个**你有权访问的**测试磁力链接，能正常列出文件清单
- [ ] 点击「播放」，视频能起播、拖进度条不报错
- [ ] 点「清空任务」后，服务状态回到 `idle`
- [ ] 改了 `public/index.html` 后执行 `npm run build:html`，`embedded-html.js` 应同步更新
- [ ] 改了 `README.md` 后执行 `node scripts/check-readme.cjs`，校验图片路径、锚点链接与代码块完整性

### 改了前端之后

`public/index.html` 是唯一的界面源文件，**不要直接编辑 `embedded-html.js`**。改完执行：

```bash
npm run build:html
```

然后把 `public/index.html` 和 `embedded-html.js` 一起提交（两者都要进仓库，单文件 EXE 依赖后者）。

### 构建单文件 EXE

改了 `server.js` 或 `launcher/` 下的文件后，请顺手验证 EXE 仍能构建：

```bash
npm run build:exe
```

构建依赖 `@yao-pkg/pkg` 和 .NET Framework 的 `csc.exe`，详见 README 的「从源码构建单文件 EXE」一节。**不要把 `dist/` 和 `build/` 提交进仓库**（已在 `.gitignore` 中）。

## 代码风格

- **服务端**（`server.js`）：标准 ESM，2 空格缩进，不加分号，注释用中文
- **前端**（`public/index.html`）：原生 JS，不引入任何框架或构建工具
- **启动器**（`launcher/Launcher.cs`）：C# / .NET Framework，WinForms
- 新增依赖前请先开 Issue 讨论——运行时依赖目前刻意保持在 2 个

## 翻译

界面目前只有简体中文。如果你愿意补充其他语言，直接改 `public/index.html` 里的文案即可。

## 重要提醒

本项目是一个**技术演示与个人工具**。请确保你的改动：

- 不让服务监听 `0.0.0.0` 或任何非回环地址
- 不引入会在用户机器上开放端口映射（UPnP / NAT-PMP）的默认行为
- 不加入任何绕过版权保护、注入广告或收集用户数据的功能

## 许可

你做出的贡献将以 [MIT License](LICENSE) 发布。
