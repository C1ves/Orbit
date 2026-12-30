<script setup lang="ts">
import { tr } from '../i18n'

import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { LocateFixed, ScanText } from '@lucide/vue'
import type { InkResult } from '@orbit/contracts'
import { errorMessage, say } from '../shared/feedback'
import { HttpError } from '../shared/api'
import { resource } from '../projects/data'
import Dialog from '../shared/Dialog.vue'
import { useChat } from './chat'
import { inkRef, InkChanged } from './handwriting'
import InkImage from './InkImage.vue'
const props = defineProps<{ result: InkResult; content: string; stale: boolean }>()
const { handwriting } = useChat()
const open = ref(false)
const busy = ref(false)
const error = ref('')
const invalid = ref(false)
const text = ref('')
const image = ref('')
const exists = computed(() => handwriting.inserted(props.result))
const boardName = computed(() => resource(props.result.resource)?.name)
let original: string | undefined
let request = 0
watch(
  () => props.stale,
  (stale) => {
    if (stale && open.value) {
      request++
      failed(new InkChanged())
    }
  },
)
onBeforeUnmount(() => {
  request++
  open.value = false
})
function failed(e: unknown) {
  invalid.value =
    e instanceof InkChanged || (e instanceof HttpError && [403, 404, 409, 413].includes(e.status))
  error.value = errorMessage(e)
  if (invalid.value) image.value = ''
}
function close() {
  if (busy.value) return
  request++
  open.value = false
  image.value = ''
}
async function review() {
  if (exists.value) return insert()
  const ticket = ++request
  if (original !== props.content) {
    original = props.content
    text.value = props.content
  }
  open.value = true
  image.value = ''
  error.value = ''
  invalid.value = false
  try {
    const preview = await handwriting.preview(inkRef(props.result))
    if (ticket === request) image.value = preview.image
  } catch (e) {
    if (ticket === request) failed(e)
  }
}
async function insert() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await handwriting.place(props.result, text.value.trim())
    open.value = false
    image.value = ''
  } catch (e) {
    failed(e)
    if (
      !open.value ||
      !handwriting.active.value ||
      handwriting.active.value.id !== props.result.resource
    )
      say(error.value)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <button v-if="!stale || exists" class="text ink-action" :disabled="!boardName || busy" @click="review">
    <LocateFixed v-if="exists" /><ScanText v-else />
    {{ !boardName ? tr('白板已移除') : exists ? tr('定位文字') : tr('放入白板') }}
  </button>
  <Dialog v-if="open" :title="tr('校对笔迹')" class="ink-dialog" @close="close">
    <InkImage v-if="image" :image="image" />
    <p v-else-if="!error" role="status">{{ tr('正在读取笔迹…') }}</p>
    <textarea v-model="text" :aria-label="tr('转录文字')" :disabled="busy" rows="3" maxlength="12000" />
    <p v-if="error" class="error" role="alert">
      {{ error }} <button v-if="!invalid" @click="review">{{ tr('重新读取') }}</button>
    </p>
    <footer>
      <span class="ellipsis" :title="boardName">{{ boardName }}</span>
      <button :disabled="busy" @click="close">{{ invalid ? tr('关闭') : tr('取消') }}</button>
      <button
        v-if="!invalid"
        class="primary"
        @click="insert"
        :disabled="busy || !image || !text.trim() || !!error || !boardName"
      >
        {{ busy ? tr('添加中…') : exists ? tr('定位文字') : tr('添加文字') }}
      </button>
    </footer>
  </Dialog>
</template>
<style scoped>
.ink-action {
  gap: 6px;
}
.ink-action svg {
  width: 16px;
  height: 16px;
}
.ink-dialog {
  width: 560px;
}
.ink-dialog textarea {
  margin-top: var(--s4);
  font: 400 var(--reading)/1.65 var(--font);
  min-height: 92px;
  max-height: 28dvh;
  field-sizing: content;
  resize: vertical;
}
.ink-dialog footer {
  align-items: center;
  margin-top: var(--s4);
}
.ink-dialog footer span {
  color: var(--sub);
  margin-right: auto;
}
.ink-dialog footer button {
  flex: none;
}
.ink-dialog .error {
  margin-top: var(--s2);
}
</style>
