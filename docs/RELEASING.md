# 维护者发行指南

**中文** · [English](RELEASING.en.md)

[CI](../.github/workflows/ci.yml) 和[发行工作流](../.github/workflows/release.yml)相互独立。提交 PR、合并、推送分支和推送标签都不会自动发布。通过手动选择一个提交，可以发布当时的项目快照，后续提交留待下一版。

## 合并检查

PR、合并队列和 `main` 推送使用同一套[选测规则](../CONTRIBUTING.md#ci-如何选择检查)。[CI](../.github/workflows/ci.yml) 比较基准提交与当前检出，计入删除与改名。网页和 API 改动按模块选择浏览器场景，只改下载页时验证下载、校验和命令复制。应用入口和共享代码验证双人任务协作。`main` 上选中 API 时另验部署和恢复。取不到基准时运行全部自动检查，浏览器采用双人任务协作流程。

- 建议在 Settings → Rules → Rulesets 为 `main` 选取固定的 `PR checks` 作为必需状态。各平台和浏览器任务按需运行，无需分别设为必需。
- 查看第一项任务的摘要即可看到本次选中的组件。基础检查失败、被选中的任务失败、取消或未执行时，汇总不会通过。按计划跳过的任务不阻塞合并。
- 在 Actions → CI → Run workflow 选择 `all` 全量验证，或指定 `repository`、`api`、`smoke`、`web`、`files`、`windows`、`linux`、`deploy`。其中 `smoke` 验证双人任务协作，`web` 包含完整端到端与文件视觉套件，`files` 仅运行文件和视觉回归。手动运行使用单独的汇总名称，不会替代 PR 检查。
- CI 只授予仓库内容读取权限。不要把生产凭据、SSH 密钥或用户数据提供给 PR 测试。

## 准备一个版本

1. 用 `npm version X.Y.Z --no-git-tag-version` 更新根目录 `package.json` 和 npm 锁文件。版本只在根目录声明，构建脚本从这里取得文件名和程序版本。核对[中文](../CHANGELOG.md)和[英文](../CHANGELOG.en.md)更新日志中的同名二级标题，同步更新两份文档示例。
2. 在干净检出中安装依赖，按[贡献指南](../CONTRIBUTING.md#如何测试)运行回归。检查截图、示例域名、第三方归属、许可证完整性和迁移摘要。请保留所有历史 SQL。
3. 在 Windows x64 上验收真实 WebView2、离线启动、多人同步、离线文件、会话、消息和 CLI。若有上一版，设置 `ORBIT_PREVIOUS_DESKTOP_EXE` 指向它的可执行文件，用独立配置验证升级。参阅 [Windows 验收](WINDOWS.md#独立验收)。
4. 在隔离的 Docker 引擎上验证升级。如已有可信旧应用镜像，可将 `ORBIT_PREVIOUS_IMAGE` 设为本地镜像标签，运行 `npm run test:cloud`。测试用临时项目和卷创建旧数据、替换应用，并验证迁移记录、成员和文件。完成后清除该变量。
5. 选定通过检查的提交，复制 `git rev-parse HEAD` 输出的 40 位 SHA。核对 `git show <SHA>:package.json`。使用仓库分支可达的提交，避免把尚未合入的其他改动带入版本。

## 手动发行

从 GitHub Actions 选择 **Release from commit → Run workflow**，工作流本身使用维护者信任的分支。在 `commit` 填入完整 SHA。

- 默认只构建和验证，结果在本次运行的 `orbit-clients` 和 `orbit-cloud` 中保留三天，不创建标签或 Release。
- 准备建草稿时，使用相同 SHA，勾选 `create_draft` 再运行。两台构建机都检出目标提交。最后的独立任务才有写权限，它核对文件和摘要，创建或复用指向目标提交的 `vX.Y.Z` 标签，上传五份包和五个校验文件到草稿。不会移动现有标签或替换已有 Release。
- **标签对仓库读者可见。** 核对草稿对应的提交、资产、下载说明、Windows 未签名提示及升级注意事项。只在维护者明确确认后点击 Publish release。仓库可见性单独管理。
- 构建时间、SDK 和基础镜像可能影响压缩包摘要。只分发同一次运行产生的包与校验文件。已发布内容需要更正时，准备新版本号。

## 本机复核

在全新检出的 Windows x64 上准备 Node.js 24.x（至少 24.12）、npm 11、.NET 10 SDK、PowerShell、Chrome、WebView2、支持 `git archive --mtime` 的 Git、tar 和 Docker Linux amd64 引擎。生成离线镜像包需要 Compose、BuildKit 和支持按平台导出镜像的 Docker API 1.48 或更新版本。构建机需访问镜像仓库、npm、NuGet、Debian Snapshot 和 PostgreSQL APT 归档。请预留数 GB 工作空间。

```powershell
npm ci
npm run build
npm test
npm run test:e2e
npm run test:files
npm run test:visual
npm run build:windows
npm run build:cli
npm run test:windows
npm run test:cli
node tests/downloads-browser.mjs --release
npm run test:cloud
npm run build:prebuilt
$env:ORBIT_PREBUILT_DIR = (Resolve-Path dist).Path
try { node --test tests/cloud-release.mjs } finally { Remove-Item Env:ORBIT_PREBUILT_DIR }
npm run verify:release
```

每条命令成功后再运行下一条。首次部署与升级测试分别运行。独立 CLI 在 Linux Secret Service 下的附加测试见 [CLI 开发验证](CLI.md#开发验证)。

- `dist/` 最终只保留[五个包](../README.md#选择发行包)和各自的 `.sha256`。SHA-256 文件采用小写十六进制、两个空格、完整文件名和 LF。
- `npm run build:cloud` 从 Git 跟踪清单选取部署所需文件。修改源码后必须重新生成源码包、镜像包和两份校验文件。不要在生成镜像包后单独重建源码包。
- 镜像包拒绝覆盖同名文件。重复演练可用 `npm run build:prebuilt -- .local/kit` 另选空目录，并将 `ORBIT_PREBUILT_DIR` 指向该目录。`.local/image-sources/` 只用于缓存经过校验的上游源码。
- 站点的 `/download` 只提供桌面与两种 CLI 包。将三份客户端包和对应校验文件放到部署目录的 `.local/releases/`，再按[站点下载配置](DEPLOYMENT.md#提供客户端下载)检查版本和清单。
