import { z } from 'zod'
import { fileLink, internalPath, linkKeys, publicPath, type FilePlace } from '@orbit/contracts'
import type { Operation } from './endpoint.ts'

export const pagination = {
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}

// Remove the whole Markdown label (including an image caption) as well as
// the address. Both can carry a private name. Also cover pasted bare URLs.
const address =
  /(?:https?:\/\/[^\s/?#<>"'()]+)?(?:\/?#\/\d+|\/p\/[^/?#\s<>"'()[\]]+)\/(?:doc|canvas|files?|board|task|members|settings|pi)\b(?:[/?#][^\s<>"'()[\],，。；！？、（）]*)?/giu
const markdown = new RegExp(
  String.raw`!?\[(?:\\.|[^\]\\\r\n[]|\[(?:\\.|[^\]\\\r\n[])*\])*\]\(\s*<?(${address.source})>?(?:\s+["'][^"'\r\n]*["'])?\s*\)`,
  'giu',
)

type Audience = Pick<Operation, 'p' | 'scopes' | 'project'>

// Only inspect the project and resource class; never dereference an embedded
// address or use a pasted key to grant access to the linked object.
function section(ctx: Audience, path: string) {
  if (path.indexOf('#/') > 1) return
  const keys = linkKeys(path)
  if (keys.project && keys.project !== ctx.project?.publicId) return
  // The resource ID is discarded. Let the shared router validate the path
  // without issuing database queries for URLs found in untrusted text.
  const route = internalPath(path, (kind) => (kind === 'project' ? ctx.p : 1))
  const match = /^\/(\d+)\/(doc|canvas|files|board|members)(?:[/?#]|$)/.exec(route)
  if (match && Number(match[1]) === ctx.p) return match[2]
}

export function visibleText(ctx: Audience, text: string) {
  if (!text.includes('#/') && !/\/p\//i.test(text)) return text
  const { scopes } = ctx
  const filter = (full: string, href: string) => {
    const kind = section(ctx, href.replace(/^https?:\/\/[^/?#]+/i, ''))
    if (kind === 'doc' && scopes.has('documents:read')) return full
    if (kind === 'canvas' && scopes.has('canvases:read')) return full
    if (kind === 'files' && scopes.has('files:read')) return full
    if (kind === 'board' && scopes.has('tasks:read')) return full
    if (kind === 'members' && scopes.has('members:read')) return full
    return '[受限引用]'
  }
  return text.replace(markdown, filter).replace(address, (href) => filter(href, href))
}

export function exampleLink(path: string) {
  return (
    'https://orbit.example' +
    publicPath('/9/' + path, {
      project: 'j7mV-9dR',
      resource: 'pL9DZyK_',
      task: 'w3Xfa90_',
      file: 'B7V-2pQy',
    })
  )
}

export const placeLink = ({ link, p }: Operation, place: FilePlace, file: string) =>
  link(fileLink(p, place).slice(('#/' + p + '/').length), { file })

export const objectLink = (
  { link }: Operation,
  kind: string,
  id: number,
  resource: string,
  source?: string,
) => link(kind + '/' + id + (source ? '?source=' + encodeURIComponent(source) : ''), { resource })
