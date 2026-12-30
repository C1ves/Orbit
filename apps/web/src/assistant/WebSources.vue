<script setup lang="ts">
import { tr } from '../i18n'

import type { ChatData, WebStatus } from '@orbit/contracts'
import { ArrowUpRight, Globe } from '@lucide/vue'
defineProps<{ web: NonNullable<ChatData['web']> }>()
const state: Record<WebStatus, string> = {
  get success() {
    return tr('网页来源')
  },
  get unused() {
    return tr('未调用联网搜索')
  },
  get disabled() {
    return tr('联网搜索已关闭')
  },
  get unavailable() {
    return tr('联网搜索不可用')
  },
  get blocked() {
    return tr('未发送搜索词')
  },
  get empty() {
    return tr('未找到网页')
  },
  get timeout() {
    return tr('网页搜索超时')
  },
  get failed() {
    return tr('网页搜索失败')
  },
}
</script>
<template>
  <details v-if="web.sources.length" class="web-sources">
    <summary>{{ tr('网页来源 ·') }} {{ web.sources.length }}</summary>
    <a
      v-for="(s, index) in web.sources"
      :key="s.url"
      :href="s.url"
      target="_blank"
      rel="noopener noreferrer nofollow"
    >
      <span>{{ index + 1 }}</span>
      <span
        >{{ s.title
        }}<span class="site"
          >{{ s.site
          }}<template v-if="s.date">
            · <time :datetime="s.date">{{ s.date.slice(0, 10) }}</time></template
          ></span
        ></span
      >
      <ArrowUpRight />
    </a>
  </details>
  <span class="state" :class="{ muted: ['unused', 'disabled'].includes(web.status) }" v-else
    ><Globe />{{ state[web.status] }}</span
  >
</template>
<style scoped>
.web-sources {
  margin-block: var(--s3);
}
summary {
  cursor: pointer;
  color: var(--muted-ink);
}
a {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 12px;
  align-items: baseline;
  text-decoration: none;
  margin-top: 8px;
  overflow-wrap: anywhere;
  padding: 8px;
  border-radius: var(--r2);
  color: var(--ink);
}
a:hover {
  background: var(--hover);
}
.site {
  display: block;
  color: var(--sub);
  margin-top: 4px;
}
time {
  white-space: nowrap;
}
svg {
  width: 16px;
  height: 16px;
  color: var(--sub);
}
.state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--caption);
  margin-top: 8px;
}
</style>
