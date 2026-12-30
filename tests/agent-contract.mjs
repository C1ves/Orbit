import assert from 'node:assert/strict'
import { discovery } from '../apps/api/src/agents/contract.ts'
import { endpoints } from '../apps/api/src/agents/runtime.ts'
import { responses } from '../apps/api/src/agents/responses.ts'

const routes = [...discovery, ...endpoints].map((e) => ({
  ...e,
  pattern: new RegExp(
    '^/api/v1' +
      (discovery.includes(e) ? '' : '/projects/[0-9]+') +
      e.path.replace(/:\w+/g, '[0-9]+') +
      '$',
  ),
}))

export function assertAgentPayload(method, url, data) {
  const path = new URL(url).pathname
  const route = routes.find((e) => e.method === method && e.pattern.test(path))
  assert.ok(route, method + ' ' + path + ' should appear in the published API')
  const match = responses[route.operationId].safeParse(data)
  assert.ok(
    match.success,
    route.operationId + ' ' + match.error?.issues.map((e) => e.path.join('.') + ' ' + e.code).join(', '),
  )
}
