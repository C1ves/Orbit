# 为 Orbit 做贡献

**中文** · [English](CONTRIBUTING.en.md)

欢迎用中文或英文提交问题、文档修订、测试和代码。想改动多人协作行为、数据结构或界面流程时，建议先在 Issue 里描述遇到的场景。反馈请使用[问题模板](https://github.com/C1ves/Orbit/issues/new/choose)，并移除私人信息。

## 准备开发环境

需要 Node.js 24.x（至少 24.12）、npm 11、Git 和启用 Linux 容器的 Docker。完整部署用 `compose.yaml`，开发数据库用 `compose.dev.yaml`，两者的项目名和卷各自独立。请使用测试账号和独立的测试数据。

```sh
npm ci
npm run db:up
npm run migrate
npm run dev
```

浏览器访问 [开发服务器](http://127.0.0.1:5173)。可选配置见 [.env.development.example](.env.development.example)。使用开发示例时把副本命名为 `.env`，仅保存在本机。默认数据库参数仅用于本机开发。用 `docker compose -f compose.dev.yaml stop` 停止开发数据库并保留数据。

## 提交变更

1. 从当前 `main` 创建工作分支。一个 PR 解决一个问题，说明复现方法、预期行为和修改范围。
2. 先查阅[产品定位](PRODUCT.md)、[权限说明](docs/PERMISSIONS.md)或[设计指南](DESIGN.md)。跨端协议放在 `packages/contracts`。界面变动请在中英文下验证键盘操作、明暗主题、窄窗口和长文本。
3. 修复问题时补上能重现问题的测试。SQL 迁移按三位序号追加到 `apps/api/sql`。已执行文件的字节参与校验，请保留原有迁移。提交数据库变更时说明升级、备份和恢复验证方式。
4. 保留 LF 换行。仅格式化自己改动的文件，例如 `npx prettier --write path/to/file.ts`。依赖有变化时，一并更新 `package-lock.json` 和第三方声明。涉及使用方式的改动请同步更新中英文指南。
5. 推送前检查 `git diff --cached --check` 和文件清单。排除配置、访问令牌、密钥、用户资料、备份、截图中的真实内容、构建目录和测试输出。

网页界面文案用 `tr()` 包装，在 [en.json](apps/web/src/en.json) 补上英文，保留占位符。网页和 CLI 共用 [server.en.json](apps/web/src/server.en.json) 中的服务端消息。用户输入保留原文。

## PR 和提交标题

PR 标题和合入 `main` 的提交首行统一使用英文，采用[约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)的 `type(scope): summary` 格式。PR 正文、Issue、讨论及提交正文可用中文或英文，无需重复翻译。

```text
fix(web): keep long project names readable on narrow screens
feat(macos): add a native project switcher
docs: explain how to restore a backup
ci: select browser checks by feature
```

- `type` 使用小写。新功能用 `feat`，修复用 `fix`，其余常用 `docs`、`test`、`refactor`、`perf`、`build`、`ci` 和 `chore`。
- `scope` 可省略或按实际模块填写，如 `web`、`api`、`windows`、`cli` 或新增的平台名。半角冒号后留一个空格。
- 用英文动词原形开头，说明具体改动。破坏兼容性的变更在冒号前加 `!`，如 `feat(api)!: require a project ID for file uploads`，并在正文说明迁移方法。
- 不熟悉英文可以先用中文描述改动，维护者会协助整理标题。合并时检查最终标题，选择 Squash and merge 时用整理后的 PR 标题。无需为此重写开发分支的中间提交。

## 如何测试

`npm run build` 先做前后端类型检查，再构建网页和许可声明。接口与浏览器测试创建独立 PostgreSQL 18 容器，监听本机随机端口。模型用例使用模拟服务。测试会生成含中文的 PDF，请确保系统安装了中文字体。Ubuntu 和 Debian 可使用 `sudo apt-get install fonts-noto-cjk fonts-wqy-zenhei`。浏览器默认使用已安装的 Chrome，或设置 `ORBIT_BROWSER=msedge`。首次运行需要拉取测试镜像。

| 命令 | 覆盖范围 |
| --- | --- |
| `npm test` | API、项目权限、迁移、协作、助手、消息、设备登录和发行约束 |
| `npm run test:smoke` | 构建后运行双人协作流程。指定模块用 `npm run test:smoke -- downloads`，可追加多个模块名 |
| `npm run test:language` | 构建后验证语言切换、偏好保存、跨标签页同步和英文页面布局 |
| `npm run test:e2e` | 构建及主要浏览器流程，含项目、消息、文件引用、Pi、Agent 和设备授权 |
| `npm run test:files`、`npm run test:visual` | 文件操作、预览、触控、键盘、布局和动效。视觉用例需要先生成 Web 构建 |
| `npm run test:cloud` | 从源码包构建，检查初始化、容器替换、备份及空卷恢复 |
| `npm run build:windows`、`npm run test:windows` | [Windows 宿主、离线同步与随包 CLI](docs/WINDOWS.md#独立验收) |
| `npm run build:cli`、`npm run test:cli` | [Windows 与 Linux CLI 的真实发行包](docs/CLI.md#开发验证) |
| `npm run verify:release` | 核对 `dist/` 中五个包和五个校验文件 |

桌面端和独立 CLI 打包需要 .NET 10 SDK。Windows 集成验收还需要 Chrome、WebView2 和 Docker Linux 容器。测试会重建网页资源，多个执行构建的套件请顺序运行。

## Pull Request

请说明改动目的、实际运行的检查和仍需帮忙验证的环境。新图片、字体和第三方代码请提供来源与许可。提交者应有权按项目的 [MIT](LICENSE) 许可贡献相应内容。纯文档修改不必安装 Docker。贡献一个客户端也无需先配齐其他平台的工具链。

### CI 如何选择检查

[CI](.github/workflows/ci.yml) 根据本次改动选择任务。每个 PR 都会核对版本、文档链接、英文词条与占位符、迁移摘要和跟踪文件，最后汇总到 `PR checks`。多个模块共用一次浏览器构建，每个选中的场景只跑一次。

| 改动示例 | PR 额外检查 |
| --- | --- |
| README、截图、Issue 模板或独立的 `clients/macos/` | 无 |
| `apps/api/` | 构建、接口、迁移、云端源码包和浏览器关键流程 |
| `apps/web/src/downloads/` | 构建、下载三个包与校验文件、复制登录命令、检查手机和桌面布局 |
| 文档附件、上传队列或项目单文件上限 | 验证调整上限、粘贴与上传、同名保留、预览和撤销 |
| 网页语言设置或英文词表 | 构建和语言切换。改动 `server.en.json` 还会检查两端 CLI |
| 其他网页模块 | 构建及[对应的浏览器场景](scripts/browser-checks.mjs)。应用入口和通用组件验证双人任务协作 |
| `clients/windows/Desktop/` | Windows 便携包和随包 CLI。网页的桌面适配层也会触发 Windows 构建 |
| `clients/cli/` 或 `clients/windows/Cli/` | Windows 和 Linux CLI 构建与启动 |
| `compose.yaml` 或部署脚本 | API、源码包、Docker 部署和恢复 |
| 共享协议、根依赖清单或 CI 选择规则 | API、浏览器关键流程、Windows、Linux |

使用 Node.js 24 即可在本地预览选测范围，不需要先安装依赖。可以传多个仓库相对路径。

```sh
node scripts/ci.mjs clients/macos/Package.swift docs/MACOS.md
node scripts/ci.mjs apps/web/src/downloads/DownloadPage.vue
node scripts/ci.mjs apps/web/src/App.vue packages/contracts/files.ts
```

输出中的 `scenarios` 列出快速检查。例如 `["downloads", "tasks"]` 可在构建后用 `npm run test:smoke -- downloads tasks` 复现。每个场景独立创建测试数据。

### 增加客户端

例如，macOS 原型可以放在 `clients/macos/`，在目录内写明系统版本、运行步骤、已验证的功能和限制。PR 可附脱敏截图和本机验证结果。若有平台专用检查，可在贡献中提供独立的手动工作流，或在[选测规则](scripts/ci.mjs)中接入相应任务并增加[用例](tests/ci.test.mjs)。是否加入正式发行包可另行讨论。

普通 PR 和合并到 `main` 后的检查自动运行。主分支上的 API 改动还会验证 Docker 部署和恢复。如需排查特定问题，贡献者可以在本地运行上表中的对应测试。维护者也可在 [Actions → CI](https://github.com/C1ves/Orbit/actions/workflows/ci.yml) 选择 `web` 运行完整浏览器回归，或选 `files` 只检查文件与视觉交互。CI 不创建标签，也不发布版本。[发行流程](docs/RELEASING.md)单独选择提交。
