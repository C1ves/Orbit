import { createProvider, type Model } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy'
import { deepSeekService } from '@orbit/contracts'
import type { Target } from './config.ts'
import { check } from '../db.ts'
import { baseURL, ModelConnectionError, modelFetch } from './network.ts'
export function official(t: Target) {
  return deepSeekService(t.baseUrl, t.protocol, t.upstream)
}
export function providerOptions(t: Target) {
  if (!official(t)) return {}
  if (t.features?.thinking === false) return { thinking: { type: 'disabled' } }
  return {
    thinking: { type: 'enabled' },
    ...(t.protocol === 'openai-completions'
      ? { reasoning_effort: 'high' }
      : { output_config: { effort: 'high' } }),
  }
}
export function provider(t: Target) {
  const id = 'orbit-' + t.connection + '-' + t.protocol
  const model: Model<typeof t.protocol> = {
    provider: id,
    id: t.upstream,
    name: t.name,
    api: t.protocol,
    baseUrl: t.baseUrl,
    input: t.vision ? ['text', 'image'] : ['text'],
    reasoning: official(t) && t.features?.thinking !== false,
    // Keep the compatible provider's thinking blocks in the protocol. The
    // generic Messages adapter otherwise renders unsigned thinking as text.
    ...(official(t)
      ? {
          compat:
            t.protocol === 'anthropic-messages'
              ? { allowEmptySignature: true }
              : { requiresReasoningContentOnAssistantMessages: false, requiresThinkingAsText: false },
        }
      : {}),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: t.contextWindow,
    maxTokens: t.maxTokens,
  }
  const api = t.protocol === 'openai-completions' ? openAICompletionsApi() : anthropicMessagesApi()
  const config = createProvider({
    id,
    name: id,
    baseUrl: t.baseUrl,
    api,
    models: [model],
    auth: { apiKey: { name: id, resolve: async () => ({ auth: { apiKey: t.apiKey } }) } },
  })
  return { model, config }
}
export function restrictedFetch(t: Target, failed?: (e: ModelConnectionError) => void): typeof fetch {
  const request = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input)
    const path = t.protocol === 'openai-completions' ? '/chat/completions' : '/v1/messages'
    check(
      !url.username && !url.password && url.origin + url.pathname === baseURL(t.baseUrl) + path,
      403,
      '目标地址未经授权',
    )
    return modelFetch(input, init)
      .then(async (res) => {
        const status = res.status
        if (status === 401 || status === 402 || status === 403 || status === 429) {
          await res.body?.cancel().catch(() => {})
          throw new ModelConnectionError(status)
        }
        return res
      })
      .catch((e: unknown) => {
        if (e instanceof ModelConnectionError) failed?.(e)
        throw e
      })
  }
  return request
}
