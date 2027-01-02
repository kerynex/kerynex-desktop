<p align="center">
  <img src="src/renderer/src/assets/kerynex.svg" width="88" height="88" alt="Kerynex">
</p>

<h1 align="center">Kerynex Desktop</h1>

<p align="center">在 macOS、Windows 和 Linux 上使用 Kerynex。React 提供会话与聊天界面，Electron 主进程管理账号、连接和系统通知。</p>

<p align="center">简体中文 · <a href="README.en.md">English</a></p>

[快速开始](#快速开始) · [测试与打包](#测试与打包) · [源码导览](#源码导览) · [贡献指南](CONTRIBUTING.md)

在聊天输入框中用 `/md 正文` 发送 Markdown。普通文字保持原样，回复和 @ 提及沿用文本消息格式。

## 快速开始

**开发环境** · Node.js 24 / 26 · pnpm 10.18.3 · Buf CLI

将 [kerynex-proto 268ee07fa046](https://github.com/kerynex/kerynex-proto/tree/268ee07fa046ddcdb1750790311e5fd52986e2d9) 检出到同级目录 `../kerynex-proto/`。在 `kerynex-desktop/` 下执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm prepare:local
pnpm dev
```

`prepare:local` 生成 TypeScript 协议类型和图标。开发窗口打开后即可检查界面，登录需要独立运行的服务端。

## 配置服务

首次启动默认连接 `https://kerynex.codectn.com`。可使用邮箱和密码登录。服务开启邮件验证后，也可用邮箱验证码注册、登录或找回密码。macOS 仅在内存中保留登录凭据，不访问系统钥匙串。完全退出后需要重新登录。其他平台在系统密钥存储不可用时也使用内存会话。

打包版的服务地址需要 HTTPS，网关需要 WSS。开发模式可用 `http://localhost:端口`。如果保存过 HTTP 地址，请先在服务设置中改用 HTTPS。未发送的聊天文字草稿按服务和账号保存在本机，发送或清空输入后移除。草稿不会同步到其他设备。

若要更改构建时默认值，在项目根目录的 `.env.local` 设置 `VITE_API_BASE_URL`。已保存的自定义地址优先。更新通道使用 `VITE_RELEASES_BASE_URL` 和 `VITE_RELEASE_CHANNEL`。这些值可能进入客户端，请勿放入凭据。

编辑或撤回最新消息时，会话列表会同步更新。草稿和已读位置保持不变。

## 登录设备

打开「设置 → 登录设备」，按登录时间核对设备。选择其他设备旁的「移除」并确认，对方设备需要重新登录。

## 附件传输

下载遇到连接中断、限流或临时网关故障时，客户端会使用原链接从头重试，最多再试 3 次。只有在首分钟内、签名有效期还剩两秒以上时才会发起重试。若链接已过期，请重新点击下载。大文件重试会再次消耗流量。

上传遇到 429 时自动退避。若签名要求禁止覆盖，连接中断、408、502、503 或 504 也可触发最多 3 次重试。每次都使用原链接从头上传，所有重试合计最多 8 次，仅在首分钟且签名还剩两秒以上时发起。存储报告冲突时不会自动确认或发送消息。

## 测试与打包

停止开发进程后运行以下命令。

```sh
pnpm exec tsc -b
pnpm test
pnpm build
```

构建输出位于 `out/`。仅更新协议时运行 `pnpm generate`。制作本机安装包可选择 `pnpm dist:mac`、`pnpm dist:win` 或 `pnpm dist:linux`，需要对应平台工具。打包前检查 [资源清单](electron-builder.yml)，确认只包含本次构建输出、必要依赖和指定图标。

在 macOS 上运行 `pnpm dist:mac:local` 可为两种架构生成临时签名的 ZIP 和 DMG。使用 `bash scripts/verify-local-mac.sh` 解包检查签名、架构和版本。如需 Apple 认可的发布者身份，请使用开发者证书签名并完成公证。

仅更新图标时，修改[应用图标](src/renderer/src/assets/kerynex.svg)或[单色托盘图标](src/renderer/src/assets/tray.svg)，运行 `pnpm generate:icons`。安装包使用 `build/` 下的 PNG、ICO 和 ICNS 文件。

## 源码导览

| 路径 | 用途 |
| --- | --- |
| [`src/main/`](src/main/) | 主进程、存储和网络 |
| [`src/preload/`](src/preload/) | 主进程与渲染进程之间的桥接 |
| [`src/renderer/`](src/renderer/) | React 视图和状态 |
| [`src/shared/`](src/shared/) | 共享类型和多语言资源 |
| [`src/generated/`](src/generated/) | 生成的协议绑定 |

## 版本发布

维护者推送新的稳定标签 `vMAJOR.MINOR.PATCH` 后，[工作流](.github/workflows/verify.yml)会在检查通过后创建 [GitHub Release](https://github.com/kerynex/kerynex-desktop/releases)。发布 macOS 的 Intel 与 Apple 芯片版 DMG 和 ZIP、Windows x64 安装程序、Linux x64 AppImage 和 `desktop.json`。macOS 使用临时签名，未经 Apple 公证。Windows 安装程序未签名。

下载后可对照 `SHA256SUMS` 检查文件，或用下面的命令验证构建来源。

```sh
gh attestation verify ./FILE --repo kerynex/kerynex-desktop
```

## 参与项目

[贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [安全报告](SECURITY.md)

## 许可证

[第三方声明](third-party/COMPONENTS.txt)包括[直接打入脚本和样式的依赖](third-party/BUNDLED-NOTICES.txt)。更新依赖后，核对主进程、预加载和界面实际使用的模块，按需更新清单，用 `node scripts/bundled-notices.cjs --write` 重新生成声明并检查差异。打包时会检查声明是否与已安装版本一致。

项目源码和文档采用 [Mozilla Public License 2.0](LICENSE)（MPL-2.0）。第三方组件遵循各自的许可证。

许可证不授予 Kerynex 名称或标志的商标权。发布衍生版本时，请清楚标明发布者，避免暗示获得官方认可。
