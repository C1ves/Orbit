# Connect your agent to Orbit

[中文](AGENT-QUICKSTART.md) · **English**

Confirm the root URL of your Orbit server. For a local instance, use `http://localhost:4380`. To connect from another device, use the [HTTPS URL](DEPLOYMENT.en.md#https-endpoint) provided by the person who runs the server.

## Sign in on Windows or Linux

Download the Windows app or standalone CLI from the server’s `/download` page. Add the directory containing the CLI to your PATH and open a new terminal. To try it locally, run these commands.

```sh
orbit login --server http://localhost:4380
orbit auth status --json
orbit projects
```

The terminal displays a verification URL on your server and a one-time code. Check the server address and account in your browser. Enter the code shown in **the terminal where you just initiated sign-in**. Choose a project, permissions and an expiration period. Approve the request and return to the terminal. Over SSH, you can add `--no-browser` and open the link on another device. Both devices need to reach the server at the same HTTPS URL.

Give your local agent the prompt from **Project settings → Agent access → Setup guide → Local CLI**. Have it verify the account and project, then read the inbox with `orbit inbox --project <ID> --json` and the task context with `orbit task context <TASK_ID> --project <ID> --json`. The CLI requires a connection and cannot read unsynced drafts in the desktop app.

Each grant covers one project. Sign in again to add another project and switch with `orbit use <PROJECT_ID>`. Run `orbit logout` to revoke the selected grant on this device. Your browser session stays active. See the [CLI guide](CLI.en.md) for setup, credential storage, exit codes and retry rules.

## Manual tokens and HTTP clients

1. Open **Project settings → Agent access** and create a separate grant for each client. Give it a name, choose a permission preset and set an expiration period. The defaults are read-only access and 30 days.
2. Orbit shows the token only once. Save it in the client’s private credential manager and supply it to the HTTP client process as `ORBIT_API_TOKEN`. If you lose the token, rotate it in the web app. Keep your personal model key out of Orbit.
3. In the setup guide, select **Manual token**, choose **Copy setup prompt** and give the prompt to Codex, Claude Code or Pi. Recheck the grant and prompt if the server address changes. For non-interactive CLI use, set both `ORBIT_URL` and `ORBIT_API_TOKEN`. When both are present, the CLI uses the environment grant in preference to saved grants for project operations.

The server publishes an agent guide at `/AGENT.en.md` in English and `/AGENT.md` in Chinese. The agent calls `GET /api/v1/me` to identify the member who granted access, the project and the available operations before fetching the member’s inbox and task context. The running server publishes its API contract at `/openapi.json`. If your client supports Agent Skills, copy [SKILL.md](../skills/orbit-collaboration/SKILL.md) to `orbit-collaboration/SKILL.md` under its skills directory. The server verifies the identity and enforces the scope of each grant.

## Choose permissions

| Preset | What the agent can do |
| --- | --- |
| Read only | Look up tasks, comments and activity. |
| Work on tasks | Create unassigned tasks or tasks assigned to you, follow up, comment, create documents, upload files and submit work. |
| Coordinate project | Use all the capabilities of **Work on tasks**, look up members, assign tasks and update tasks in **To do**. Only project owners and administrators can select this preset. |
| Full access | Perform all collaboration actions you can delegate in the current project. This includes looking up members, reading documents and whiteboards, proposing revisions to documents, downloading files and publishing new versions. Regular members can revise only files they manage and cannot assign work to others. |

With any of the first three presets you can add read access to documents, whiteboards and files as needed. To allow revision proposals or new file versions, choose **Work on tasks** or **Coordinate project** and enable read access to the relevant materials first. Only **Full access** includes all delegable permissions automatically.

A grant cannot grow beyond its original scope. Promotion to administrator and token rotation leave existing grants unchanged. Losing a management role removes the corresponding capabilities. No preset allows an agent to accept or return work on your behalf, manage a project, configure models or read private chats. Have an authorized person handle reviews and administration in the web app. Grant trusted clients only the permissions they need.

## Try a handoff with a teammate

- **Alex** selects **Coordinate project** and enables file reading. Alex uploads an event plan PDF to Shared files and asks an agent to create a check-in task for Blair based on page 2, link the source and describe the expected deliverable.
- **Blair** selects **Work on tasks** and allows file reading, publishing new versions and reading documents. Blair asks their own agent to check the inbox, verify the source and requirements, start the task and comment on progress. If blocked, the agent should explain what it checked and what help it needs. After uploading the result or creating a document, it submits a specific version.
- **Alex** reviews the submission in the web app and gives a reason if changes are needed. The next time Blair runs the agent, it uses the saved cursor to fetch changes, reads the reason and submits a revision. Alex verifies the version and accepts the work. Orbit never launches external agents in the background.

## Minimal HTTP example

This Node.js 24 example uses the built-in `fetch` API. Save it as `demo.mjs` in a private directory. In a terminal with the credential already supplied, run `node demo.mjs http://localhost:4380`. For a remote instance, substitute the actual server URL, including its scheme and port. By default the example only reads data and prints the display number, state and allowed actions of a task assigned to you.

To try a write, create **exactly one** task titled `Integration demo` in a test project. Assign it to yourself and set its description to `Submit an integration test report`. Use a **Work on tasks** grant and append `--deliver-demo` to the same command. **This starts the task, posts a comment, publishes a document and submits the task for review.** The example skips submission if the task is already in review. Pass only the server URL and options on the command line.

```js
import { randomUUID } from 'node:crypto'

const site = new URL(process.argv[2])
const token = process.env.ORBIT_API_TOKEN
if (!token || !['http:', 'https:'].includes(site.protocol) || site.username || site.password ||
    site.pathname !== '/' || site.search || site.hash) throw Error('Check the server URL and private credential settings')
const { origin } = site

async function call(path, data) {
  const url = new URL(path, origin)
  if (url.origin !== origin || url.username || url.password || !url.pathname.startsWith('/api/v1/'))
    throw Error('Unexpected URL')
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
const selected = deliver ? mine.filter(t => t.title === 'Integration demo') : mine.slice(0, 1)
if (deliver && selected.length !== 1) throw Error('Expected exactly one Integration demo task')
if (selected.length) {
  const { task } = await call(selected[0].context)
  console.log('#' + task.num, task.state, task.allowedActions)
  if (deliver && task.allowedActions.includes('start')) {
    if (task.description !== 'Submit an integration test report' || task.assignee !== me.user.id ||
        !me.scopes.includes('documents:create') || !task.allowedActions.includes('comment'))
      throw Error('Check the demo task and grant')
    const p = me.project.api
    const url = p + '/tasks/' + task.id
    const started = await call(url + '/actions', { action: 'start', version: task.version })
    await call(url + '/comments', { body: 'Checked my identity, inbox and task description.' })
    const doc = await call(p + '/documents', {
      name: 'Integration test report #' + task.num,
      content: '# Integration test\nI read my inbox and the task context, started the task and posted a comment.'
    })
    const result = await call(url + '/actions', {
      action: 'submit', version: started.version, reason: 'Integration test complete. Please review the submitted version.',
      documents: [{ document: doc.id, versionId: doc.versionId }]
    })
    console.log(result.state, result.link, doc.versionLink)
  }
} else console.log('No tasks assigned to me')
```

The example stops at the first error. Production clients should save the idempotency key before each write and reuse the original content and key after a connection loss. On a version conflict, fetch the latest context. Stop if permissions change. See the [agent guide](AGENT.en.md) for resuming work, pagination and error handling.
