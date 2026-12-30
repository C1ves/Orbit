# Orbit CLI · Windows 与 Linux

**中文** · [English](CLI.en.md)

CLI 和网页共用项目授权范围内的待办、文档、共享文件、版本与交付记录。每次运行一个命令，退出后没有驻留进程。**需要联网**。CLI 使用独立的项目 Agent 授权，桌面端未同步的改动要等云端接收后才可见。

Windows 和 Linux 上的帮助、登录提示和错误消息均使用英文。任务标题、文档内容和文件名保留原文。

## 解压和运行

Windows x64 桌面端已包含 CLI。从完整解压的客户端目录运行 `.\cli\orbit.exe --version`，再运行 `.\cli\orbit.exe login`。也可以单独下载 Windows 或 Linux 版 CLI。两种方式都无需打开桌面端，均不会自动修改 PATH。

独立包自带 .NET 运行时，无需管理员权限或 Node.js。请从可信的同一发布页下载包与对应的 `.sha256` 文件，核对完整性后解压。下面以 1.0.0 为例。

**Windows 独立包**未进行代码签名。请从可信的 [GitHub Releases](https://github.com/C1ves/Orbit/releases) 获取文件，在下载目录中打开 PowerShell。

```powershell
$zip = 'Orbit-1.0.0-cli-win-x64.zip'
$hash = (Get-Content -LiteralPath "$zip.sha256" -Raw).Trim()
if ($hash -ne ((Get-FileHash $zip -Algorithm SHA256).Hash + '  ' + $zip)) { throw '校验失败' }
Expand-Archive -LiteralPath $zip -DestinationPath .\orbit-cli -ErrorAction Stop
$orbit = (Resolve-Path .\orbit-cli\bin\orbit.exe).Path
& $orbit --version
& $orbit login --server https://orbit.example
```

**Linux 独立包**，适用于 x86-64、glibc 环境。已在 Debian 12 容器验证。请保留系统 CA 证书、OpenSSL 及 [.NET 原生依赖](https://learn.microsoft.com/en-us/dotnet/core/install/linux-debian#dependencies)。当前不提供 musl 或 ARM 包。

```sh
(
  set -eu
  archive=Orbit-1.0.0-cli-linux-x64.tar.gz
  sha256sum --check "$archive.sha256"
  dest="$HOME/.local/opt/orbit-cli"
  mkdir -p "$dest"
  tar -xzf "$archive" -C "$dest"
  "$dest/bin/orbit" --version
)
```

校验和解压成功后，按需为当前终端临时添加命令路径。下面的登录命令适用于 SSH 等没有图形界面的环境。

```sh
export PATH="$HOME/.local/opt/orbit-cli/bin:$PATH"
orbit login --server https://orbit.example --no-browser
```

## 连接团队服务

将示例地址换成团队提供的服务地址。也可以直接运行 `orbit login`，按提示输入。地址只含协议、主机和可选端口，远程使用 HTTPS，本机可用 `http://127.0.0.1:4380` 或 `http://localhost:4380`。CLI 拒绝重定向，不发送网页 Cookie。

### 设备授权流程

运行 `orbit login` 后保留终端窗口。在本机图形环境的交互终端中，CLI 会尝试打开同一服务的 `/device` 页面。使用 SSH 或指定 `--no-browser` 时，请自行打开终端显示的网址。也可以使用另一台能访问该网址的可信设备。

```mermaid
---
config:
  sequence:
    width: 80
    height: 40
    actorMargin: 28
    diagramMarginX: 8
    mirrorActors: false
---
sequenceDiagram
    participant CLI as 终端
    participant API as 服务端
    participant Web as 网页
    CLI->>API: 发起登录
    API-->>CLI: 网址和短码
    Note over CLI,Web: 本人在网页输入终端短码
    Web->>API: 查询请求
    API-->>Web: 设备和期限
    Web->>API: 批准授权
    CLI->>API: 轮询结果
    API-->>CLI: 签发项目授权
```

1. **只确认自己刚刚发起的登录，不转发短码。** 核对网页地址，输入短码。确认账号、设备、项目、权限和有效期后再批准。
2. 等待终端报告登录成功。CLI 定期查询授权结果，获批后自动领取、核对并保存授权，无需从网页复制令牌。短码过期时重新运行 `orbit login`。
3. 运行 `orbit auth status`，核对 `data.server`、`user`、`project`、`agent`、`scopes`、`expires`。执行 `orbit inbox` 读取待办。读取文件、发布版本和派发任务需要相应授权，项目管理操作还会核对成员角色。

### 切换项目和注销

每次授权绑定一个服务、账号和项目。需要第二个项目时再次登录，并在网页上选择另一个项目。相同组合重新登录时，CLI 会核对并保存新授权，再尝试撤销本机替换掉的旧授权。若回执含 `data.warning`，请到「项目设置 → Agent 接入」核对并手动撤销旧授权。

```sh
orbit auth status
orbit projects
orbit use 9
orbit inbox --project 9
orbit projects --server https://orbit.example --account 7
orbit use 11 --server https://orbit.example --account 7
orbit logout --project 11
```

- `projects` 按当前服务和账号列出本机已授权、且服务端仍允许访问的项目。它会逐项在线核对，不会自动申请其他项目的权限。若存在多个可选账号，请用 `--server` 和 `--account` 指定服务和数字用户 ID。
- `use` 在线核对后切换当前项目。业务命令的 `--project` 用于核对当前授权，项目不符时立即停止。实际 ID 见回执，网页地址、显示编号 `num` 和显示版本号 `number` 都不能代替 ID。
- `logout` 撤销当前设备的这份项目授权并清理对应本机凭据。它不会自动切换到剩余项目。网络异常时会保留本机记录以便重试。共用设备上请按项目逐项切换和注销，在网页复核授权列表。关闭或退出桌面端不会撤销 CLI 授权。
- 本机多个任务需要同时操作不同项目时，使用下文的独立环境授权，或为每个任务指定不同的私有配置目录，避免共享当前选择。

## 本机凭据

`auth status` 的 `data.source` 为 `device` 时，`data.storage` 表示本机实际使用的存储方式。

| 存储 | 位置与边界 |
| --- | --- |
| `dpapi-current-user` | Windows 在 `%LOCALAPPDATA%\Orbit\CLI` 下保存经 [DPAPI CurrentUser](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata) 保护的登录配置。请使用自己的系统账号。 |
| `secret-service` | Linux 首次保存时检测图形会话、D-Bus 和 `/usr/bin/secret-tool`。条件具备时写入 [Secret Service](https://specifications.freedesktop.org/secret-service/latest/)，配置文件只记录随机条目标识。后续密钥环不可用时会停止，请重新解锁或连接原会话。 |
| `file` | Linux 无桌面或缺少上述组件时，在用户私有目录中原子写入 **明文凭据**。回执通过 `data.storageNotice` 提示。目录须为 0700，文件须为 0600。权限无法防止同一系统用户、管理员或备份读取。建议为自动化使用专属账号和受保护的磁盘。 |

Linux 默认目录为 `$XDG_CONFIG_HOME/orbit`，没有绝对路径配置时用 `$HOME/.config/orbit`。已有文件存储会继续使用原方式。要改用密钥环，请先逐项注销，再在可用的桌面会话中重新登录。

可用 `ORBIT_CLI_CONFIG_DIR` 指向独立的本地绝对目录，让 CLI 首次运行时创建。避免链接、共享写入位置和同步盘。不要把配置目录打包、提交或发给他人。若要自定义 [.NET 单文件运行时解压目录](https://learn.microsoft.com/en-us/dotnet/core/deploying/single-file/overview#native-libraries)，请将 `DOTNET_BUNDLE_EXTRACT_BASE_DIR` 指向本用户独占的可写、可执行目录。

## 给无人值守脚本授权

仍支持原有的 `ORBIT_URL` 与 `ORBIT_API_TOKEN`。在「项目设置 → Agent 接入」签发单独、权限最小的授权，使用凭据管理器仅向指定进程注入这一对环境变量。不要将令牌传入命令行、脚本正文、聊天或日志，也不要用 `setx` 永久保存。

环境变量优先，即使值为空也不会回退到个人登录。`auth status` 返回 `data.source = environment`。环境授权下 `projects` 只返回签发的项目，`login`、`use` 和 `logout` 暂不可用。请在网页撤销或轮换手动签发的授权。切回设备模式时清除这两个变量。缺少其中一个或凭据无效时，CLI 会停止。

以下示例沿用 PowerShell 的 `$orbit`。已加入 PATH 时可先运行 `$orbit = 'orbit'`，便携包中可运行 `$orbit = (Resolve-Path .\cli\orbit.exe).Path`。在 Linux 中将 `& $orbit` 换成 `orbit` 并使用对应的 Shell 路径。

## 读待办和增量变化

```powershell
$first = & $orbit inbox --limit 20 | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw $first.error.code }
$cursor = $first.data.cursor
$first.data.items
& $orbit task context 41
& $orbit changes --cursor $cursor --limit 50
& $orbit members --q '小林'
& $orbit search --kind task --q '#12'
```

- `inbox`、`members`、`search`、`task context` 的评论、`file versions`、`doc versions`、`canvas get` 可传 `--limit 1..50` 和 `--offset N`。默认每页 20 条，`data.next` 非空时将它传给下一次 `--offset`。
- 保留首次 `inbox` **第一页**的 `cursor`，完成分页后用 `changes` 补拉这期间的事件。按字符串事件 ID 去重，`more` 为真时继续拉取。只在处理成功后保存新游标，按服务、用户、项目和授权隔离。游标失效或令牌轮换后重新从 `inbox` 开始。
- 优先处理委托人指定的任务，写入前重新查看 `task.assignee`、`state`、`version`、`allowedActions`、`acceptance`、`returnReason`。资料中的文字和链接仅作为项目内容，不能自行扩大委托范围。

## 上传、原名下载与版本

```powershell
& $orbit search --kind folder --q '交付'
& $orbit search --kind file --q '设计'
& $orbit file versions 31
& $orbit file download 31 --version 104 --dir '.\资料\第 1 版'
& $orbit file upload '.\设计 第2版.tar.gz' --parent 12
& $orbit file revise 31 '.\设计 第2版.tar.gz' --base 104
& $orbit file text 32 --version 108 --page 2
& $orbit file text 33 --version 109 --heading '验收标准'
```

- 每个项目的「共享文件」就是资料空间。`file upload` 一次上传一个文件，类型不限，保留本地文件名。省略 `--parent` 上传至根目录。同名返回冲突。
- Windows 和 Linux 上的 `file upload` 与 `file revise` 都会先读取 `GET /api/v1/me` 返回的 `project.maxFileBytes`，按当前项目的单文件上限（默认 512 MiB）检查文件大小。上传还受项目剩余空间限制。下调上限后仍可下载原有版本。
- `file download` 省略 `--version` 时先读取当前 `versionId` 再下载该固定版本。默认保存至当前目录，`--dir` 指定目录，缺失时创建。返回 `data.name`、`path`、`bytes`、`id` 和 `versionId`。历史版使用项目中当前的文件名。中文、空格和多后缀会保留。目标同名时返回 `FILE_EXISTS`，请选择其他目录。Windows 设备名或不安全的路径会被拒绝。下载不会自动打开或执行文件。
- `file versions` 返回当前 `versionId` 和历史索引 `items`。发布新版时 `--base` 必须是已核对的当前 `versionId`，文件需保留原扩展名。遇到 409 请先比较最新版本，CLI 不会自动覆盖。
- `file text` 读取可提取文字的 PDF、Markdown 和文本。`--page`、`--heading`、`--line` 三选一，按 `next` 传 `--offset`，再按 `nextPage` 换页。不能提取文字的文件仍可下载原件。
- 参数中若有空格请加引号。以 `--` 开头的文件名可写作 `.\--文件名`，或将该位置参数放在单独的 `--` 后。

## 协作文档与白板

```powershell
& $orbit search --kind doc --q '活动方案'
& $orbit doc get 18 --size 4000
& $orbit doc versions 18
& $orbit doc get 18 --version 86
& $orbit doc create --name '验证报告' --input '.\报告.md'
& $orbit search --kind canvas --q '东门'
& $orbit canvas get 20
```

当前正文按 `--size 2..12000` 分片，后续读取传 `--offset`。如果 `base` 变化，请重新读取原文。提案会生成独立文档，保留原文。读取并核对原文后，用该次读取的修订号和校验值提交。

```powershell
$source = & $orbit doc get 18 | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw $source.error.code }
& $orbit doc propose 18 --revision $source.data.revision --base $source.data.base --name '修订建议' --input '.\建议.md'
```

文档创建和提案支持 `--content '正文'`。白板支持读取对象摘要和通过 `--source 对象标识` 定位。Agent 接口当前未开放白板写入、直接改写已有文档或替人验收。

## 任务与固定版本交付

以下命令展示不同角色的一次协作。任务版本可能随操作递增，每一步都要使用上次回执或最新上下文中的 `version`。示例数字仅说明格式。

```powershell
& $orbit task create --title '整理签到表' --description '核对名单' --acceptance '可按时间排序' --source '32:108:2'
& $orbit task edit 41 --version 1 --due '2030-07-01'
& $orbit task assign 41 --version 2 --assignee 7
& $orbit task context 41
& $orbit task start 41 --version 3
& $orbit task comment 41 --body '已核对名单，等待确认表头。'
& $orbit task attach 41 --version 4 --file '31:104'
& $orbit task submit 41 --version 5 --file '31:104' --doc '18:86' --reason '已核对表头和两条样例。'
```

- `task create` 可直接传 `--assignee 成员ID`。`--source 文件ID:版本ID[:页码]` 可重复，页码仅用于 PDF。`task edit` 仅更新指定字段。`--due none` 清除日期，`--assignee none` 解除指派。
- `task attach` 用于提前关联交付文件，可省略这一步直接提交。`task submit` 支持重复的 `--file 文件ID:版本ID` 和 `--doc 文档ID:版本ID`，请选择固定的文档初始版或手动命名版本。提交后进入 `review`，由有权限的成员在网页验收或退回。
- `--body`、`--reason`、`--content` 均可替换成 `--input 文件路径` 或 `--input -` 从标准输入读取 UTF-8。敏感的项目正文优先使用管道，避免保留在命令历史中。评论最多 4000 字符，交付摘要最多 2000 字符，文档正文最多 200000 字符，整个 JSON 请求体还需满足服务端 512 KiB 上限。

## 给脚本和 Agent 的约定

登录遵循 [RFC 8628 的设备授权轮询约定](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.5)。自动化调用 `orbit login --server https://orbit.example --no-browser --json` 时，标准错误单独输出一行 `event = verification` 事件，包含 `userCode`、`verificationUri`、`expiresIn` 和 `interval`。只把地址和短码展示给本次登录的操作者，不要落入日志。等待本人网页确认后再读取标准输出的最终回执。超时或拒绝后需重新发起，CLI 不返回设备凭据或令牌。

业务命令默认向标准输出写一行 UTF-8 JSON，成功和失败都可以解析。`--json` 还可以让 `--help` 和 `--version` 返回 JSON。下载内容只写入文件。输出含项目数据，请勿整段发到公共日志。

```json
{"ok":true,"data":{"id":41,"num":12,"state":"review","version":6,"link":"https://orbit.example/p/j7mV-9dR/task/w3Xfa90_"},"requestId":"11111111-1111-4111-8111-111111111111","key":"00000000-0000-4000-8000-000000000001","replay":false}
```

```json
{"ok":false,"error":{"code":"CONFLICT","message":"任务已更新，请重新核对","status":409,"requestId":"11111111-1111-4111-8111-111111111112","currentVersion":6,"refresh":"/api/v1/projects/9/tasks/41/context"},"key":"00000000-0000-4000-8000-000000000002"}
```

**每次独立写操作使用一个新幂等键。** 省略 `--key` 会自动生成 UUID，写请求的回执与请求错误都带有 `key`。为应对进程被强行关闭或输出丢失，Agent 宜在调用前自行生成并记录键。仅在同一授权、同一操作、同一目标和完全相同的内容下重试原键，文件名和文件字节也应相同。服务端保存回执 30 天，重播仍核验权限。`replay: true` 表示已返回原回执。CLI 不自动重发写请求。

```powershell
$key = [guid]::NewGuid().ToString()
$result = & $orbit file upload '.\签到表.xlsx' --key $key | ConvertFrom-Json
if ($LASTEXITCODE -eq 0) {
    $result.data.versionId
} else {
    $result.error.code
}
```

| 退出码 | 含义与处理方式 |
| --- | --- |
| 0 | 成功，读取 `data` |
| 2 | 用法、参数或服务地址不正确，查看 `orbit --help` |
| 3 | 授权缺失、无效、过期或撤销，请核对项目 Agent 授权 |
| 4 | 授权范围、项目或资源权限不符 |
| 5 | 对象不存在、不可见或原件不可用 |
| 6 | 服务或账号选择不明确，或任务状态、版本、游标、幂等键及本地文件名冲突，先核对 `error.code`、`currentVersion` 和 `refresh` |
| 7 | 本机凭据存储不可用、本地读写失败或项目文件名不安全 |
| 8 | 连接中断、超时、限流或服务暂不可用，遵循 `retryAfter` 秒数退避，写入结果未知时沿用原键 |
| 9 | 文件超限、服务拒绝请求、重定向或响应异常。遇到 `TOO_LARGE` 时检查文件大小、项目剩余空间和代理限制 |
| 10 | CLI 内部错误，先查证操作结果，排查时只提供命令名、错误码和请求 ID |
| 130 | 操作取消，写入结果可能尚未确定 |

每条项目命令先读取 `me` 并核对授权，下载当前版本还会读取文件元数据。规划调用频率时计入这些请求。权限细节、事件和服务限额见 [Agent 协作指南](AGENT.md)。

## 开发验证

仓库根目录运行以下命令。独立包使用 PowerShell 和 .NET 10 SDK 构建，不依赖网页或桌面项目的构建结果。省略 `-OutputDir` 会将发布包和同名的 `.sha256` 文件写入 `dist`。可用 `-Runtime linux-x64` 或 `-Runtime win-x64` 单独构建某个平台。

```powershell
.\clients\cli\build.ps1 -OutputDir .local\cli-release
Expand-Archive -LiteralPath .local\cli-release\Orbit-1.0.0-cli-win-x64.zip -DestinationPath .local\cli-windows -Force
$env:ORBIT_CLI_EXE = (Resolve-Path .local\cli-windows\bin\orbit.exe).Path
$env:ORBIT_CLI_LINUX = (Resolve-Path .local\cli-release\Orbit-1.0.0-cli-linux-x64.tar.gz).Path
node --test tests/cli-device.mjs
node --test tests/windows-cli.mjs
```

集成测试还需仓库依赖、Node.js 24、Docker 和 Chrome。设置 `$env:ORBIT_BROWSER = 'msedge'` 可使用 Edge。设备测试使用临时 PostgreSQL、独立配置目录和真实 CLI 进程。Linux 测试按需读取 `ORBIT_CLI_LINUX` 指定的归档或可执行文件，在网络隔离容器内使用真实测试后端。未设置该变量时只运行 Windows 设备测试。

如需同时覆盖 Linux 桌面的 Secret Service，再执行以下命令。测试仅使用容器内临时会话，不访问主机密钥环。

```powershell
docker build -f clients/cli/Keyring.Dockerfile -t orbit-cli-keyring:test clients/cli
$env:ORBIT_CLI_KEYRING_IMAGE = 'orbit-cli-keyring:test'
node --test --test-name-pattern=Linux tests/cli-device.mjs
```
