import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Ticket } from './authorization.ts'
import { check } from '../db.ts'

// Large event IDs stay lossless all the way to the JSON client. A rotated
// credential gets a fresh cursor boundary from inbox before resuming.
export function cursorCodec(ticket: Ticket) {
  const signature = (id: string) =>
    createHmac('sha256', ticket.hash)
      .update(['changes', 1, ticket.agent, ticket.p, id].join(':'))
      .digest('base64url')
  return {
    encode: (id: string) => Buffer.from(id + '.' + signature(id)).toString('base64url'),
    decode(encoded: string) {
      const value = Buffer.from(encoded, 'base64url').toString()
      const pair = /^([0-9]{1,19})\.([a-zA-Z0-9_-]{43})$/.exec(value)
      check(
        pair &&
          Buffer.from(value).toString('base64url') === encoded &&
          timingSafeEqual(Buffer.from(signature(pair[1])), Buffer.from(pair[2])),
        409,
        '游标已失效，请从 inbox 重新同步',
      )
      return pair[1]
    },
  }
}
