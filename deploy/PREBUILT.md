# Orbit 镜像部署包

**中文** · [English](PREBUILT.en.md)

适用于 Linux x86-64 服务器或使用 Linux x86-64 容器的 Docker Desktop。目标机需要 Docker Engine、支持 `up --wait` 的 Docker Compose 插件、tar 和 SHA-256 校验工具。包内提供应用和 PostgreSQL 18 镜像，可在无法访问镜像仓库和 npm 的环境启动。第三方模型服务等外部功能仍需要相应的网络连接。

以下示例在 Linux 终端执行。首次安装请选一个空目录并运行 `docker compose ls -a`。默认项目名为 `orbit-stack`，已有实例请先阅读文末的升级说明。要在同一台主机上独立试用，请为每条 Compose 命令指定新的 `-p` 项目名，并在 `.env` 里选择空闲的 `ORBIT_PORT`。

## 首次安装

从可信来源取得 `.tar.gz` 和 `.tar.gz.sha256` 两个文件，放在同一目录。将文件名替换为实际版本。任一步失败都请停止，核对报错后再继续。

```sh
release=Orbit-1.0.0-cloud-linux-amd64
sha256sum -c "$release.tar.gz.sha256" &&
  test ! -e "$release" &&
  tar -xzf "$release.tar.gz" &&
  cd "$release" &&
  sha256sum -c SHA256SUMS &&
  docker image load -i images.tar
```

两个镜像都使用 `localhost/orbit-cloud/` 开头的专用标签。版本和镜像标识见 `compose.yaml`。部署保留原有端口、数据卷、备份和恢复方式。随包的 `source/` 包含对应的 Orbit 源码包，`source/debian/` 包含系统组件源码。部署只需导入 `images.tar`，无需解开组件源码。许可和来源见 [第三方声明](../THIRD_PARTY_NOTICES.md)。

**仅本机使用**可以直接启动。**跨设备访问**请先按[HTTPS 入口](../docs/DEPLOYMENT.md#https-入口)配置站点和 `.env`。如需在站点提供 Windows 或 CLI 下载，请另行[放入发行文件](../docs/DEPLOYMENT.md#提供客户端下载)。包里没有预设团队地址、账号、数据库或客户端压缩包。

```sh
docker compose config --quiet &&
  docker compose up -d --pull never --no-build --wait &&
  docker compose ps -a
```

看到 `db` 和 `app` 均为 `healthy`、`init` 正常退出后，访问 [本机首页](http://localhost:4380)。如修改了端口，使用对应的地址。在私密终端执行以下命令，按提示设置平台管理账号 `admin` 的密码。

```sh
docker compose exec app npm run admin:password
```

项目成员使用各自的账号注册和登录。Windows 和 CLI 使用同一个服务根地址。参阅 [Windows 客户端](../docs/WINDOWS.md) 与 [CLI](../docs/CLI.md)。

## 升级和迁移

先在新目录解压、校验并导入镜像。确认新版本兼容当前数据库大版本，再安排成员完成同步，按[备份与恢复](../docs/DEPLOYMENT.md#持久化与备份)进行操作。备份中含有账号和密钥，需加密保管。

- 原机升级时先记下旧实例的 Compose 项目名，检查 `docker compose ls` 和部署配置。在新目录沿用同一项目名、配置和下载目录，并核对卷名。使用 `-p` 的实例在每条 Compose 命令中都要保留该参数。旧应用停止并完成备份后，从新目录执行上面的启动命令。保留旧目录和备份。
- 新服务器恢复时，先将备份放进新目录的 `.local/backups/`，在空卷上执行[恢复命令](../docs/DEPLOYMENT.md#跨服务器迁移与恢复)，完成后再启动。先启动会初始化新数据库，恢复操作会拒绝写入非空卷。
- 此包已含镜像，跳过源码指南里的构建、拉取和替换基础镜像步骤。不要给现有实例执行 `docker compose down --volumes`，该命令会删除数据卷。

启动后检查登录、项目权限、一个真实文件版本的下载和协作文档同步，再切换团队访问入口。
