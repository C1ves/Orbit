# 部署与维护

**中文** · [English](DEPLOYMENT.en.md)

网页、Windows 客户端和本地 Agent 共用一套 Orbit 云端。准备支持 BuildKit 的 Docker 和带 [`up --wait`](https://docs.docker.com/reference/cli/docker/compose/up/) 的 Docker Compose 插件，使用 Linux 容器。Windows 和 macOS 可使用 Docker Desktop。宿主机无需安装 Node.js、PostgreSQL 或 npm。

## 启动

已有实例请先看[升级](#升级)。从备份重建请先看[迁移与恢复](#跨服务器迁移与恢复)，避免提前初始化空库。

首次安装时，已有完整源码可直接进入 [compose.yaml](../compose.yaml) 所在目录。使用云端发行包时，先将从可信渠道取得的 `.tar.gz` 和对应的 `.tar.gz.sha256` 放在一起。下面是 Linux 上解压 1.0.0 的示例，请替换为实际文件名。校验失败请停止。

```sh
pkg=Orbit-1.0.0-cloud.tar.gz
sha256sum -c "$pkg.sha256" &&
  mkdir orbit-cloud &&
  tar -xzf "$pkg" -C orbit-cloud &&
  cd orbit-cloud
```

发行包包含构建所需的源码，不含实例数据、密钥、`.env` 或桌面客户端压缩包。首次构建需访问基础镜像仓库和 npm。仅本机使用可直接启动，跨设备使用先按[访问方式](#访问方式)在该目录配置 `.env`。后文的 Compose 命令都在该目录执行。

```sh
docker compose config --quiet &&
  docker compose up -d --build --wait &&
  docker compose ps -a
```

`db` 和 `app` 应显示 `healthy`，`init` 成功完成后显示 `Exited (0)`。默认配置下执行 `curl -fsS http://127.0.0.1:4380/healthz` 应得到 `{"ok":true}`。接着在私密终端[设置管理员密码](#管理员)。

## 访问方式

### 单机部署与端口映射

[默认配置](../compose.yaml)只在宿主机的 `127.0.0.1:4380` 发布应用。本机试用时打开 [http://localhost:4380](http://localhost:4380)。跨设备使用时，可在宿主机上配置[反向代理](#https-入口)。将 `ORBIT_ORIGIN` 设为团队的 HTTPS 地址后，本机也请使用该地址登录。下图的实线表示请求路径，虚线表示容器对持久卷的访问。

```mermaid
flowchart TD
    team["团队设备"] -->|HTTPS| proxy["宿主机反向代理"]
    proxy -->|HTTP| host["127.0.0.1:4380"]
    local["本机试用"] -->|HTTP| host
    host -->|端口映射| app["app:4310"]
    app -. 读写 .-> files[(files)]
    app -. 只读 .-> keys[(keys)]
    app --> db["db:5432"]
    db -. 只读 .-> keys
    db -. 读写 .-> data[(data)]
```

Docker 把宿主机端口映射到 `app:4310`。应用在容器网络内连接 `db:5432`，数据库不向宿主机发布端口。应用读写 `files`，数据库读写 `data`，两者都只读挂载 `keys`。[备份和恢复](#持久化与备份)时需要保留这三个卷的内容。

如需换端口，在根目录的 `.env` 设置 `ORBIT_PORT`，再执行 `docker compose up -d --wait`。容器内端口不变，宿主机上的代理需同步更新转发地址。建议使用 [Docker Engine 28 或更新版本](https://docs.docker.com/engine/network/port-publishing/)，避免旧版的回环端口被同网段其他设备访问。

### 可信局域网内的网页直连

仅用于可信网络里的 HTTP 网页访问。**Windows 客户端和 CLI 仅允许本机回环地址使用 HTTP，连接另一台机器时请配置 [HTTPS 入口](#https-入口)。** 网页直连可在 `.env` 中设置以下两项。

```dotenv
ORBIT_HOST=0.0.0.0
ORBIT_PORT=4380
```

用服务器的实际 IP 打开站点，例如 `http://192.168.1.20:4380`。Orbit 根据访问地址生成邀请链接、Agent 提示词和 API 地址。使用同一端口直连时留空 `ORBIT_ORIGIN`。请从其他设备也能访问的地址复制链接。

`0.0.0.0` 会向所有 IPv4 网络接口发布端口。按需用主机网络规则或云安全组限制访问来源。**HTTP 不加密密码、会话、令牌和项目内容**，请仅在可信网络使用。公网建议使用 [HTTPS](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Transport_Layer_Security)。

如果使用域名、外部端口与 `ORBIT_PORT` 不同，或需限定唯一访问地址，将 `ORBIT_ORIGIN` 设为浏览器实际使用的完整地址，例如 `http://team.example.org:8080`。保留非标准端口，不带路径、查询参数或片段。该设置不会修改监听端口，也不会自动配置端口转发。

### HTTPS 入口

由部署者管理域名、反向代理和证书续期。代理与 Orbit 在同一台主机时，保留默认的回环监听，在 `.env` 中将 `ORBIT_ORIGIN` 设为实际外部地址。

```dotenv
ORBIT_HOST=127.0.0.1
ORBIT_PORT=4380
ORBIT_ORIGIN=https://team.example.org
```

代理在站点根路径转发所有请求，包括网页深链、`/device`、`/download`、`/downloads/`、`/api/`、`/collab` 和 Agent 的发现文档。保留请求的 `Range` 与响应的 `Content-Range`。请勿记录请求体、Cookie 或 Authorization 请求头。

- 将宿主机上的代理指向 `http://127.0.0.1:4380`，保留用户访问的主机、端口、Origin 和 Cookie。代理应覆盖客户端提交的转发头，设置实际 Host、`X-Forwarded-Proto: https`、`X-Forwarded-Host` 和可信的 `X-Forwarded-For`。
- `/collab` 需要 [WebSocket 升级](https://nginx.org/en/docs/http/websocket.html)。项目事件流和 Pi 生成请求需要关闭响应缓冲，设置足够长的读取超时。
- 应用默认只信任 Docker 网关直连的代理。若代理本身也在容器内，其 `127.0.0.1` 指向代理容器自己。请将代理接入应用所在网络，转发到 `app:4310`，并通过 `ORBIT_TRUST_PROXY` 指定该代理的实际地址。不要信任任意来源。

例如，域名和证书已配置的 Nginx 可在 `http` 块中加入以下映射。若已有同等映射，复用现有变量即可。

```nginx
map $http_upgrade $orbit_connection {
    default upgrade;
    ''      close;
}
```

将以下 `location` 放入直接接收客户端请求的 HTTPS `server` 块。示例允许上传 5 GiB 的文件，另留 1 MiB 给 multipart 请求头和边界。请按所有项目中最大的单文件上限调整 [Nginx 请求大小](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size)。关闭请求缓冲可边接收边转发文件，[关闭响应缓冲](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering)可及时显示事件和生成进度。

```nginx
location / {
    proxy_pass http://127.0.0.1:4380;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $orbit_connection;
    client_max_body_size 5121m;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_read_timeout 600s;
}
```

用 `nginx -t` 检查配置，通过后按主机的服务管理方式重载。Orbit 启动后，从客户端所在网络检查实际域名。

```sh
site=https://team.example.org
curl -fsS "$site/healthz"
curl -fsS "$site/AGENT.md" | sed -n '1,5p'
curl -fsS -o /dev/null "$site/openapi.json"
```

健康检查只验证应用和数据库。再确认 `/AGENT.md` 里的地址使用正确的外部协议、主机和端口，两个成员可同时编辑文档，看板无需刷新即可更新，原件可以按项目文件名下载。将这个根地址填入 [Windows 客户端](WINDOWS.md) 和 [CLI](CLI.md) 的 `orbit login --server`。同一轮设备登录须始终使用同一地址。在浏览器中由项目成员本人确认授权。

## 提供客户端下载

自托管源码包不含桌面二进制。服务不依赖桌面端，可以单独部署。要启用本站公开下载，把所需文件与相邻的 `.sha256` 校验文件放到 `compose.yaml` 同级的 `.local/releases/`。可只提供其中一项。请根据根目录 `package.json` 中的版本替换下表的 `1.0.0`。

| 下载内容 | 文件 |
| --- | --- |
| Windows 免安装客户端，含 Windows CLI | `Orbit-1.0.0-win-x64.zip` |
| Windows 独立 CLI | `Orbit-1.0.0-cli-win-x64.zip` |
| Linux 独立 CLI | `Orbit-1.0.0-cli-linux-x64.tar.gz` |

在可信构建环境中生成并验证这些文件。每个校验文件名是完整文件名加 `.sha256`，内容为 64 位十六进制摘要、两个空格及文件名。校验用于比对传输前后的内容，软件来源需另行确认。仅允许维护者写入发布目录，确保容器的普通用户可读取文件。该目录独立于项目资料、数据卷、密钥和备份。

首次部署时，正常启动即可。已运行时，先放好文件，再运行 `docker compose restart app` 重新检查。发行目录以只读方式挂载，启动时计算每个文件的 SHA-256，仅发布名称、版本、摘要均与预期相符的包。直接运行源码时可通过 `ORBIT_RELEASES` 指定发行目录。

浏览器打开 `/download`，核对可用版本。`/downloads/manifest.json` 列出当前服务提供的包、字节数和摘要，`/downloads/<文件名>` 支持单段断点续传。页面和这些文件无需登录。若返回空清单，检查文件名、权限和应用启动日志。迁移时单独复制需要继续发布的包，或重新构建。

## 管理员

新库预留 `admin`，默认未激活。部署者在私密交互终端执行以下命令，按提示输入两次密码。远程操作请使用带终端的 SSH 连接，不加 `-T`。

```sh
docker compose exec app npm run admin:password
```

密码会以带盐哈希写入数据库，修改前长期有效。普通重启、容器重建和升级均保留原密码。再次执行命令会重置密码，并撤销该账号原有会话和 Agent 授权。该命令不会解除已绑定的验证器，也不会启用被停用的账号。

本地和服务器的登录规则相同。所有账号都可自愿开启双因素验证。丢失验证器时先用备用码。若两者均不可用，部署者核实身份及用户编号后，可在私密终端运行 `docker compose exec app npm run admin -- 用户编号 reset-mfa`，按提示确认。操作会撤销先前会话、Agent 授权和备用码。

## 构建与资源

Compose 根据 `deploy/Dockerfile` 和依赖锁文件从源码构建 Orbit。依赖安装和前端打包共用带锁的 [BuildKit 缓存](https://docs.docker.com/reference/dockerfile/#run---mounttypecache)，避免几个高峰同时出现。`deploy/build.mjs` 会在每次安装依赖和打包前重新检查主机与构建容器的[当前可用内存](https://nodejs.org/docs/latest-v24.x/api/process.html#processavailablememory)，同时限制线程、npm 连接和 Node.js 堆。

| 当次可用内存 | 工作线程上限 | npm 连接上限 |
| --- | ---: | ---: |
| 448 MiB 至不足 1 GiB | 1 | 3 |
| 1 GiB 至不足 2 GiB | 2 | 6 |
| 2 GiB 至不足 4 GiB | 4 | 12 |
| 4 GiB 及以上 | 8 | 12 |

实际并行度还受 CPU 数限制。每一步开始前，主机至少需要 640 MiB 可用内存，构建容器至少需要 448 MiB。若构建时主机可用内存跌到 272 MiB 以下，脚本会停止当前构建，给正在运行的服务留出空间。释放内存后可以重试。升级时若资源紧张，可在备份后暂停旧的应用容器，待构建完成再启动。

如需切换基础镜像源，可配置 `NODE_IMAGE` 和 `POSTGRES_IMAGE`，分别指向可信镜像源中的 `node:24-bookworm-slim` 和 `postgres:18`。初始化和备份脚本依赖 Debian 版 PostgreSQL 18 中的工具。

## 持久化与备份

默认 Compose 项目名为 `orbit-stack`。`data` 保存 PostgreSQL 18 数据，`files` 保存共享文件，`keys` 保存首次启动时由 `init` 生成的数据库密码、Pi 凭据加密密钥和验证器密钥。应用以非 root 用户运行。缺失原有密钥时请从同一份备份恢复。

`docker compose stop` 停止运行。`docker compose down` 删除容器而保留命名卷。**不要执行 `docker compose down -v` 或清理仍要保留的卷。** 记录实际使用的 [Compose 项目名](https://docs.docker.com/compose/how-tos/project-name/)。命令行 `-p` 优先于 `COMPOSE_PROJECT_NAME` 和配置中的 `name`。变更项目名会选择另一组卷，多套安装请使用不同的项目名与端口。

同一台机器上的多套实例建议分别使用不同的主机名。浏览器按主机共享 Cookie，端口不同仍可能互相覆盖登录状态。

### 备份

已签发的项目授权随数据库备份。为避免重复领取授权，备份脚本通过 [pg_dump 的表数据排除选项](https://www.postgresql.org/docs/18/app-pgdump.html)跳过未完成的设备登录，保留表结构。恢复后，如终端仍在等待网页确认，请重新运行 `orbit login`。

先通知成员完成同步。未上传的文件、设备上的离线修改、用户另存的副本不在服务端备份内。确认数据库运行且磁盘有足够空间，再暂停应用。若之前使用 `-p` 指定项目名，备份和升级时都应沿用该参数，例如 `docker compose -p orbit-stack ps`。

```sh
docker compose ps
docker compose stop app && docker compose run --rm backup
```

成功时记下输出的 `.local/backups/orbit-…` 目录名。目录中应有 `orbit.dump`、`files.tar`、`keys.tar` 和 `SHA256SUMS`。备份以数据库引用的文件版本为准，核对实际字节，包含历史版本、文件回收站和项目回收站。遇到写锁、缺失文件或磁盘空间不足时，先排查再重试，不能用未完成的目录恢复。

日常备份完成后，在当前版本目录执行 `docker compose up -d --wait` 恢复服务。准备升级或做最终迁移时，保持旧应用停止，直到新实例通过检查。若取消升级且新版本尚未启动，可在原目录重新启动旧应用。

**备份包含账号、密钥和项目私密数据。** 将完整目录加密后异地保管，另存发行版本与部署配置。不要提交到 Git 或放在公开下载目录。应定期在独立环境演练恢复。

### 跨服务器迁移与恢复

1. 在目标机准备与备份匹配的版本。**首次执行 `up` 前先恢复**，否则 `init` 会生成新密钥。将可信备份的整个目录放进目标部署目录的 `.local/backups/`，保留目录名及内部文件。若备份由 root 创建，请用有权读取的账号安全传输，保持私有权限。
2. 正式迁移时按目标机的[访问方式](#访问方式)配置 `.env`。同机演练应在单独目录用全新的 Compose 项目名和空闲端口，确认终端中没有同名环境变量或 `-p` 覆盖配置。示例只监听本机并暂停模型调用。

```dotenv
COMPOSE_PROJECT_NAME=orbit-rehearsal
ORBIT_HOST=127.0.0.1
ORBIT_PORT=4381
ORBIT_ORIGIN=
PI_FORCE_OFF=1
```

3. 将 `backup` 换成实际的备份目录名，命令只接收名称，省略父路径。校验成功且恢复完成后再启动服务。

```sh
backup=orbit-20261229T120000Z-AbCd1234
docker compose config --quiet &&
  docker compose run --rm restore "$backup" &&
  docker compose up -d --build --wait
```

使用镜像包时，需预先导入镜像，将启动命令换为 `docker compose up -d --no-build --pull never --wait`。升级时也使用这一命令。

任一目标卷非空都会拒绝恢复。恢复过程会校验归档、创建临时离线数据库并核对文件版本。若中断，保留失败现场并选用另一组全新卷。不要把未完成的恢复切入流量。按演练配置可用 `curl -fsS http://127.0.0.1:4381/healthz` 检查服务。

4. 核对用户、好友关系、私信及已读位置、成员角色、两个回收站、实时文档、任务及文件历史版下载。迁移到新地址后重新复制邀请和 Agent 接入提示词，更新 Windows 服务地址。设备授权按服务隔离，用新地址重新运行 `orbit login`。自动化进程需核对 `ORBIT_URL` 和项目授权。保留原路径和 8 位 ID 即可在新站定位同一资源。曾写入正文的绝对外链不会自动改写。
5. 切换期间只允许一套实例接收写入。较早的备份可能恢复后来永久删除的项目或已撤销的授权。对外开放前复核恢复点之后的项目删除、密码、角色、成员、邀请、Agent 授权和模型凭据变动，重新落实相应的权限和数据处理决定。

## 升级

公开版本从 1.0.0 开始编号。升级时以数据库的迁移记录和 SQL 摘要为准，保留原库、原密钥和文件卷。请勿清空迁移表、重放全部 SQL 或修改已执行的脚本。使用 PostgreSQL 18，跨数据库大版本迁移需另行演练。

已有设备授权会保留。更新后验证 `/device` 和 `/download`。首次添加下载目录挂载需执行 `docker compose up -d`，单独重启旧容器不会添加挂载。更新下载包时使用新版本对应的文件名和摘要。

先校验新发行包，另存当前版本和 `.env`（如有）。在旧版本目录按[备份](#备份)步骤暂停应用，确认备份完成，保持数据库运行。切换到新源码或进入新发行包解压目录，沿用原 `.env`、Compose 项目名及三个数据卷。更换目录时保留旧目录里的 `.local/backups/`，新备份将写到新目录下。

在新目录先执行 `docker compose ps -a`。应能看到原有 `db` 和已停止的 `app`。若为空，先核对 Docker 上下文和项目名，避免创建另一套空库。确认后执行以下命令。

```sh
docker compose config --quiet &&
  docker compose up -d --build --wait &&
  docker compose ps -a
```

应用在监听前依次执行缺失的 SQL 迁移并校验已执行文件的摘要。升级前核对磁盘空间，大表回填需要额外时间和空间。升级后核对 `/healthz`、登录、文档协作、任务、文件版本与回收站。请用两个成员分别在个人首页和项目内验证实时提醒、已读同步及历史消息。外层代理需要允许 `/api/messages/events` 和项目事件流持续传输，关闭相应的响应缓冲。若迁移失败，保留现场，使用原版本和升级前的完整备份在[新卷中恢复](#跨服务器迁移与恢复)，不要用旧程序直接写入已迁移的库。

从旧版全站模型管理升级时，历史凭据隔离保留，不会自动分配给项目。管理者需在各自项目重新配置、测试并启用 Pi。旧开发数据库仍使用 `compose.dev.yaml`，不会被默认的完整部署自动接管。

## 可选配置与排查

更多处理步骤见[常见问题](FAQ.md)。

| 配置或现象 | 说明 |
| --- | --- |
| `ORBIT_FILE_MB` | 单文件默认上限为 512 MiB，可设 1–512 MiB。若项目总配额更小，以总配额为限。项目所有者或管理员可[单独调整或恢复默认值](PERMISSIONS.md#单文件上限)。 |
| `ORBIT_PROJECT_MB` | 每项目默认总配额为 5120 MiB，平台管理员可为单个项目扩容。实际配额取两者中的较大值。历史版本和回收站均占用空间，同一存储对象只计一次。 |
| 上传返回 413 | 核对项目单文件上限、剩余空间和各级代理的请求大小限制。每个请求只传一个文件。 |
| 上传成功但没有预览 | 按版本检查扩展名与实际内容。UTF-8 文本和 Markdown 的预览上限为 4 MiB，图片为 32 MiB 且最多 3200 万像素。Office、压缩包和未通过检查的版本仅下载原件。提高上传上限不改变预览、Pi 读取或文字提取的限制。 |
| `PI_MODE` / `PI_FORCE_OFF` | 首次平台策略默认 `live`。项目自行启用。`PI_FORCE_OFF=1` 暂停所有新调用和模型测试，保留原配置。 |
| `PI_TRUSTED_HOSTS` | 默认 `api.deepseek.com`。多个主机用英文逗号分隔，非默认端口需要一并列出。即使通过 HTTP 访问 Orbit，[Pi 模型服务](PI.md)仍须使用 HTTPS。 |
| 端口占用 | 在 `.env` 更改 `ORBIT_PORT`，重新执行启动命令。检查宿主机上实际访问的 `/healthz`。 |
| 请求来源不受信任 | IP 直连时核对浏览器端口和 `ORBIT_PORT`。若设置了 `ORBIT_ORIGIN`，核对协议、主机和端口。使用代理时检查转发头。 |
| 构建或启动未完成 | 检查 `docker compose ps -a`、`docker compose logs --tail 60 init db app` 和磁盘余量。排查前请勿公开密钥、完整环境或含凭据的日志。 |
