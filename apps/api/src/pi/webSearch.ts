import { z } from 'zod'
import type { ChatData, WebSource, WebStatus } from '@orbit/contracts'
import type { Target } from './config.ts'
import { official } from './provider.ts'
import { baseURL, externalHost, modelFetch } from './network.ts'
import type { Meter } from './run.ts'

const privateText =
  /(?:[\p{Cc}\p{Bidi_Control}]|(?:api[\s_-]*key|password|bearer|secret|token|sk[-_]|密钥|密码|口令|验证码|身份证|手机号|住址|学号)|(?:localhost|\.local\b|\.internal\b|\.lan\b)|@|(?:\d{1,3}\.){3}\d{1,3}|\d{7,}|[a-z0-9_-]{26,}|:\/\/|\\)/iu
const internal =
  /(?:我的项目|本项目|这个项目|项目内|团队|内部|私聊|成员|负责人|草稿|私有|白板|共享文件|附件|会议|周报|未完成任务|待办|评论|内网|公司|我们的|客户)/i
const explicit =
  /(?:联网|上网|搜索网页|网页搜索|网搜|查(?:一下|询|看|找)?[^。？！\n]{0,28}(?:版本|新闻|天气|汇率|价格)|(?:最新|今天|今日|实时|现在的)[^。？！\n]{0,20}(?:版本|发布|新闻|天气|价格|汇率)|核实来源|公开关键词|web search|search the web|latest|current version)/i
const decline =
  /(?:禁止|不要|不必|不允许|不需要|不想|无需|不用|别|勿|关闭|暂停|不)\s*(?:再|进行|使用)?\s*(?:联网|上网|网页检索|网络搜索|搜索网页)|(?:do not|don't|never)\s+(?:browse|search the web)/i
const filler =
  /^(?:最新|版本|最新版本|官网|官方|发布|日期|时间|稳定版|文档|价格|天气|新闻|官方文档|latest|new|stable|current|version|release|notes|official|docs|documentation|date|news|weather|price|v?\d{4})$/iu
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().trim()

// Only terms independently present in the user's current public question can
// leave the project. A tool cannot add identifiers from documents, websites,
// an earlier message or another tool. Reject mixed/internal requests unless
// the author supplied a dedicated, separately checked public phrase.
export function publicQuery(question: string, project: string, proposed: string) {
  if (decline.test(question)) return
  const marked = question.match(/公开关键词\s*[:：]\s*([^\n。；;！？!?]{1,144})/u)?.[1]
  const original = normalize(marked ?? question)
  const query = normalize(proposed).replace(/\s+/g, ' ')
  if (
    !query ||
    query.length > 144 ||
    (!marked && question.length > 320) ||
    internal.test(original) ||
    privateText.test(original) ||
    privateText.test(query) ||
    internal.test(query) ||
    !/^[\p{L}\p{N} .+#-]+$/u.test(query)
  )
    return
  const name = normalize(project)
  if (name && (query.includes(name) || (!marked && original.includes(name)))) return
  if (query === original && !marked) return
  const topics = query.split(' ').filter((w) => w && !filler.test(w))
  if (!topics.length || topics.length > 12) return
  let start = 0
  for (const topic of topics) {
    const index = original.indexOf(topic, start)
    if (index < 0 || topic.length < 2) return
    start = index + topic.length
  }
  return query
}

const row = z.object({
  title: z.string(),
  url: z.string(),
  snippet: z.string().optional(),
  summary: z.string().optional(),
  date: z.string().nullish(),
})
const result = z.object({ type: z.literal('text').optional(), results: z.array(z.unknown()).max(50) })
const clean = (text: string, limit: number) =>
  text
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, ' ')
    .trim()
    .slice(0, limit)
function source(value: unknown) {
  const parsed = row.safeParse(value)
  if (!parsed.success) return
  const item = parsed.data,
    url = URL.parse(item.url)
  const title = clean(item.title, 220)
  if (
    !title ||
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    !externalHost(url.hostname) ||
    url.username ||
    url.password ||
    url.href.length > 2048 ||
    /[?&](?:token|api_?key|password|secret)=/i.test(url.search)
  )
    return
  const link: WebSource = {
    title,
    url: url.href,
    site: url.hostname,
    date:
      item.date && Number.isFinite(Date.parse(item.date))
        ? new Date(item.date).toISOString()
        : undefined,
  }
  return { link, excerpt: clean(item.summary || item.snippet || '', 1000) }
}

async function responseData(response: Response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('搜索失败')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > 1024 * 1024) throw new Error('搜索内容过长')
      chunks.push(value)
    }
    return result.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))).results
  } finally {
    await reader.cancel().catch(() => {})
  }
}

