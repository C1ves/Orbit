<script setup lang="ts">
import { tr } from '../i18n'

import { copyText } from '../shared/browser'
import { computed, ref } from 'vue'
import { Quote, CloudCheck, CloudUpload, Copy, History } from '@lucide/vue'
import type { ChatOutput } from '@orbit/contracts'
import Dialog from '../shared/Dialog.vue'
import { attempt, say } from '../shared/feedback'
import { useChat } from './chat'
import { published, type Output } from './outputs'
const { item } = defineProps<{ item: Output }>()
const { outputs, expiredInk } = useChat()
const comparing = ref(false),
  original = ref(false)
const hasOriginal = computed(
  () =>
    item.key !== 'document' &&
    (item.title !== item.original.title || item.acceptance !== item.original.acceptance),
)
const current = computed(() => outputs.selected.value === item)
const action = computed(() =>
  item.task
    ? tr('引用最新任务')
    : item.resource
      ? tr('引用最新文档')
      : item.key === 'document'
        ? tr('引用草稿')
        : tr('引用任务建议'),
)
function text(v: Pick<ChatOutput, 'content' | 'title' | 'acceptance'>) {
  return v.content ?? [v.title, v.acceptance].filter(Boolean).join('\n\n')
}
function retry() {
  void outputs.persist(item)
}
function copy() {
  void attempt(async () => {
    await copyText(text(item))
    say(tr('已复制'))
  })
}
function resolve(mine: boolean) {
  outputs.resolve(item, mine)
  comparing.value = false
}
</script>
<template>
  <div class="output-notice" v-if="item.conflict">
    <span>{{ published(item.conflict) ? tr('另一端已发布') : tr('两端修改不同') }}</span>
    <button class="text" @click="comparing = true">{{ tr('核对版本') }}</button>
    <Dialog v-if="comparing" :title="tr('核对版本')" @close="comparing = false">
      <div class="row">
        <h3>{{ tr('我的修改') }}</h3>
        <button
          class="icon push"
          :title="tr('复制我的修改')"
          :aria-label="tr('复制我的修改')"
          @click="copy"
        >
          <Copy />
        </button>
      </div>
      <pre>{{ text(item) }}</pre>
      <h3>{{ published(item.conflict) ? tr('另一端已发布') : tr('另一端的草稿') }}</h3>
      <pre>{{ text(item.conflict) }}</pre>
      <footer>
        <button v-if="!published(item.conflict)" @click="resolve(true)">
          {{ tr('用我的修改覆盖草稿') }}
        </button>
        <button class="primary" @click="resolve(false)">
          {{ published(item.conflict) ? tr('放弃本地修改，使用已发布版本') : tr('放弃本地修改') }}
        </button>
      </footer>
    </Dialog>
  </div>
  <div v-else class="output-tools">
    <span v-if="item.error" class="error"
      >{{ item.error }} <button v-if="item.dirty" @click="retry">{{ tr('重试同步') }}</button></span
    >
    <span v-else-if="!published(item) && (item.dirty || item.revision)" class="save-state" role="status">
      <CloudUpload v-if="item.dirty" /><CloudCheck v-else />{{
        item.dirty ? tr('同步中') : tr('已同步')
      }}
    </span>
    <button
      class="icon"
      v-if="hasOriginal"
      :aria-label="tr('查看原建议')"
      :title="tr('查看原建议')"
      @click="original = true"
    >
      <History />
    </button>
    <Dialog v-if="original" :title="tr('原始任务建议')" @close="original = false">
      <pre>{{ text(item.original) }}</pre>
    </Dialog>
    <button
      v-if="published(item) || !expiredInk.has(item.message)"
      class="icon"
      :aria-pressed="current"
      :aria-label="action"
      :title="
        outputs.allowed(item)
          ? current
            ? tr('移除当前引用')
            : action
          : tr('请切回原模型和资料范围后再引用')
      "
      :disabled="!outputs.allowed(item)"
      @click="current ? outputs.detach() : outputs.use(item)"
    >
      <Quote />
    </button>
  </div>
</template>
<style scoped>
.output-tools:empty {
  display: none;
}
.output-tools,
.output-notice,
.save-state {
  display: inline-flex;
  align-items: center;
  gap: var(--s1);
  color: var(--sub);
  font-size: var(--caption);
  flex-wrap: wrap;
}
.output-tools .error {
  margin: 0;
  overflow-wrap: anywhere;
  font-size: var(--caption);
}
.output-tools dialog pre {
  max-height: 60dvh;
  color: var(--ink);
}
.output-notice .primary {
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--hairline), var(--lift);
}
.output-tools svg {
  width: 16px;
  height: 16px;
}
.output-tools .icon[aria-pressed='true'] {
  color: var(--accent);
  background: var(--hover);
}
.output-notice {
  color: var(--ink);
}
.output-notice h3 {
  margin-block: 12px;
}
.output-tools pre,
.output-notice pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 400 var(--body)/1.65 var(--font);
  padding: 12px;
  border-radius: var(--r2);
  background: var(--sidebar);
  max-height: 24dvh;
  overflow: auto;
  margin: 0;
}
.output-notice footer {
  flex-wrap: wrap;
}
.output-notice footer button {
  white-space: normal;
}
</style>
