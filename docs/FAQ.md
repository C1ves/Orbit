# 常见问题

**中文** · [English](FAQ.en.md)

## 我只想加入团队，需要部署数据库吗？

不需要。让项目管理者提供团队网站和邀请链接。浏览器直接使用，Windows 客户端与 CLI 填写同一个服务根地址。远程客户端使用 HTTPS，地址中不带 `/api` 或项目路径。

## 如何切换界面语言？

打开 **显示设置 → 语言**，选择「简体中文」「English」或「跟随系统」。默认跟随浏览器或 Windows 的显示语言。中文环境显示简体中文，其他环境显示英文。

浏览器和 Windows 客户端分别记住选择。切换语言不会翻译已有的项目名、任务、文档和消息。Windows 和 Linux 上的 CLI 均使用英文。

## 网页能打开，为什么另一台设备连不上？

默认仅发布本机 `127.0.0.1:4380`。在手机或另一台电脑上输入 `localhost` 会访问那台设备自己。按[HTTPS 入口](DEPLOYMENT.md#https-入口)设置可访问域名、证书和 `ORBIT_ORIGIN`。聊天或编辑断线时检查反向代理的 WebSocket 升级与事件流缓冲设置。

## 怎么知道初始化是否成功？

在 `compose.yaml` 所在目录执行以下命令。如用过 `-p`，每次都指定相同项目名。

```sh
docker compose ps -a
docker compose logs --tail 60 init db app
curl -fsS http://127.0.0.1:4380/healthz
```

`init` 正常退出是预期行为。`db` 和 `app` 应为 `healthy`。更换端口后也要修改检查地址。资源不足或镜像无法下载时，可先核对磁盘与内存，或按[镜像包指南](../deploy/PREBUILT.md)导入离线包。请先脱敏再分享日志。

## 从旧版升级后，为什么像是一个空站点？

先停止新实例的写入。对照旧记录核对 Docker 上下文、`docker compose ls -a`、项目名和三个卷的名称。换目录、换主机或遗漏 `-p` 都可能切换到其他卷。请保留现有卷，按[升级指南](DEPLOYMENT.md#升级)排查。若迁移报摘要不一致，恢复匹配的 SQL 文件，保留错误信息和备份。

## 恢复为什么拒绝非空卷？

恢复只写入新的空卷，首次 `up` 已会生成密钥。用独立项目名和端口重新准备恢复环境，将整份备份放到 `.local/backups/`，先执行 `restore`，成功后再启动。按[恢复清单](DEPLOYMENT.md#跨服务器迁移与恢复)核对账号、文件版本、协作内容和授权。服务端备份不含未同步的桌面草稿。

## 下载页为什么为空？Windows 要安装吗？

自托管服务默认不附客户端。站点维护者按[提供客户端下载](DEPLOYMENT.md#提供客户端下载)放入同版本压缩包及原名校验文件，再重启 `app`。也可从 [GitHub Releases](https://github.com/C1ves/Orbit/releases) 获取。Windows 只需完整解压便携 ZIP，保留 `web` 目录。首版未签名，核对来源和摘要后再启动。图形端需要 WebView2。

## 离线时能看到文件名，为什么打不开原件？

项目副本会缓存文件目录，原件需联网时另选「保留离线副本」。待同步修改请先联网确认或导出，再退出账号或清理本机副本。权限被收回或项目归档时，先查看「同步与离线」中的提示。[Windows 离线指南](WINDOWS.md#离线前离线中和恢复后)

## CLI 是否需要模型密钥？

不需要。使用 `orbit login` 获取项目授权，`orbit auth status --json` 核对当前账号，`orbit projects` 查看项目。短码过期请重新登录。只有启用项目 Pi 助手才需在站点配置模型服务。[CLI 使用说明](CLI.md) · [Pi 配置](PI.md)

## 应该在哪里反馈问题？

请在 [GitHub Issues](https://github.com/C1ves/Orbit/issues/new/choose) 提交版本、系统、部署方式与最小复现步骤。发布前移除凭据、服务器地址和私人内容。
