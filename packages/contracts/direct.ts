import type { Person } from './profile.ts'

export type FriendRequest = { id: number; peer: Person; created: string }
export type FriendBook = {
  friends: Person[]
  incoming: FriendRequest[]
  outgoing: FriendRequest[]
  blocked: Person[]
}

export type DirectMessage = {
  id: number
  sender: number
  body: string
  created: string
  edited: string | null
  version: number
  withdrawn: boolean
}

export type DirectSummary = {
  peer: Person
  last: DirectMessage | null
  unread: number
  readThrough: number
  latestUnread: number
  revision: string
  // Only edits and withdrawals invalidate already loaded history.
  historyRevision: string
}

export type DirectInbox = { items: DirectSummary[] }
export type DirectPage = {
  items: DirectMessage[]
  hasOlder: boolean
  hasNewer: boolean
  readThrough: number
  revision: string
  historyRevision: string
}
