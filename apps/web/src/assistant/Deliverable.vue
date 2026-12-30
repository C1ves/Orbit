<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { FileText, FilePenLine, History, Eye, Pencil } from '@lucide/vue'
import type { ChatMessage } from '@orbit/contracts'
import { board, task } from '../projects/data'
import { openTask } from '../projects/panels'
import Dialog from '../shared/Dialog.vue'
import MarkdownText from './MarkdownText.vue'
import OutputTools from './OutputTools.vue'
import InkTranscript from './InkTranscript.vue'
import { useChat } from './chat'
import { summary } from './outputs'
const { message } = defineProps<{ message: ChatMessage }>()
const router = useRouter(),
  p = board.value!.project.id
const { outputs, expiredInk } = useChat()
const doc = outputs.slot(message)
const candidates = (message.data.items || []).map((t) => outputs.slot(message, t.key))
const pending = computed(() => candidates.filter((t) => t.checked && !t.task && !t.conflict))
const busy = ref(false),
  original = ref(false),
  preview = ref(false)
const heading = computed(() => {
  const title = summary(doc)
  return doc.content?.trimStart().startsWith('# ' + title) || !message.data.document
    ? tr('私有草稿')
    : title
})
const modified = computed(() => doc.content !== doc.original.content)
function toggleEditor() {
  preview.value = false
  doc.editing = !doc.editing
}
async function create() {
  if (busy.value) return
  busy.value = true
  try {
    for (const item of pending.value.slice()) {
      if (board.value?.project.id !== p) break
      await outputs.persist(item, true)
    }
  } finally {
    busy.value = false
  }
}
async function save() {
  const was = router.currentRoute.value.fullPath
  if (!doc.resource && !(await outputs.persist(doc, true))) return
  if (doc.resource && board.value?.project.id === p && router.currentRoute.value.fullPath === was)
    await router.push('/' + p + '/doc/' + doc.resource)
}
</script>
<template>
  <section class="deliver">
    <template v-if="message.data.document || message.body">
      <div v-if="doc.resource" class="row published">
        <FileText />
        <button class="text ellipsis" @click="save" :aria-label="tr('打开文档')">
          <span class="ellipsis">{{ summary(doc) }}</span><span>{{ tr('打开文档') }}</span>
        </button>
        <button
          v-if="message.data.document"
          class="icon"
          :title="tr('查看原稿')"
          :aria-label="tr('查看原稿')"
          @click="original = true"
        >
          <History />
        </button>
        <OutputTools :item="doc" />
        <InkTranscript
          v-if="message.data.ink"
          :stale="expiredInk.has(message.id)"
          :result="message.data.ink"
          :content="doc.content || message.body"
        />
      </div>
      <div v-else :class="{ draft: doc.editing }">
        <div v-if="doc.editing" class="row draft-heading">
          <FilePenLine />
          <h3 class="ellipsis">{{ heading }}</h3>
          <button
            class="icon push"
            :aria-label="preview ? tr('继续编辑') : tr('预览草稿')"
            :title="preview ? tr('继续编辑') : tr('预览草稿')"
            @click="preview = !preview"
          >
            <Pencil v-if="preview" /><Eye v-else />
          </button>
          <button
            v-if="modified || !message.data.document"
            class="icon"
            :title="tr('查看原稿')"
            :aria-label="tr('查看原稿')"
            @click="original = true"
          >
            <History />
          </button>
        </div>
        <MarkdownText v-if="doc.editing && preview" class="draft-preview" :source="doc.content ?? ''" />
        <textarea
          v-else-if="doc.editing"
          @blur="outputs.flushEdit(doc)"
          v-model="doc.content"
          rows="8"
          :aria-label="tr('Markdown 草稿')"
          :disabled="doc.publishing"
          @input="!($event as InputEvent).isComposing && outputs.edit(doc)"
        />
        <div class="row response-actions">
          <OutputTools :item="doc" />
          <InkTranscript
            v-if="message.data.ink"
            :stale="expiredInk.has(message.id)"
            :result="message.data.ink"
            :content="doc.content || message.body"
          />
          <button v-if="!message.data.document" @click="toggleEditor">
            {{ doc.editing ? tr('收起编辑') : modified ? tr('继续编辑') : tr('编辑') }}
          </button>
          <button
            :class="{ text: !message.data.ink }"
            :disabled="doc.publishing || !doc.content?.trim() || !!doc.conflict"
            @click="save"
          >
            {{ doc.publishing ? tr('保存中…') : tr('保存为文档') }}
          </button>
        </div>
      </div>
      <Dialog v-if="original" :title="tr('模型原稿')" @close="original = false">
        <pre class="original">{{ doc.original.content }}</pre>
      </Dialog>
    </template>
    <template v-if="candidates.length">
      <h3>{{ tr('任务建议') }}</h3>
      <div class="candidate" v-for="item in candidates" :key="item.key">
        <div class="row" v-if="item.task">
          <button class="text" @click="openTask(item.task)" :disabled="!task(item.task)">
            {{
              task(item.task)
                ? '#' + task(item.task)!.num + ' ' + task(item.task)!.title
                : tr('任务不可用')
            }}
          </button>
          <OutputTools class="push" :item="item" />
        </div>
        <template v-else>
          <div class="row">
            <input
              type="checkbox"
              :aria-label="tr('选中建议')"
              v-model="item.checked"
              :disabled="busy"
            />
            <input
              :aria-label="tr('任务名称')"
              v-model="item.title"
              maxlength="180"
              :disabled="busy"
              @blur="outputs.flushEdit(item)"
              @input="!($event as InputEvent).isComposing && outputs.edit(item)"
            />
          </div>
          <textarea
            :aria-label="tr('验收标准')"
            v-model="item.acceptance"
            maxlength="4000"
            :disabled="busy"
            @blur="outputs.flushEdit(item)"
            @input="!($event as InputEvent).isComposing && outputs.edit(item)"
          />
          <div class="row task-actions"><OutputTools :item="item" /></div>
        </template>
      </div>
      <button
        v-if="pending.length"
        class="primary"
        @click="create"
        :disabled="busy || pending.some((t) => !t.title?.trim())"
      >
        {{ busy ? tr('创建中…') : tr('创建 ') + pending.length + tr(' 个任务') }}
      </button>
    </template>
  </section>
