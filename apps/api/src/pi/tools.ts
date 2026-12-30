import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AgentTool } from '@earendil-works/pi-agent-core'
import { type ChatData, type Skill, type Hit, type Attachment, type InkRef } from '@orbit/contracts'
import { type DB, one, many, check, Problem } from '../db.ts'
import { id } from '../context.ts'
import { page, search } from '../search.ts'
import { checkSource, type LiveDocs } from '../sources.ts'
import { authorLabel, period, summary, taskAssignee } from './weekly.ts'
import { instructions } from './skills.ts'
import { TurnSources } from './taskFacts.ts'
import type { ReadHistory } from './history.ts'
import { canvasQuery, visualCanvasQuery, readCanvas } from './canvas.ts'
import type { ImageContent } from '@earendil-works/pi-ai'
import type { FileContext } from './fileAccess.ts'
import { fileSearchQuery, fileReadQuery, readFileTool, searchFiles } from './fileTools.ts'

// Keep image bytes out of both tool JSON and stored message metadata.
class Illustrated {
  value: unknown
  image: ImageContent
  constructor(value: unknown, image: ImageContent) {
    this.value = value
    this.image = image
  }
}

const cursor = { offset: z.number().int().nonnegative().default(0) }
const taskPage = z.object({ task: id, ...cursor })
type Options = {
  db: DB
  p: number
  live: LiveDocs
  zone: string
  data: ChatData
  enabled: Skill[]
  attachments: Attachment[]
  prior: Hit[]
  authorize: () => Promise<void>
  recordInk: (ref: InkRef) => void
  signal: AbortSignal
  history?: ReadHistory
  currentCanvas?: number
  vision?: boolean
  files?: FileContext
  webSearch?: (query: string) => Promise<unknown>
}
export async function toolbox(o: Options) {
  const { db, p, live, zone, data, attachments, enabled, prior } = o
  const guide = await instructions(enabled)
  const week = period(zone)
  const tools: AgentTool[] = []
  const facts = new TurnSources()
  data.sources = facts.hits
  const gaps = new Set<string>()
  let transcript: string | undefined
  function register<T>(
    name: string,
    label: string,
    description: string,
    schema: z.ZodType<T>,
    read: (b: T) => Promise<unknown>,
  ) {
    const { $schema, ...parameters } = z.toJSONSchema(schema, { io: 'input' })
    tools.push({
      name,
      label,
      description,
      parameters: parameters as AgentTool['parameters'],
      execute: async (_id, raw) => {
        await o.authorize()
        o.signal.throwIfAborted()
        try {
          const params = schema.parse(raw)
          const result = await read(params)
          const terminate =
            name === 'prepare_canvas_text' ||
            ((name === 'draft_document' || name === 'propose_tasks') &&
              (params as { finish?: boolean }).finish === true)
          o.signal.throwIfAborted()
          gaps.delete(label)
          const illustrated = result instanceof Illustrated
          return {
            content: [
              { type: 'text', text: JSON.stringify(illustrated ? result.value : result) },
              ...(illustrated ? [result.image] : []),
            ],
            details: null,
            terminate,
          }
        } catch (e) {
          gaps.add(label)
          throw Error(e instanceof Problem ? e.message : label + '未完成，请核对参数或注明资料缺口')
        }
      },
    })
  }
  if (enabled.length)
    register(
      'load_skill',
      '加载技能',
      '按目录中的名称加载技能指引，仅返回步骤，不读取项目',
      z.object({ name: z.enum(enabled as [Skill, ...Skill[]]) }),
      async (b) => guide.load(b.name),
    )
  const history = o.history
  const web = o.webSearch
  if (web)
    register(
      'web_search',
      '搜索网页',
      '搜索公开网页。query 只用当前提问内的公开主题和必要的通用关键词，不附原问题、项目名或任何项目资料。',
      z.strictObject({ query: z.string().trim().min(1).max(144) }),
      (b) => web(b.query),
    )
  if (history)
    register(
      'read_history',
      '查阅对话',
      '从最早的获准消息开始查阅。首次 offset 为 0，之后将上一页 next 传给 offset，直到 next 为空。',
      z.object(cursor),
      (b) => history(b.offset),
    )
  if (data.scope !== 'discussion')
    register(
      'request_access',
      '请求补充资料',
      '请求读取范围外的其他资料。已附任务的内容和验收标准无需额外授权。用户同意前不会获得访问权。',
      z.object({ scope: z.enum(['project', 'discussion']) }),
      async (b) => {
        if (data.scope === 'message' || b.scope === 'discussion') data.requestScope = b.scope
        return '等待用户授权。先交付已核实的部分，说明缺口并停止。'
      },
    )
  const project = data.scope !== 'message'
  const files = o.files
  if (files?.enabled) {
    register(
      'search_files',
      '查找共享文件',
      '按文件名搜索本轮授权的共享文件。省略 query 列出授权范围。返回文件 ID、版本 ID 和 vN，next 传入 offset 继续。',
      fileSearchQuery,
      async (query) => searchFiles(files, query),
    )
    register(
      'read_file',
      '阅读共享文件',
      '默认读当前版或唯一授权版。history=true 列出获准版本。指定 version 用版本 ID。PDF 逐页用 page，Markdown 可指定 heading 或 line，页码和行号从 1 开始。next 传 offset 续读同页，nextPage 读下一页时重置 offset。' +
        (files.vision
          ? '图片或无文字 PDF 页自动附图，含图表的文字页可用 visual=true。'
          : '仅可读文字，本模型不能识图。'),
      fileReadQuery,
      async (query) => {
        const result = await readFileTool(db, p, files, facts, query, o.signal)
        return result.image ? new Illustrated(result.value, result.image) : result.value
      },
    )
  }
  if (data.ink || (project && o.vision))
    register(
      'prepare_canvas_text',
      '准备转录文字',
      '将本轮附图中的手写内容交给用户校对。用户要求转录笔迹或放回白板时调用。只生成预览，无写入权限，调用后即结束。',
      z.object({
        text: z
          .string()
          .trim()
          .min(1)
          .max(12000)
          .describe('只填识别原文，保留换行，难辨处用 [?]。不加说明。'),
      }),
      async ({ text }) => {
        check(data.ink, 400, '转录预览只支持一块白板。请读取目标白板，跨白板对比直接回复即可。')
        transcript = text
        return '已生成待校对的文字'
      },
    )
  if (project) {
    register(
      'read_canvas',
      '阅读白板',
      '读取白板上写的内容。默认打开当前白板，也可按 resource 或 name 选择，all=true 列出全部。items 包含便签和图形中的文字，source 可定位原文。用 next 作为 offset 翻页。' +
        (o.vision ? '手写内容见单块白板第一页的附图。读完图片和便签再回答。' : ''),
      o.vision ? visualCanvasQuery : canvasQuery,
      async (query) => {
        const { value, image, ref } = await readCanvas(
          db,
          live,
          p,
          facts,
          o.currentCanvas,
          query,
          o.vision,
        )
        if (!image || !ref) return value
        o.recordInk(ref)
        return new Illustrated(value, image)
      },
    )
    register(
      'search_project',
      '查找项目资料',
      '按标题和内容定位任务、文档段落和白板文字。空 query 列举项目资源。任务命中只含摘要，核实现状请把 id 传给 read_task。',
      z.object({ query: z.string().default(''), ...cursor }),
      async (b) => {
        const result = page(await search(db, live, p, b.query), b.offset)
        result.items.forEach(facts.add)
        return result
      },
    )
    register(
      'read_resource',
      '阅读文档与白板',
      '按资源 ID 分页阅读段落或便签，可用 source 指定位置。',
      z.object({ resource: id, source: z.string().optional(), ...cursor }),
      async (b) => {
        await one(db, 'SELECT id FROM resources WHERE id=$1 AND project=$2', [b.resource, p])
        const hits = await search(db, live, p, '', b.resource)
        const result = page(
          hits.filter((h) => !b.source || h.source === b.source),
          b.offset,
          6,
        )
        result.items.forEach(facts.add)
        return result
      },
    )
    register(
      'project_stats',
      '统计交付与退回',
      '项目时区统计。默认最近七日。汇总 completed 和 returned 按期间涉及任务去重，returns 为退回次数。approvedAfterReturn 是期间既退回又通过的任务数，completedLate 是期间逾期交付数。unfinished、review 和 overdue 为当前未完成、待验收、逾期未完成的任务数。明细含负责人 assigneeName。approved 为实际验收日期，lateDelivery 为是否晚于截止日，null 表示无法判断。各页重复同一组汇总，明细按 next 翻页。',
      z.object({ from: z.iso.date().optional(), to: z.iso.date().optional(), ...cursor }),
      async (b) => {
        const result = await summary(db, p, zone, b.from || week.from, b.to || week.to, b.offset)
        for (const t of result.items) Object.assign(t, facts.record(t, 'project_stats'))
        return result
      },
    )
  }
  async function task(t: number) {
    check(project || attachments.some((a) => 'task' in a && a.task === t), 403, '需要授权项目检索')
    return one(
      db,
      `SELECT id,num,title,description,acceptance,due::text,state,version,${taskAssignee}
       FROM tasks t WHERE project=$1 AND id=$2 AND deleted IS NULL`,
      [p, t],
    )
  }
  if (project || attachments.some((a) => 'task' in a)) {
    register(
      'read_task',
      '核对任务',
      '按内部 id 读取任务。num 为展示编号，status 为当前状态，assigneeRef 为负责人引用。acceptance 是完整验收标准。可选的 createdFrom 仅指创建任务时引用的文档段落或便签，按 next 翻页。',
      taskPage,
      async (b) => {
        const row = await task(b.task)
        const links = await many(
          db,
          'SELECT resource,source FROM task_links WHERE project=$1 AND task=$2',
          p,
          b.task,
        )
        return {
          ...facts.record(row, 'read_task'),
          title: row.title,
          acceptance: row.acceptance,
          description: row.description || undefined,
          due: row.due,
          createdFrom: links.length ? page(links, b.offset) : undefined,
        }
      },
    )
    register(
      'task_activity',
      '核实验收记录',
      '按内部任务 id 查询活动与退回原因，最新在前。local_time 是项目当地时间。return 是退回，submit 是提交，approve 是验收通过。',
      taskPage,
      async (b) => {
        const row = await task(b.task)
        const events = page(
          await many(
            db,
            'SELECT action,(created AT TIME ZONE $2)::text AS local_time,reason,version,previous,current FROM task_events WHERE task=$1 ORDER BY version DESC',
            b.task,
            zone,
          ),
          b.offset,
          8,
        )
        return { current: facts.record(row, 'task_activity'), ...events }
      },
    )
  }
  if (data.scope === 'discussion')
    register('read_comments', '查阅讨论', '按任务 id 查询评论', taskPage, async (b) => {
      const row = await task(b.task)
      const comments = page(
        await many(
          db,
          `SELECT c.body,c.created,c.edited,${authorLabel} AS "authorName" FROM comments c
           LEFT JOIN project_members pm ON pm.uid=c.author AND pm.project=$2
           LEFT JOIN users u ON u.id=pm.uid WHERE c.task=$1 ORDER BY c.id DESC`,
          b.task,
          p,
        ),
        b.offset,
        4,
      )
      return { current: facts.record(row, 'read_comments'), ...comments }
    })
  if (project && prior.length)
    register(
      'compare_versions',
      '核对最新版本',
      '与上次对话涉及的任务及资源版本对照，变更内容另行读取',
      z.object(cursor),
      async (b) => {
        const list = page(prior, b.offset)
        const items = []
        for (const source of list.items) {
          const [row] = await many(
            db,
            source.kind === 'task'
              ? 'SELECT version AS revision,state FROM tasks WHERE project=$1 AND id=$2 AND deleted IS NULL'
              : 'SELECT revision FROM resources WHERE project=$1 AND id=$2',
            p,
            source.id,
          )
          if (row) facts.add({ ...source, revision: row.revision, taskRead: undefined })
          items.push({
            kind: source.kind,
            id: source.id,
            before: source.revision,
            after: row?.revision,
            state: row?.state,
          })
        }
        return { ...list, items }
      },
    )
  register(
    'draft_document',
    '整理文档草稿',
    '准备可编辑的完整 Markdown 草稿，append 续写同一草稿。只预览，不写共享文档。若本次请求的所有成果均已交付，设 finish=true 结束本轮。',
    z.object({
      finish: z.boolean().optional(),
      title: z.string().trim().min(1).max(100),
      content: z.string().min(1),
      append: z.boolean().optional(),
    }),
    async (b) => {
      const content = (b.append ? data.document?.content || '' : '') + facts.render(b.content)
      const title = facts.render(b.title)
      check(title.length <= 100, 400, '文档标题过长')
      data.document = { title, content, key: data.document?.key || randomUUID() }
      return {
        status: '完整文档已展示给用户。无需重复输出。',
        characters: content.length,
        proposals: data.items?.length || 0,
      }
    },
  )
  register(
    'propose_tasks',
    '准备任务建议',
    '预览待创建任务，index 是来源附件的零起始索引。按用户指定数量和顺序提交完整列表更新预览，勿额外拆分或扩写。可用 append 追加。未写入项目。若本次请求的所有成果均已交付，设 finish=true 结束本轮。',
    z.object({
      finish: z.boolean().optional(),
      append: z.boolean().optional(),
      items: z
        .array(
          z.object({
            title: z.string().trim().min(1).max(180),
            acceptance: z.string().max(4000),
            index: z.number().int().nonnegative().optional(),
          }),
        )
        .min(1),
    }),
    async (b) => {
      const items = []
      for (const item of b.items) {
        const source = item.index == null ? undefined : attachments[item.index]
        if (item.index != null) check(source, 409, '来源已失效')
        const selection = source && 'resource' in source ? source : undefined
        if (selection) await checkSource(db, live, p, selection)
        const title = facts.render(item.title)
        const acceptance = facts.render(item.acceptance)
        check(title.length <= 180 && acceptance.length <= 4000, 400, '任务标题或验收标准过长')
        items.push({ ...item, title, acceptance, selection, key: randomUUID() })
      }
      const all = b.append ? [...(data.items || []), ...items] : items
      data.items = [...new Map(all.map((i) => [JSON.stringify([i.title, i.index]), i])).values()]
      return {
        status: '任务建议已展示给用户。无需重复输出。',
        count: data.items.length,
        document: data.document?.title,
      }
    },
  )
  return {
    tools,
    catalog: guide.catalog,
    gaps,
    facts,
    get transcript() {
      return transcript
    },
  }
}
