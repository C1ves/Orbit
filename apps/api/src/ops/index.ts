import { type Context, param } from '../context.ts'
import { manageUser } from '../security/management.ts'
import { readOps } from './query.ts'
import { overview } from './overview.ts'
import { agents, agentDetail, revokeAgent } from './agents.ts'
import { users, userDetail, auditList } from './users.ts'
import { projects, projectDetail, expandStorage } from './projects.ts'

export function operations(ctx: Context) {
  readOps(ctx, 'overview', overview)
  readOps(ctx, 'users', users)
  readOps(ctx, 'users/:uid', userDetail)
  readOps(ctx, 'projects', projects)
  readOps(ctx, 'projects/:p', projectDetail)
  ctx.app.post('/api/admin/ops/projects/:p/storage', (req) => expandStorage(ctx, req))
  readOps(ctx, 'agents', agents)
  readOps(ctx, 'agents/:id', agentDetail)
  readOps(ctx, 'audit', auditList)
  ctx.app.post('/api/admin/ops/agents/:id/revoke', (req) => revokeAgent(ctx, req))
  for (const action of ['disable', 'enable', 'invalidate', 'reset', 'grant', 'revoke'] as const) {
    ctx.app.post('/api/admin/ops/users/:uid/' + action, async (req) =>
      manageUser(ctx, req, param(req, 'uid'), action, req.body),
    )
  }
}
