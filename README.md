# <img src="apps/web/public/orbit.svg" width="36" alt="" /> Orbit

**中文** · [English](README.en.md)

Orbit 是面向小团队的自托管协作空间。团队可以在浏览器里讨论项目、分派任务、共同编辑 Markdown 文档和白板，或用 Windows 客户端离线工作。

[快速启动](#快速启动) · [下载](#选择发行包) · [部署指南](docs/DEPLOYMENT.md) · [常见问题](docs/FAQ.md)

![校园开放日项目的任务看板，展示负责人、截止日期和从待处理到已完成的四个阶段](docs/images/board.png)

- **从讨论到交付**　把消息或白板便签转成任务，在[协作文档](docs/images/document.png)中跟踪进度。验收记录保留提交时的文件版本，即使后来有人上传了新版。
- **离线编辑**　提前缓存项目，断网后继续编辑文档和白板。重连后，客户端会[核验权限并合并修改](docs/WINDOWS.md#重连后如何处理离线修改)。
- **按项目授权**　通过 [CLI](docs/CLI.md#设备授权流程) 让本地 Agent 访问指定项目。也可配置 [Pi 助手](docs/PI.md)，基础协作无需模型密钥。

## 快速启动

团队已有服务时，直接打开团队网址或用 [Windows 客户端](docs/WINDOWS.md)连接。

在网页或 Windows 客户端的 [显示设置 → 语言](docs/FAQ.md#如何切换界面语言) 中切换中英文。CLI 使用英文。

在本机从源码启动需要 Git、Docker 和支持 `up --wait` 的 Compose 插件。使用 Linux 容器，首次构建需访问镜像仓库和 npm。

```sh
git clone https://github.com/C1ves/Orbit.git
cd Orbit
docker compose up -d --build --wait
docker compose exec app npm run admin:password
```

按提示设置 `admin` 密码，然后打开 [localhost:4380](http://localhost:4380)，注册个人账号并创建项目。默认仅本机可访问。邀请团队成员前，请先[配置 HTTPS](docs/DEPLOYMENT.md#https-入口)。

## 选择发行包

从 [GitHub Releases](https://github.com/C1ves/Orbit/releases) 下载所需的包和同名 `.sha256` 校验文件。以下以 v1.0.0 为例。

| 用途 | 文件 |
| --- | --- |
| [Windows 10/11 免安装客户端](docs/WINDOWS.md#解压和启动)，含 CLI | `Orbit-1.0.0-win-x64.zip` |
| [Windows 命令行工具](docs/CLI.md#解压和运行) | `Orbit-1.0.0-cli-win-x64.zip` |
| [Linux 命令行工具](docs/CLI.md#解压和运行)，需要 glibc | `Orbit-1.0.0-cli-linux-x64.tar.gz` |
| [用 Docker 从源码部署](docs/DEPLOYMENT.md#启动) | `Orbit-1.0.0-cloud.tar.gz` |
| [Linux amd64 离线部署](deploy/PREBUILT.md)，含应用和数据库镜像 | `Orbit-1.0.0-cloud-linux-amd64.tar.gz` |

Windows 包未签名。请从可信来源下载，核对 SHA-256 后完整解压。桌面端需要 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。

## 文档与贡献

- **自托管**　[部署架构](docs/DEPLOYMENT.md#单机部署与端口映射) · [备份](docs/DEPLOYMENT.md#备份) · [升级](docs/DEPLOYMENT.md#升级) · [迁移与恢复](docs/DEPLOYMENT.md#跨服务器迁移与恢复)
- **团队使用**　[成员权限](docs/PERMISSIONS.md) · [Windows 离线使用](docs/WINDOWS.md) · [Agent 快速接入](docs/AGENT-QUICKSTART.md)
- **参与项目**　[贡献指南](CONTRIBUTING.md) · [反馈问题](https://github.com/C1ves/Orbit/issues/new/choose) · [更新日志](CHANGELOG.md)

[![CI](https://github.com/C1ves/Orbit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/C1ves/Orbit/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-4955cf)](LICENSE)

[MIT](LICENSE) © C1ves · [第三方声明](THIRD_PARTY_NOTICES.md)