type Options = {
  target: Target
  question: string
  project: string
  data: ChatData
  signal: AbortSignal
  usage: Meter
  authorize: () => Promise<void>
  progress: () => void
}
const errors: Partial<Record<WebStatus, string>> = {
  disabled: '联网搜索已关闭，本次未联网核实。',
  unavailable: '当前模型不支持联网搜索，未联网核实。',
  blocked: '请单独提供可公开搜索的关键词。请勿包含项目资料或个人信息。',
  failed: '网页搜索失败，暂时无法核实。',
  empty: '没有找到可引用的网页，请调整关键词。',
  timeout: '网页搜索超时，请重试。',
  unused: '本次未联网核实。',
}

export function webSearch({
  target: t,
  question,
  project,
  data,
  signal,
  usage,
  authorize,
  progress,
}: Options) {
  const supported = official(t) && !!t.features
  const disabled = decline.test(question) || (supported && !t.features!.webSearch)
  const enabled = supported && !disabled && t.stream && t.tools
  const requested =
    !decline.test(question) &&
    explicit.test(question) &&
    (!internal.test(question) || /联网|上网|公开关键词/.test(question))
  const web: NonNullable<ChatData['web']> = {
    status: enabled ? 'unused' : disabled ? 'disabled' : 'unavailable',
    sources: [],
  }
  if (supported || requested) data.web = web
  const unavailable = (status: WebStatus) => {
    if (!web.sources.length) web.status = status
    return { status, message: errors[status], results: [] }
  }
  const completed = new Map<string, unknown>()
  async function search(proposed: string) {
    signal.throwIfAborted()
    const query = publicQuery(question, project, proposed)
    if (!query) return unavailable('blocked')
    await authorize()
    signal.throwIfAborted()
    if (completed.has(query)) return completed.get(query)
    const timeout = AbortSignal.timeout(12000)
    let rows: unknown[]
    try {
      const endpoint = baseURL('https://api.deepseek.com') + '/v1/tools/search'
      progress()
      usage.searches++
      const request = {
        method: 'POST',
        headers: { authorization: 'Bearer ' + t.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ query, count: 5 }),
        signal: AbortSignal.any([signal, timeout]),
      }
      rows = await responseData(await modelFetch(endpoint, request))
    } catch (e) {
      signal.throwIfAborted()
      return unavailable(
        timeout.aborted || (e instanceof Error && e.name === 'TimeoutError') ? 'timeout' : 'failed',
      )
    }
    await authorize()
    signal.throwIfAborted()
    const hits = []
    for (const entry of rows) {
      const item = source(entry)
      if (!item) continue
      let index = web.sources.findIndex((s) => s.url === item.link.url)
      if (index < 0) index = web.sources.push(item.link) - 1
      hits.push({ index: index + 1, ...web.sources[index], excerpt: item.excerpt })
      if (hits.length === 5) break
    }
    if (!hits.length) return unavailable('empty')
    web.status = 'success'
    const result = { status: 'success', results: hits }
    completed.set(query, result)
    return result
  }
  function finalize(text: string) {
    if (!data.web) return text
    if (
      web.status !== 'success' &&
      !requested &&
      ['disabled', 'unavailable', 'unused'].includes(web.status)
    ) {
      if (!/(已联网|已上网|经网络核实|查到的网页|搜索结果显示)/u.test(text)) return text
    }
    if (web.status !== 'success') {
      const note = errors[web.status] ?? errors.unused!
      return requested || /(已联网|已上网|经网络核实|查到的网页|搜索结果显示)/u.test(text) ? note : text
    }
    // Only URLs actually observed in this turn may be cited as web evidence.
    const links = new Set(web.sources.map((s) => s.url))
    return text
      .replace(/\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)/gi, (_, title, url) =>
        links.has(URL.parse(url)?.href ?? '') ? '[' + title + '](' + url + ')' : title,
      )
      .replace(/\[(\d+)\](?!\()/g, (match, n) =>
        Number(n) > 0 && Number(n) <= web.sources.length ? match : '',
      )
      .replace(/https?:\/\/[^\s<>\[\](){}"'，。！？；、]+/gi, (url) =>
        links.has(URL.parse(url)?.href ?? '') ? url : '',
      )
  }
  return {
    search: enabled ? search : undefined,
    finalize,
    waitingForEvidence: () => requested && web.status !== 'success',
  }
}
