import type { AgentScope, LinkKeys, Role } from '@orbit/contracts'
import type { z } from 'zod'
import { Problem, type DB } from '../db.ts'
import type { Incoming } from '../files/index.ts'
import type { LiveDocs } from '../sources.ts'

export type Principal = {
  p: number
  uid: number
  agent: number
  scopes: Set<AgentScope>
  project: {
    id: number
    publicId: string
    name: string
    owner: number
    manage: boolean
    role: Role
    version: number
    archived: string | null
  }
}
export type Operation = Principal & {
  c: DB
  live: LiveDocs
  params: Record<string, number>
  query: any
  body: any
  incoming?: Incoming
  cursor: { encode: (id: string) => string; decode: (encoded: string) => string }
  link: (path: string, keys?: Omit<LinkKeys, 'project'>) => string
}
export type Endpoint = {
  method: 'GET' | 'POST' | 'PATCH'
  path: string
  operationId: string
  summary: string
  scopes: AgentScope[]
  query?: z.ZodType
  body?: z.ZodType
  multipart?: true
  download?: true
  example: unknown
  replay?: (op: Operation, result: any) => Promise<void>
  run: (op: Operation) => Promise<unknown>
}
export class Conflict extends Problem {
  current: number
  refresh: string
  constructor(message: string, current: number, refresh: string) {
    super(409, message)
    this.current = current
    this.refresh = refresh
  }
}
