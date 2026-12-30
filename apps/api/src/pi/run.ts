import { official, provider, providerOptions, restrictedFetch } from './provider.ts'
import { Agent, type AgentTool, type AgentMessage } from '@earendil-works/pi-agent-core'
import { createModels, type ImageContent, type ThinkingContent } from '@earendil-works/pi-ai'
import { check, Problem, digest } from '../db.ts'
import type { Turn } from './prompt.ts'
import type { Target } from './config.ts'

export type Meter = {
  tokens: number | null
  stream: boolean
  tools: boolean
  basic: boolean
  searches: number
}
export function meter(): Meter {
  return { tokens: null, stream: false, tools: false, basic: false, searches: 0 }
}
export type Run = {
  target: Target
  history?: Turn[]
  replay?: Map<Turn, ThinkingContent[]>
  remember?: (answer: string, blocks: ThinkingContent[]) => void
  system: string
  prompt: string
  image?: ImageContent
  tools: AgentTool[]
  signal: AbortSignal
  usage: Meter
  authorize: () => Promise<void>
  emit?: (event: { text?: string; progress?: string }) => void
}
export function upstream(reason = '') {
  if (/image_url|image input|unsupported image|multimodal/i.test(reason))
    return new Problem(502, '模型未能读取图片，请换用支持识图的模型或缩小选区')
  return new Problem(
    502,
    /fetch failed|timeout|connection error|ETIMEDOUT/i.test(reason)
      ? '上游连接超时或中断，请重试'
      : /429|rate.limit/i.test(reason)
        ? '上游请求过于频繁，请稍后重试'
        : /402|balance|credit|insufficient|billing/i.test(reason)
          ? '上游余额不足或计费受限'
          : /401|403|api.key/i.test(reason)
            ? '上游未接受凭据'
            : /context|length|token.limit/i.test(reason)
              ? '超出模型上下文，已保留生成内容'
              : '上游请求失败，请检查模型与接口配置',
  )
}
export function watchdog(stop: () => void) {
  let timer: NodeJS.Timeout
  const progress = () => {
    clearTimeout(timer)
    timer = setTimeout(stop, 90000)
    timer.unref()
  }
  progress()
  return { progress, close: () => clearTimeout(timer) }
}
function compact(messages: AgentMessage[], capacity: number, objective: AgentMessage | undefined) {
  const cost = (v: AgentMessage) => {
    if ((v.role === 'user' || v.role === 'toolResult') && Array.isArray(v.content))
      return v.content.reduce(
        (n, part) => n + (part.type === 'image' ? 1536 : Buffer.byteLength(part.text) / 2),
        0,
      )
    return Buffer.byteLength(JSON.stringify(v)) / 2
  }
  let used = messages.reduce((n, m) => n + cost(m), 0)
  if (used <= capacity) return messages
  // Keep the system instruction, user objective and intact tool/result pairs.
  const copy = messages.slice()
  const current = objective ? copy.indexOf(objective) : -1
  if (current > 0) {
    copy.splice(0, current)
    used = copy.reduce((n, m) => n + cost(m), 0)
  }
  for (let i = 1; i < copy.length - 2 && used > capacity; i++) {
    const m = copy[i]
    if (m.role !== 'toolResult') continue
    const content = JSON.stringify(m.content.filter((part) => part.type === 'text'))
    const summary = content.slice(0, 320) + ' … 已压缩，按原参数重新读取。' + content.slice(-120)
    if (summary.length >= content.length) continue
    copy[i] = {
      ...m,
      content: [{ type: 'text', text: summary }, ...m.content.filter((part) => part.type === 'image')],
    }
    used -= cost(m) - cost(copy[i])
  }
  if (used > capacity) {
    const start = copy.findIndex((m) => m.role === 'assistant')
    if (start > 0) {
      let cut = start
      while (used > capacity && cut < copy.length - 2) {
        const next = copy.findIndex((m, i) => i > cut && m.role === 'assistant')
        if (next < 0) break
        used -= copy.slice(cut, next).reduce((n, m) => n + cost(m), 0)
        cut = next
      }
      if (cut > start)
        copy.splice(start, cut - start, {
          role: 'user',
          timestamp: Date.now(),
          content: '早期工具记录已压缩，沿用近期结论、页码和原始目标，必要时重新查询。',
        })
    }
  }
  return copy
}
export async function run(input: Run) {
  const { system, signal, usage, target, tools, emit } = input
  signal.throwIfAborted()
  const models = createModels()
  const { config, model } = provider(target)
  models.setProvider(config)
  let reason: Problem | undefined,
    answer = '',
    lastChunk = '',
    stale = 0
  const seen = new Set<string>()
  const messages: AgentMessage[] = (input.history || []).map((turn) => {
    const { role, content } = turn
    if (role === 'user') return { role, content, timestamp: Date.now() }
    const replay = model.reasoning && tools.length ? input.replay?.get(turn) : undefined
    if (model.reasoning && tools.length && !replay)
      return {
        role: 'user',
        content: '获准的历史答复，仅作参考资料\n' + JSON.stringify(content),
        timestamp: Date.now(),
      }
    return {
      role,
      content: [...(replay ?? []), { type: 'text', text: content }],
      api: model.api,
      provider: model.provider,
      model: model.id,
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    }
  })
  let objective: AgentMessage | undefined
  const agent = new Agent({
    initialState: { systemPrompt: system, model, tools, messages },
    toolExecution: 'sequential',
    onPayload(payload) {
      if (official(target)) {
        const body = payload as Record<string, unknown>
        delete body.reasoning_effort
        delete body.output_config
      }
      Object.assign(payload as object, providerOptions(target))
    },
    transformContext: async (transcript) => {
      objective ??= transcript.at(-1)
      return compact(transcript, model.contextWindow - model.maxTokens, objective)
    },
    streamFn: async (m, c, o) => {
      signal.throwIfAborted()
      await input.authorize()
      signal.throwIfAborted()
      return models.streamSimple(m, c, {
        ...o,
        maxTokens: model.maxTokens,
        maxRetries: 0,
        // Preserve the sanitized transport failure even if an SDK wraps it
        // in a generic "Connection error" before returning a message.
        fetch: restrictedFetch(target, (failure) => {
          reason ??= failure
        }),
      })
    },
    async beforeToolCall({ toolCall }) {
      signal.throwIfAborted()
      await input.authorize()
      if (toolCall.name !== 'web_search')
        emit?.({ progress: tools.find((t) => t.name === toolCall.name)?.label || '查阅资料' })
      return undefined
    },
  })
  const stop = (message: string) => {
    reason = new Problem(502, message)
    agent.abort()
  }
  const clock = watchdog(() => stop('上游长时间未响应，可继续生成'))
  agent.subscribe((e) => {
    if (signal.aborted || reason) return
    if (e.type === 'message_update') {
      const d = e.assistantMessageEvent
      clock.progress()
      if (d.type === 'thinking_start') emit?.({ progress: '思考中' })
      if (d.type === 'text_delta' && d.delta) {
        usage.stream = true
        answer += d.delta
        emit?.({ text: d.delta })
      }
    }
    if (e.type === 'message_end') {
      const m = e.message
      if (m.role === 'toolResult') {
        const key = digest(m.toolName + JSON.stringify(m.content))
        if (seen.has(key)) stale++
        else {
          seen.add(key)
          stale = 0
          clock.progress()
        }
        if (!m.isError) usage.tools = true
        if (stale >= 3) stop('重复查询没有新结果，已暂停。可补充条件后继续')
      }
      if (m.role === 'assistant' && target && m.usage.totalTokens > 0)
        usage.tokens = (usage.tokens ?? 0) + m.usage.totalTokens
    }
  })
  const abort = () => agent.abort()
  signal.addEventListener('abort', abort, { once: true })
  try {
    let prompt = input.prompt
    let image = input.image
    for (;;) {
      signal.throwIfAborted()
      await agent.prompt(prompt, image ? [image] : undefined)
      image = undefined
      signal.throwIfAborted()
      if (reason) throw reason
      const last = agent.state.messages.at(-1)
      if (last?.role === 'toolResult' && !last.isError) return answer
      if (last?.role !== 'assistant') throw upstream()
      if (last.stopReason === 'error' || last.stopReason === 'aborted') throw upstream(last.errorMessage)
      const part = last.content.map((c) => (c.type === 'text' ? c.text : '')).join('')
      if (part) usage.basic = true
      if (last.stopReason !== 'length') {
        if (model.reasoning && tools.length && part && !last.content.some((b) => b.type === 'toolCall'))
          input.remember?.(
            part,
            last.content.filter((b) => b.type === 'thinking'),
          )
        return answer || part
      }
      check(part && part !== lastChunk, 502, '模型无法继续，已保留前文')
      lastChunk = part
      prompt = '从上一处中断位置接着写，直接续写，不重复前文。'
    }
  } finally {
    clock.close()
    signal.removeEventListener('abort', abort)
  }
}
// A model that only supports ordinary completions still has a chat path.
export async function plain(
  t: Target,
  system: string,
  prompt: string,
  signal: AbortSignal,
  usage: Meter,
  authorize?: () => Promise<void>,
  history: Turn[] = [],
) {
  const chat = t.protocol === 'openai-completions'
  const messages: { role: Turn['role']; content: string | unknown[]; reasoning_content?: string }[] = [
    ...history,
    { role: 'user', content: prompt },
  ]
  const config = provider(t).model
  let body = ''
  for (;;) {
    signal.throwIfAborted()
    await authorize?.()
    const res = await restrictedFetch(t)(t.baseUrl + (chat ? '/chat/completions' : '/v1/messages'), {
      method: 'POST',
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
      headers: {
        'content-type': 'application/json',
        ...(chat
          ? { authorization: 'Bearer ' + t.apiKey }
          : { 'x-api-key': t.apiKey, 'anthropic-version': '2023-06-01' }),
      },
      body: JSON.stringify({
        model: t.upstream,
        stream: false,
        ...providerOptions(t),
        max_tokens: config.maxTokens,
        ...(chat
          ? { messages: [{ role: 'system', content: system }, ...messages] }
          : { system, messages }),
      }),
    })
    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw upstream(String(res.status))
    }
    const result: any = await res.json()
    const n = result.usage?.total_tokens ?? result.usage?.input_tokens + result.usage?.output_tokens
    if (n > 0) usage.tokens = (usage.tokens || 0) + n
    const part = chat
      ? result.choices?.[0]?.message?.content
      : result.content
          ?.filter((b: any) => b.type === 'text')
          .map((b: any) => b.text)
          .join('')
    check(typeof part === 'string' && part, 502, '未收到模型正文')
    usage.basic = true
    if (body.endsWith(part)) throw new Problem(502, '模型未能继续生成')
    body += part
    if (
      (chat ? result.choices[0].finish_reason : result.stop_reason) !== (chat ? 'length' : 'max_tokens')
    )
      return body
    messages.splice(
      0,
      messages.length,
      { role: 'user', content: prompt },
      {
        role: 'assistant',
        content: !chat && config.reasoning ? result.content : part,
        ...(chat && config.reasoning && typeof result.choices[0].message.reasoning_content === 'string'
          ? { reasoning_content: result.choices[0].message.reasoning_content }
          : {}),
      },
      { role: 'user', content: '继续上文，不要重复' },
    )
  }
}
