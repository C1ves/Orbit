import { z } from 'zod'
import { agentPresetIds, agentScopes, states } from '@orbit/contracts'

// Public response fields. Readers should ignore future additions and check
// allowedActions for each task instead of inferring access from the preset.
const id = z.number().int().positive(),
  text = z.string(),
  count = z.number().int().nonnegative()
const next = count.nullable().describe('非空时作为下一次请求的 offset')
const person = z.object({ id, name: text })
const project = person.extend({
  maxFileBytes: count,
  role: z.enum(['owner', 'admin', 'member']),
  archived: z.boolean(),
  link: text,
  api: text,
})
const links = z.object({ inbox: text, changes: text, search: text, openapi: text, guide: text })
const receipt = z.object({ id, num: id, state: z.enum(Object.keys(states)), version: id, link: text })
const task = receipt.extend({
  title: text,
  assignee: id.nullable(),
  assigneeName: text.nullable(),
  archived: z.boolean(),
  due: text.nullable(),
  returnReason: text.nullable(),
  context: text,
  allowedActions: z.array(z.enum(['comment', 'start', 'submit', 'edit', 'assign', 'attach'])),
})
const resource = person.extend({ revision: count, link: text })
const edition = z.object({ id, versionId: id, number: id, link: text })
const file = edition.extend({ name: text, kind: text, bytes: count, mime: text })
const attribution = { name: text, agent: id.nullable(), agentName: text.nullable(), created: text }
const page = (item: z.ZodType) => z.object({ items: z.array(item), total: count, next })
const artifact = z.object({
  file: id.optional(),
  document: id.optional(),
  versionId: id,
  number: id.optional(),
  page: id.optional(),
})

export const responses: Record<string, z.ZodType> = {
  identifyAgent: z.object({
    user: person,
    agent: person.extend({ preset: z.enum(agentPresetIds) }),
    project,
    scopes: z.array(z.enum(Object.keys(agentScopes))),
    expires: text,
    links,
  }),
  listProjects: z.object({ items: z.array(project), links }),
  getInbox: z.object({
    items: z.array(
      task.extend({
        category: z.enum(['assigned', 'returned', 'handedOver', 'submitted', 'humanReview']),
      }),
    ),
    next,
    cursor: text,
  }),
  getChanges: z.object({
    items: z.array(
      z.object({
        id: text,
        source: text,
        action: text,
        created: text.optional(),
        actor: id.optional(),
        agent: id.optional(),
        agentName: text.optional(),
        task: id.optional(),
        version: count.optional(),
        recipient: id.optional(),
        resource: id.optional(),
        file: id.optional(),
        versionId: id.optional(),
        comment: id.optional(),
        reason: text.optional(),
        body: text.optional(),
      }),
    ),
    cursor: text,
    more: z.boolean(),
  }),
  getTaskContext: z.object({
    task: task.extend({ description: text, acceptance: text }),
    next,
    comments: z.array(z.object({ ...attribution, id, author: id, body: text, edited: text.nullable() })),
    events: z.array(
      z.object({
        ...attribution,
        actor: id,
        version: id,
        action: text,
        current: text,
        reason: text,
        fromAssignee: id.nullable(),
        toAssignee: id.nullable(),
        artifacts: z.array(artifact),
      }),
    ),
    files: z.array(
      person.extend({
        kind: text,
        versionId: id,
        currentVersion: id,
        sourceVersion: id.nullable(),
        submittedVersion: id.nullable(),
        acceptedVersion: id.nullable(),
        page: id.nullable(),
        link: text,
      }),
    ),
    resources: z.array(resource.extend({ kind: text, source: text.nullable() })),
  }),
  findMembers: z.object({ items: z.array(person.extend({ nickname: text })), next }),
  createTask: receipt,
  updateTask: receipt,
  advanceTask: receipt,
  addComment: z.object({ id, task: id, link: text }),
  attachDelivery: z.object({ task: id, version: id, file: id, versionId: id }),
  searchResources: page(
    person.extend({
      kind: z.enum(['task', 'doc', 'canvas', 'file', 'folder']),
      link: text,
      num: id.optional(),
      revision: count.optional(),
      snippet: text.optional(),
      source: text.optional(),
      versionId: id.optional(),
      number: id.optional(),
    }),
  ),
  getDocument: z.union([
    resource.extend({
      content: text,
      versionId: id.nullable(),
      versionLink: text.optional(),
      base: text.optional(),
      captured: text.optional(),
      offset: count,
      total: count,
      next,
    }),
    resource.extend(
      page(
        z.object({
          versionId: id,
          stable: z.boolean(),
          captured: text,
          kind: text,
          title: text.nullable(),
          authors: z.array(id),
          agent: id.nullable(),
        }),
      ).shape,
    ),
  ]),
  createDocument: resource.extend({
    versionId: id,
    versionLink: text.optional(),
    source: z.object({ resource: id, revision: count }).optional(),
  }),
  getCanvas: resource.extend(
    page(
      z.object({
        source: text,
        kind: text,
        x: z.number(),
        y: z.number(),
        link: text,
        text: text.optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        image: z.object({ file: id, versionId: id, link: text }).optional(),
      }),
    ).shape,
  ),
  getFile: file.extend(
    page(
      z.object({
        versionId: id,
        number: id,
        bytes: count,
        created: text.optional(),
        current: z.boolean(),
        conflict: z.boolean(),
        link: text,
      }),
    ).shape,
  ),
  getFileText: file.extend({
    text,
    next,
    page: id.optional(),
    pages: id.optional(),
    line: id.optional(),
    throughLine: id.optional(),
    nextPage: id.nullish(),
    limits: text.optional(),
  }),
  uploadFile: edition,
  publishFileVersion: edition,
}
