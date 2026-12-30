import assert from 'node:assert/strict'
import { internalPath, publicPath } from '@orbit/contracts'

// Playwright passes URL objects to waitForURL and returns strings from page.url().
export function routePath(value, lookup) {
  const { pathname, search, hash } = new URL(value, 'https://orbit.test')
  return internalPath(pathname + search + hash, lookup)
}

function projectId(path) {
  assert.match(path, /^\/[1-9]\d*\//)
  return Number(path.split('/')[1])
}

export function threadId(value) {
  const url = new URL(routePath(value), 'https://orbit.test')
  const ids = url.searchParams.getAll('thread')
  assert.equal(ids.length, 1)
  assert.match(ids[0], /^[1-9]\d*$/)
  return Number(ids[0])
}

// Keep the expected IDs independent of what the application resolves. A snapshot
// makes Playwright's waitForURL predicates synchronous even during redirects.
export async function linkMap(f) {
  const ids = new Map()
  const keys = new Map()
  async function refresh() {
    const { rows } = await f.db.query(
      "SELECT 'project' AS kind, id, public_id FROM projects " +
        "UNION ALL SELECT 'resource', id, public_id FROM resources " +
        "UNION ALL SELECT 'task', id, public_id FROM tasks " +
        "UNION ALL SELECT 'file', id, public_id FROM project_files",
    )
    ids.clear()
    keys.clear()
    for (const { kind, id, public_id } of rows) {
      assert.match(public_id, /^[A-Za-z0-9_-]{8}$/)
      assert.ok(!ids.has(kind + ':' + public_id), 'duplicate public ID for ' + kind)
      ids.set(kind + ':' + public_id, Number(id))
      keys.set(kind + ':' + id, public_id)
    }
  }
  await refresh()
  const lookup = (kind, key) => ids.get((kind === 'folder' ? 'file' : kind) + ':' + key)
  const path = (value) => routePath(value, lookup)
  const key = (kind, id) => {
    if (!/^[1-9]\d*$/.test(id)) return
    const token = keys.get(kind + ':' + id)
    assert.ok(token, 'refresh linkMap after creating ' + kind + ' ' + id)
    return token
  }
  function href(internal) {
    const { pathname, searchParams } = new URL(internal, f.address)
    const [, project, view, item] = pathname.split('/')
    return (
      f.address +
      publicPath(internal, {
        project: key('project', project),
        resource: view === 'doc' || view === 'canvas' ? key('resource', item) : undefined,
        folder: view === 'files' ? key('file', item) : undefined,
        task: view === 'board' ? key('task', searchParams.get('task')) : undefined,
        file: view === 'files' ? key('file', searchParams.get('file')) : undefined,
      })
    )
  }
  const wait = (page, internal) => {
    const expected = href(internal)
    return page.waitForURL((url) => url.href === expected)
  }
  return { path, href, wait, projectId: (value) => projectId(path(value)), refresh }
}
