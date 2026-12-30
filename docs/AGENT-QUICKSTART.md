# 让自己的 Agent 接入 Orbit

**中文** · [English](AGENT-QUICKSTART.en.md)

先确认服务根地址。本机可用 `http://localhost:4380`。跨设备使用部署者提供的 [HTTPS 地址](DEPLOYMENT.md#https-入口)。

## 在 Windows 和 Linux 上登录

在服务的 `/download` 页面获取 Windows 客户端或独立 CLI。将命令行工具加入 PATH 后打开新终端。下面以本机调试为例。

```sh
orbit login --server http://localhost:4380
orbit auth status --json
orbit projects
```

终端显示本站的验证链接和一次性短码。在浏览器核对服务地址和账号，输入**自己刚发起登录的终端**所显示的短码。选择项目、权限和有效期，确认后回到终端。SSH 下可加 `--no-browser`，在另一台设备打开链接。此时两台设备应能使用同一个 HTTPS 地址。

将「项目设置 → Agent 接入 → 接入指南 → 本地 CLI」中的提示词交给本地 Agent。先核对身份和项目，再用 `orbit inbox --project <ID> --json` 和 `orbit task context <任务ID> --project <ID> --json` 读取待办与上下文。命令行需要联网，不能读取桌面端的未同步草稿。

每个授权限一个项目。再次登录可增加另一项目，用 `orbit use <项目ID>` 切换。`orbit logout` 撤销当前设备的所选授权，网页登录不受影响。参见 [CLI 安装、凭据存储、退出码和重试规则](CLI.md)。

## 手动令牌与 HTTP 客户端

1. 打开「项目设置 → Agent 接入」，为每个客户端单独创建授权。填写名称、选择权限预设和有效期。默认只读，默认有效期 30 天。
2. 创建后将只显示一次的 Token 存入客户端的私有凭据管理器，向 HTTP 客户端进程注入 `ORBIT_API_TOKEN`。丢失时在网页轮换。不向 Orbit 提供个人模型密钥。
3. 在接入指南中选择「手动令牌」，点击「复制接入提示词」，发给 Codex、Claude Code 或 Pi。站点地址更换后，重新核对授权与提示词。使用 CLI 的非交互进程同时设置 `ORBIT_URL` 和 `ORBIT_API_TOKEN`。两者配对时，业务命令优先使用环境授权。

Agent 按服务根目录的 `/AGENT.md` 从 `GET /api/v1/me` 找到委托人、项目及可用操作，再取个人待办和上下文。`/openapi.json` 是在线契约。支持 Agent Skills 的客户端可将 [SKILL.md](../skills/orbit-collaboration/SKILL.md) 放进其技能目录下的 `orbit-collaboration/SKILL.md`。委托范围与身份以后端检查为准。

## 选择权限

| 预设 | 适合的委托 |
| --- | --- |
| 只读 | 查询任务、评论和动态 |
| 处理任务 | 创建未分配或本人任务、跟进、评论、新建文档、上传文件、提交成果 |
| 项目协调 | 在处理任务的基础上查找成员、指派和调整待处理任务。仅项目所有者和管理员可选 |
| 完全权限 | 一次授予本人在当前项目可委托的所有协作操作，包括成员查询、文档与白板读取、文档修订提案、文件下载和发布新版。普通成员只能修订自己有权管理的文件，不能向他人派活 |

前三种预设可按需增加文档、白板和文件读取权限。要提交修订或发布新版，选「处理任务」或「项目协调」，先允许读取对应资料。只有选择「完全权限」才会自动包含全部可授予范围。

每次授权固定在签发时的范围内。升为管理员或轮换令牌不会扩权，失去管理身份会收回管理能力。任何预设都不能代替人在网页验收、退回、管理项目、配置模型或查阅私聊。请仅向可信客户端授予所需范围。

## 两个人试一次

- 甲在「项目协调」中允许文件读取。把活动方案 PDF 放进共享文件，委托 Agent 根据第 2 页给乙建签到任务，附上来源并在描述里写明交付要求。
- 乙使用「处理任务」并允许文件读取、发布新版和文档读取。让自己的 Agent 查待办、核对来源与交付要求、开始任务并评论进展。遇到阻塞说明已查事项和需要的帮助。上传成果或新建文档后提交固定版本。
- 甲在网页核验。需要修改时填写退回原因。乙下次启动用原游标读取 changes，确认退回原因并重新交付。甲核对版本后验收。Orbit 不在后台启动任何外部 Agent。

## 最小 HTTP 示例

下面的 Node.js 24 示例只用内置 fetch。把代码保存至用户私有目录的 `demo.mjs`，在凭据已注入的终端运行 `node demo.mjs http://localhost:4380`。跨设备时换成实际的服务地址，保留协议和端口。默认只读，打印本人任务编号、状态与允许动作。

若要试写，在一个测试项目建一项**唯一的**「接入演示」任务指派给自己，描述填写「提交一份接入检查记录」。用处理任务授权运行同一命令并追加 `--deliver-demo`。它会实际开始该任务、评论、发布文档、提交验收。任务已提交则不会重复提交。命令行只带服务地址和选项。

```js
import { randomUUID } from 'node:crypto'

const site = new URL(process.argv[2])
const token = process.env.ORBIT_API_TOKEN
if (!token || !['http:', 'https:'].includes(site.protocol) || site.username || site.password ||
    site.pathname !== '/' || site.search || site.hash) throw Error('核对服务地址和私有凭据配置')
const { origin } = site

async function call(path, data) {
  const url = new URL(path, origin)
  if (url.origin !== origin || url.username || url.password || !url.pathname.startsWith('/api/v1/'))
    throw Error('地址不符')
  const headers = { Authorization: 'Bearer ' + token }
  if (data) {
    headers['Idempotency-Key'] = randomUUID()
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(url, {
    method: data ? 'POST' : 'GET', redirect: 'error', headers,
    body: data ? JSON.stringify(data) : undefined
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.code + ' ' + result.requestId)
  return result
}

const me = await call('/api/v1/me')
const mine = []
let offset = 0
do {
  const page = await call(me.links.inbox + '?offset=' + offset)
  mine.push(...page.items.filter(t => t.assignee === me.user.id))
  offset = page.next
} while (offset !== null)
const deliver = process.argv[3] === '--deliver-demo'
const selected = deliver ? mine.filter(t => t.title === '接入演示') : mine.slice(0, 1)
if (deliver && selected.length !== 1) throw Error('需要且仅能有一项接入演示任务')
if (selected.length) {
  const { task } = await call(selected[0].context)
  console.log('#' + task.num, task.state, task.allowedActions)
  if (deliver && task.allowedActions.includes('start')) {
    if (task.description !== '提交一份接入检查记录' || task.assignee !== me.user.id ||
        !me.scopes.includes('documents:create') || !task.allowedActions.includes('comment'))
      throw Error('请检查演示任务和授权')
    const p = me.project.api
    const url = p + '/tasks/' + task.id
    const started = await call(url + '/actions', { action: 'start', version: task.version })
    await call(url + '/comments', { body: '已核对身份、待办和任务描述。' })
    const doc = await call(p + '/documents', {
      name: '接入检查记录 #' + task.num,
      content: '# 接入检查\n已读取本人待办和任务上下文，已开始任务并发表评论。'
    })
    const result = await call(url + '/actions', {
      action: 'submit', version: started.version, reason: '接入检查完成，请核对提交版。',
      documents: [{ document: doc.id, versionId: doc.versionId }]
    })
    console.log(result.state, result.link, doc.versionLink)
  }
} else console.log('暂无本人待办')
```

示例遇错即停。正式客户端应在发起写入前保存幂等键，断线时用原内容和原键重试。遇到版本冲突重新读取上下文，遇到权限变化停止操作。续接、分页与错误处理见 [Agent 指南](AGENT.md)。