</template>
<style scoped>
.draft,
.published {
  margin-block: var(--s3);
  padding: var(--s3) var(--s4);
  border-radius: var(--r3);
  border: 1px solid var(--line);
  box-shadow: var(--card-shadow);
  background: var(--surface);
}
.published {
  gap: var(--s1);
}
.published button.text {
  min-width: 0;
  padding: 0;
  justify-content: flex-start;
  flex: 1;
}
.published button.text span:first-child {
  color: var(--ink);
  font-weight: 500;
}
.published > svg,
.draft-heading > svg {
  color: var(--sub);
}
.draft-heading {
  min-height: var(--tool-size);
  gap: var(--s2);
}
.draft-preview {
  margin-block: var(--s3);
  max-height: 40dvh;
  overflow: auto;
}
.deliver .draft-heading h3 {
  margin: 0;
  font-weight: 560;
}
.draft textarea,
.original {
  background: transparent;
  border: none;
  font: 400 var(--reading)/1.8 var(--font);
  margin: var(--s2) 0;
  padding: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.draft textarea {
  min-height: 6em;
  max-height: 40dvh;
  field-sizing: content;
  scrollbar-width: thin;
}
.draft .response-actions {
  margin: 0;
}
.draft .response-actions .text {
  margin-left: auto;
}
.response-actions {
  flex-wrap: wrap;
}
.task-actions {
  margin-top: 4px;
  justify-content: flex-end;
}
.response-actions {
  margin: var(--s1) 0 0 -8px;
  gap: var(--s1);
}
.response-actions button {
  padding-inline: 7px;
}
.response-actions button:not(.text) {
  color: var(--muted-ink);
}
.deliver h3 {
  margin: var(--s4) 0 var(--s2);
}
.candidate {
  margin: var(--s3) 0;
}
.candidate:has(input) {
  padding: var(--s3);
  border: 1px solid var(--line);
  box-shadow: var(--card-shadow);
  border-radius: 12px;
}
.candidate .row {
  gap: var(--s2);
}
.candidate .row input:not([type='checkbox']) {
  border-color: transparent;
  padding: 4px;
  font-weight: 560;
}
.candidate .row input:not([type='checkbox']):hover {
  border-color: var(--line);
}
.candidate input[type='checkbox'] {
  width: 17px;
  height: 17px;
  margin: 0;
  accent-color: var(--action);
  flex: none;
}
.candidate textarea {
  margin-top: var(--s2);
  min-height: 4em;
  border-color: transparent;
  background: var(--sidebar);
  line-height: 1.6;
  font-size: var(--body);
  field-sizing: content;
  max-height: 24dvh;
}
.candidate + .primary {
  margin-top: 0;
}
.candidate button {
  white-space: normal;
  text-align: left;
  overflow-wrap: anywhere;
}
.published .output-tools {
  flex-shrink: 0;
}
@container (max-width:420px) {
  .draft,
  .published {
    padding: var(--s2) var(--s3);
  }
  .published .text {
    flex-wrap: wrap;
    gap: 0 var(--s2);
  }
  .published .text span {
    max-width: 100%;
  }
}
@media (max-width: 759px) {
  .draft textarea,
  .candidate textarea {
    font-size: 1rem;
  }
}
</style>
