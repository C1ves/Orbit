import type { Person } from './profile.ts'

export const messageLength = 4000
export const messageReferenceLimit = 8
export type SpaceRefKey = { kind: 'task' | 'doc' | 'file'; id: number }
// A disappeared object keeps its position, never a stale or unverified title.
export type SpaceRef = SpaceRefKey & { name: string | null; num?: number }
export type SpaceQuote = { id: number; author: Person; body: string; withdrawn: boolean }
export type SpaceMessage = {
  id: number
  project: number
  author: Person
  body: string
  created: string
  edited: string | null
  withdrawn: boolean
  version: number
  refs: SpaceRef[]
  mentions: number[]
  reply: SpaceQuote | null
  task: { id: number; num: number; title: string } | null
}
export type MessageInput = { body: string; refs: SpaceRefKey[] }
export type MessageSend = MessageInput & { key: string; reply?: number }
export type RoomState = {
  revision: string
  readThrough: number
  firstUnread: number
  unread: number
  mentions: number
  latest: number
}
export type MessagePage = RoomState & {
  items: SpaceMessage[]
  hasOlder: boolean
  hasNewer: boolean
  reset?: boolean
}
export type SpacePreview = {
  id: number
  author: string
  body: string
  created: string
  withdrawn: boolean
}
export type SpaceSummary = RoomState & {
  project: number
  publicId: string
  access_epoch: number
  epoch: number
  name: string
  archived: boolean
  last: SpacePreview | null
  latestUnread: number
  latestMention: number
}
export type SpaceNotice = SpacePreview & { project: number; read: boolean }
export type SpaceInbox = { items: SpaceSummary[] }
export type SpaceMentions = { items: SpaceNotice[]; more: boolean }

// Match entire handles, including handles next to Chinese punctuation. Do
// not ping part of a longer handle or the domain of an email address.
export function mentionNames(body: string) {
  const names = new Set<string>()
  for (const match of body.matchAll(/(?:^|[^A-Za-z0-9_@])@([a-z][a-z0-9_]{2,23})(?![A-Za-z0-9_])/gi))
    names.add(match[1].toLowerCase())
  return [...names]
}
