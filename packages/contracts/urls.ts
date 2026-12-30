export function supportsDeviceLogin(site: Pick<URL, 'protocol' | 'hostname'>) {
  return (
    site.protocol === 'https:' ||
    (site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname))
  )
}

// Public routes carry stable random keys. Internal numeric routes remain
// compatible with previously saved views, Yjs rooms and hash bookmarks.
export type LinkKeys = {
  project?: string
  resource?: string
  task?: string
  file?: string
  folder?: string
}

const positive = (value: number) => Number.isInteger(value) && value > 0 && value <= 2147483647

export type LinkKind = keyof LinkKeys
export type LinkLookup = (kind: LinkKind, key: string) => number | undefined
export type LinkIds = Partial<Record<LinkKind, number>>
const isPublic = (value: string) => /^[\w-]{8}$/.test(value)
const segment = (id: string, key?: string) => (key && isPublic(key) ? key : Number(id).toString(36))
const pattern = /^\/p\/([^/?#]+)(?:\/([^/?#]+)(?:\/([^/?#]+))?)?\/?(\?[^#]*)?$/

function targetKind(view: string): Exclude<LinkKind, 'project'> | undefined {
  if (view === 'task' || view === 'file') return view
  if (view === 'files') return 'folder'
  if (view === 'doc' || view === 'canvas') return 'resource'
}

export function linkKeys(path: string): LinkKeys {
  const match = path.split('#', 1)[0].match(pattern)
  const keys: LinkKeys = {}
  if (!match) return keys
  const [, project, view, target] = match
  if (isPublic(project)) keys.project = project
  const kind = targetKind(view)
  if (kind && isPublic(target)) keys[kind] = target
  return keys
}

function unpack(value: string, kind: LinkKind, lookup?: LinkLookup) {
  if (isPublic(value)) {
    const id = lookup?.(kind, value)
    return id && positive(id) ? id : undefined
  }
  const token = value.slice(value.lastIndexOf('-') + 1)
  if (!/^[1-9a-z][0-9a-z]{0,5}$/i.test(token)) return
  const id = Number.parseInt(token, 36)
  if (positive(id)) return id
}

// Move the selected task or file into the path on its own screen. A panel
// opened over another screen stays a query, keeping the original view intact.
function primary(query: string, field: 'task' | 'file') {
  const parts = query.slice(1).split('&')
  const hits = parts.filter((part) => part.startsWith(field + '='))
  if (hits.length !== 1) return
  const id = hits[0].slice(field.length + 1)
  if (!/^[1-9]\d*$/.test(id) || !positive(Number(id))) return
  const other = parts.filter((part) => part !== hits[0]).join('&')
  return { id, rest: other ? '?' + other : '' }
}

export function publicPath(internal: string, keys: LinkKeys = {}): string {
  const anchor = internal.indexOf('#')
  if (anchor >= 0) return publicPath(internal.slice(0, anchor), keys) + internal.slice(anchor)
  const match = internal.match(/^\/([1-9]\d*)(?:\/([^?#]*))?(\?[^#]*)?$/)
  if (!match || !positive(Number(match[1]))) return internal
  const [, project, view, query = ''] = match
  const base = '/p/' + segment(project, keys.project) + '/'
  const resource = view?.match(/^(doc|canvas|files)\/([1-9]\d*)$/)
  if (resource && positive(Number(resource[2]))) {
    const publicId = resource[1] === 'files' ? keys.folder : keys.resource
    const key = segment(resource[2], publicId)
    const reserved = resource[1] === 'files' && (key === 'recent' || key === 'trash')
    return base + resource[1] + '/' + (reserved ? 'folder-' : '') + key + query
  }
  if (view === 'board' || view === 'files') {
    const field = view === 'board' ? 'task' : 'file'
    const target = primary(query, field)
    if (target) return base + field + '/' + segment(target.id, keys[field]) + target.rest
  }
  return base + (view || 'board') + query
}

// Accept bookmarks and in-document #/ links from hash-router releases.
// Return other paths untouched, including /api and administrator routes.
export function internalPath(path: string, lookup?: LinkLookup): string {
  const legacy = path.indexOf('#/')
  if (legacy >= 0) return path.slice(legacy + 1)
  const anchor = path.indexOf('#')
  if (anchor >= 0) return internalPath(path.slice(0, anchor), lookup) + path.slice(anchor)
  const match = path.match(pattern)
  if (!match) return path
  const [, project, view = 'board', target, query = ''] = match
  const id = unpack(project, 'project', lookup)
  if (!id) return path
  const base = '/' + id + '/'
  if (!target) {
    return /^(board|doc|canvas|files|members|settings|pi|discussion)$/.test(view)
      ? base + view + query
      : path
  }
  if (view === 'settings' && /^[a-z-]+$/.test(target)) return base + view + '/' + target + query
  if (view === 'files' && (target === 'recent' || target === 'trash'))
    return base + view + '/' + target + query
  const kind = targetKind(view)
  if (!kind) return path
  const entity = unpack(target, kind, lookup)
  if (!entity) return path
  if (view === 'task' || view === 'file') {
    // The path is authoritative even if a pasted URL repeats its ID in a query.
    const rest = query
      .slice(1)
      .split('&')
      .filter((part) => {
        if (!part) return false
        const key = part.split('=', 1)[0]
        try {
          return decodeURIComponent(key) !== view
        } catch {
          return true
        }
      })
      .join('&')
    return (
      base + (view === 'task' ? 'board' : 'files') + '?' + view + '=' + entity + (rest ? '&' + rest : '')
    )
  }
  if (/^(doc|canvas|files)$/.test(view)) return base + view + '/' + entity + query
  return path
}
