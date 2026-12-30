<script setup lang="ts">
import { tr } from '../i18n'

import { ref, onMounted, onBeforeUnmount, nextTick, computed, watch } from 'vue'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
const props = defineProps<{ url: string; line?: number; markdown: boolean }>()
const emit = defineEmits<{ failed: [] }>()
const source = ref(''),
  raw = ref(!props.markdown),
  busy = ref(true),
  body = ref<HTMLElement>()
const abort = new AbortController()
const md = new MarkdownIt({ html: false, breaks: true, linkify: false }).disable('image')
const markup = computed(() => {
  if (raw.value) return ''
  const tokens = md.parse(source.value, {})
  for (const token of tokens) {
    if (token.map) token.attrSet('data-start', String(token.map[0] + 1))
    for (const child of token.children || []) {
      if (child.type === 'link_open') {
        const url = String(child.attrGet('href') || '')
        if (!/^(https?:\/\/|#\/\d+\/files\?)/i.test(url)) child.attrSet('href', '')
        else {
          child.attrSet('target', '_blank')
          child.attrSet('rel', 'noopener noreferrer')
        }
      }
    }
  }
  return DOMPurify.sanitize(md.renderer.render(tokens, md.options, {}), { ADD_ATTR: ['target'] })
})
// The source pane has at most three DOM nodes, even for files with thousands of lines.
const parts = computed(() => {
  const line = props.line
  if (!line) return [source.value, '', '']
  const lines = source.value.split('\n')
  return [
    lines.slice(0, line - 1).join('\n') + (line > 1 ? '\n' : ''),
    lines[line - 1] || '',
    lines.slice(line - 1 + 1).join('\n'),
  ]
})
async function reveal() {
  await nextTick()
  if (!body.value || busy.value) return
  const nodes = body.value.querySelectorAll<HTMLElement>('[data-start]')
  let target: HTMLElement | undefined
  for (const item of nodes) {
    item.classList.remove('line-hit')
    if (Number(item.dataset.start) <= Number(props.line)) target = item
  }
  if (target) {
    target.classList.add('line-hit')
    target.scrollIntoView({ block: 'center' })
  } else body.value.scrollTop = 0
}
watch([() => props.line, raw, busy], reveal)
onMounted(async () => {
  try {
    const result = await fetch(props.url, { signal: abort.signal, headers: { Accept: 'text/plain' } })
    if (!result.ok) throw new Error()
    source.value = (await result.text()).replace(/\r\n?/g, '\n')
    busy.value = false
  } catch {
    if (!abort.signal.aborted) emit('failed')
  }
})
onBeforeUnmount(() => abort.abort())
</script>
<template>
  <div v-if="markdown" class="preview-controls">
    <div class="segments">
      <button :aria-pressed="!raw" @click="raw = false">{{ tr('阅读') }}</button>
      <button :aria-pressed="raw" @click="raw = true">{{ tr('源码') }}</button>
    </div>
  </div>
  <div ref="body" class="file-reading" tabindex="0">
    <p class="preview-loader" v-if="busy">{{ tr('正在读取…') }}</p>
    <pre
      v-else-if="
        raw
      ">{{parts[0]}}<mark v-if="line" :data-start="line">{{parts[1]}}</mark>{{line?'\n':''}}{{parts[2]}}</pre>
    <article v-else v-html="markup"></article>
  </div>
</template>
<style scoped>
.file-reading {
  flex: 1;
  min-height: 0;
  overflow: auto;
  width: 100%;
  background: var(--surface);
  padding: clamp(16px, 4vw, 52px);
}
.file-reading > pre,
.file-reading article {
  margin: auto;
  max-width: 780px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: var(--body);
  line-height: 1.8;
}
.file-reading article {
  font-size: 1rem;
  white-space: normal;
  line-height: 1.9;
}
article :deep(h1),
article :deep(h2),
article :deep(h3) {
  margin: 1.4em 0 0.6em;
  font-weight: 650;
  line-height: 1.4;
}
article :deep(:first-child) {
  margin-top: 0;
}
article :deep(h1) {
  font-size: 1.75em;
}
article :deep(h2) {
  font-size: 1.35em;
}
article :deep(pre),
article :deep(blockquote) {
  padding: 12px 16px;
  margin-inline: 0;
  background: var(--board);
  border-radius: var(--r2);
  overflow: auto;
}
article :deep(table) {
  border-collapse: collapse;
  display: block;
  overflow: auto;
}
article :deep(td),
article :deep(th) {
  padding: 8px 12px;
  border: 1px solid var(--control);
}
article :deep(a) {
  color: var(--accent);
}
.file-reading :deep(.line-hit) {
  color: var(--ink);
  background: var(--selected);
  border-radius: var(--r1);
}
</style>
