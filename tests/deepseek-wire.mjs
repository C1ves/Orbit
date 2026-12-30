import { randomUUID } from 'node:crypto'

// Synthetic payloads stay at the provider boundary. No live account is used.
export const host = 'https://api.deepseek.com'
export const privateMarker = randomUUID()
export const resultURL = 'https://nodejs.org/en/blog/release/'
export const sample = {
  type: 'text',
  results: [
    { title: 'Node 发布记录', url: resultURL, snippet: '示例页面', date: '2025-05-20T12:00:00+08:00' },
    { title: '错误链接', url: 'javascript:invalid' },
    { title: '本机地址', url: 'http://localhost/private' },
  ],
}
const eventStream = (body) => new Response(body, { headers: { 'content-type': 'text/event-stream' } })
export function completions(model, step) {
  const tool = step.name
  const blocks = [{ role: 'assistant' }]
  if (step.thinking) blocks.push({ reasoning_content: privateMarker })
  blocks.push(
    tool
      ? {
          tool_calls: [
            {
              index: 0,
              id: step.id,
              type: 'function',
              function: { name: tool, arguments: JSON.stringify(step.args) },
            },
          ],
        }
      : { content: step.text },
    {},
  )
  return eventStream(
    blocks
      .map(
        (delta, i) =>
          'data: ' +
          JSON.stringify({
            id: 'synthetic',
            model,
            object: 'chat.completion.chunk',
            created: 1,
            choices: [
              {
                index: 0,
                delta,
                finish_reason:
                  i === blocks.length - 1
                    ? tool
                      ? 'tool_calls'
                      : step.length
                        ? 'length'
                        : 'stop'
                    : null,
              },
            ],
          }) +
          '\n\n',
      )
      .join('') + 'data: [DONE]\n\n',
  )
}
export function messages(model, step) {
  const tool = step.name
  const lines = [
    {
      type: 'message_start',
      message: {
        id: 'synthetic',
        model,
        role: 'assistant',
        type: 'message',
        content: [],
        usage: { input_tokens: 3, output_tokens: 0 },
      },
    },
  ]
  let index = 0
  function add(block, delta) {
    lines.push(
      { type: 'content_block_start', index, content_block: block },
      { type: 'content_block_delta', index, delta },
      { type: 'content_block_stop', index },
    )
    index++
  }
  if (step.thinking)
    add(
      { type: 'thinking', thinking: '', signature: '' },
      { type: 'thinking_delta', thinking: privateMarker },
    )
  if (tool)
    add(
      { type: 'tool_use', id: step.id, name: tool, input: {} },
      { type: 'input_json_delta', partial_json: JSON.stringify(step.args) },
    )
  else add({ type: 'text', text: '' }, { type: 'text_delta', text: step.text })
  lines.push(
    {
      type: 'message_delta',
      delta: { stop_reason: tool ? 'tool_use' : step.length ? 'max_tokens' : 'end_turn' },
      usage: { output_tokens: 2 },
    },
    { type: 'message_stop' },
  )
  return eventStream(
    lines.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
  )
}
