<script setup lang="ts">
import { computed } from 'vue'
import { render } from '../documents/preview'
import { task } from '../projects/data'
import { openTask } from '../projects/panels'
import type { WebSource } from '@orbit/contracts'
const { source, pending, sources } = defineProps<{
  source: string
  pending?: boolean
  sources?: WebSource[]
}>()
// Scope rendering to a single answer. Vue releases the computed result with its page.
const body = computed(() => {
  const safe = render(source, new Map())
  if (!/<a\s/i.test(safe)) return safe
  const template = document.createElement('template')
  template.innerHTML = safe
  const verified = sources?.length ? new Set(sources.map((s) => s.url)) : undefined
  for (const a of template.content.querySelectorAll('a')) {
    if (pending || (verified && !verified.has(a.href))) a.replaceWith(...a.childNodes)
    else {
      a.target = '_blank'
      a.rel = 'noopener noreferrer nofollow'
    }
  }
  return template.innerHTML
})
function reference(event: MouseEvent) {
  const id = (event.target as HTMLElement).closest<HTMLElement>('[data-task]')?.dataset.task
  if (id && task(Number(id))) openTask(Number(id))
}
</script>
<template>
  <div class="markdown" @click="reference" v-html="body"></div>
</template>
<style scoped>
.markdown {
  line-height: 1.8;
  user-select: text;
}
.markdown :deep(:is(h1, h2, h3)) {
  font-size: 1.08em;
  margin: 16px 0 6px;
}
.markdown :deep(:is(h1, h2, h3, ul, ol, p):first-child) {
  margin-top: 0;
}
.markdown :deep(h1) {
  font-size: 1.25em;
}
.markdown :deep(:is(p, ul, ol)) {
  margin: 0 0 8px;
}
.markdown :deep(li) {
  margin: 8px 0;
}
.markdown :deep(li::marker) {
  color: var(--sub);
}
.markdown :deep(:is(ol, ul)) {
  padding-left: 1.25em;
}
.markdown :deep(:is(pre, table)) {
  display: block;
  overflow: auto;
  background: var(--canvas);
  border-radius: 8px;
  padding: 12px;
}
.markdown :deep(a) {
  color: var(--accent);
}

.markdown :deep(th),
.markdown :deep(td) {
  padding: 6px 10px;
  vertical-align: top;
  text-align: start;
}
.markdown :deep(td) {
  border-top: 1px solid var(--line);
}
.markdown :deep(blockquote) {
  border-inline-start: 3px solid var(--control);
  color: var(--muted-ink);
  padding-left: var(--s4);
  margin: var(--s3) 0;
}
.markdown :deep(pre) {
  font-size: var(--body);
  line-height: 1.65;
}
</style>
