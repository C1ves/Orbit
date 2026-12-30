<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, ref, useId, watch } from 'vue'
import { displayName, messageLength, type Member } from '@orbit/contracts'
import { me } from '../auth/session'
import { board } from '../projects/data'
import PersonMark from '../shared/PersonMark.vue'
import { useFloatingPanel } from '../shared/floating'

const body = defineModel<string>({ required: true })
const props = defineProps<{ disabled: boolean; editing: boolean; describedBy?: string }>()
const emit = defineEmits<{ submit: []; cancel: []; paste: [files: File[]] }>()
const input = ref<HTMLTextAreaElement>()
const anchor = ref<HTMLElement>()
const popup = ref<HTMLElement>()
const id = useId()
const range = ref<{ start: number; end: number; query: string }>()
const current = ref(0)
const members = computed(() =>
  (board.value?.members ?? []).filter((m) => !m.disabled && !m.left_at && m.id !== me.value?.user.id),
)
const options = computed(() => {
  const term = range.value?.query.normalize('NFKC').toLowerCase()
  if (!term) return members.value
  return members.value.filter(
    (m) =>
      m.name.toLowerCase().includes(term) ||
      displayName(m).normalize('NFKC').toLowerCase().includes(term),
  )
})
function close() {
  range.value = undefined
}
useFloatingPanel(anchor, popup, { placement: 'top', minWidth: 244, maxHeight: 272 }, close)
watch(options, () => {
  current.value = 0
  if (popup.value) popup.value.scrollTop = 0
})
watch(
  () => props.disabled,
  (v) => {
    if (v) close()
  },
)

function find() {
  const box = input.value
  if (
    !box ||
    props.disabled ||
    box.selectionStart !== box.selectionEnd ||
    document.activeElement !== box
  )
    return close()
  const text = box.value.slice(0, box.selectionStart)
  // Keep email addresses intact. The inserted identifier is always an exact
  // account handle, even when two members share the same display name.
  const match = /(?:^|[^A-Za-z0-9_@])@([\p{L}\p{N}\p{M}_-]{0,30})$/u.exec(text)
  if (!match) return close()
  const query = match[1]
  range.value = { start: text.length - query.length - 1, end: text.length, query }
  current.value = 0
  if (popup.value) popup.value.scrollTop = 0
}
function typed(e: Event) {
  if ((e as InputEvent).isComposing) return
  find()
}
function focus(end = false) {
  const box = input.value
  if (!box || props.disabled) return
  box.focus({ preventScroll: true })
  if (end) {
    box.setSelectionRange(box.value.length, box.value.length)
    box.scrollTop = box.scrollHeight
  }
}
async function replace(from: number, to: number, text: string) {
  close()
  body.value = body.value.slice(0, from) + text + body.value.slice(to)
  await nextTick()
  const box = input.value
  if (!box) return
  focus()
  box.setSelectionRange(from + text.length, from + text.length)
  if (box.selectionEnd === box.value.length) box.scrollTop = box.scrollHeight
}
async function mention() {
  const box = input.value
  if (!box || props.disabled) return
  focus()
  find()
  if (range.value) return
  const { selectionStart: start, selectionEnd: end } = box
  const prefix = /[A-Za-z0-9_@]/.test(box.value.charAt(start - 1)) ? ' ' : ''
  await replace(start, end, prefix + '@')
  find()
}
function pick(person: Member) {
  const at = range.value
  if (!at || props.disabled) return
  const space = /^\s/.test(body.value.slice(at.end)) ? '' : ' '
  void replace(at.start, at.end, '@' + person.name + space)
}
function key(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
  if (e.key === 'Escape') {
    e.preventDefault()
    if (range.value) close()
    else emit('cancel')
    return
  }
  const n = options.value.length
  if (range.value && n && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      current.value = (current.value + (e.key === 'ArrowUp' ? -1 : 1) + n) % n
      popup.value?.children[current.value]?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      if (!e.repeat) pick(options.value[current.value])
      return
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    close()
    if (!e.repeat) emit('submit')
  }
}
function paste(e: ClipboardEvent) {
  const files = Array.from(e.clipboardData?.files ?? [])
  if (!files.length || props.disabled) return
  e.preventDefault()
  close()
  emit('paste', files)
}
defineExpose({ focus, mention, close })
</script>
<template>
  <span ref="anchor" aria-hidden="true" class="mention-anchor"></span>
  <textarea
    ref="input"
    v-model="body"
    :disabled="disabled"
    rows="1"
    :aria-label="tr('消息内容')"
    :placeholder="editing ? tr('编辑消息…') : tr('发送消息，输入 @ 提及成员')"
    :aria-invalid="body.length > messageLength"
    :aria-describedby="describedBy"
    aria-autocomplete="list"
    aria-haspopup="listbox"
    :aria-controls="range ? id : undefined"
    :aria-activedescendant="range && options.length ? id + '-' + current : undefined"
    @keydown="key"
    @input="typed"
    @click="find"
    @keyup.left="find"
    @keyup.right="find"
    @keyup.home="find"
    @keyup.end="find"
    @paste="paste"
    @compositionstart="close"
  ></textarea>
  <div
    v-if="range"
    :id="id"
    class="popover mention-suggestions"
    ref="popup"
    role="listbox"
    :aria-label="tr('提及成员')"
    data-orbit-popup
    popover="manual"
  >
    <button
      v-for="(member, i) in options"
      type="button"
      role="option"
      tabindex="-1"
      :id="id + '-' + i"
      :key="member.id"
      :aria-selected="current === i"
      @pointermove="current = i"
      @mousedown.prevent
      @click="pick(member)"
    >
      <PersonMark :id="member.id" />
      <span class="ellipsis">{{ displayName(member) }}</span>
      <small class="ellipsis">@{{ member.name }}</small>
    </button>
    <p v-if="!options.length" class="muted" role="status">
      {{ members.length ? tr('没有匹配的成员') : tr('还没有其他成员') }}
    </p>
  </div>
</template>

<style scoped>
textarea {
  display: block;
  resize: none;
  field-sizing: content;
  border: none;
  background: transparent;
  min-height: 2.6em;
  line-height: 1.64;
  max-height: min(22dvh, 168px);
  padding: var(--s1) var(--s2);
  font-size: var(--reading);
  overflow-wrap: anywhere;
  scrollbar-width: thin;
}
.mention-anchor {
  position: absolute;
  inset: 0 auto 0 var(--s2);
  pointer-events: none;
  width: min(296px, calc(100% - var(--s4)));
}
.mention-suggestions {
  width: 296px;
}
.mention-suggestions button {
  display: flex;
  gap: var(--s2);
  --portrait-size: 26px;
}
.mention-suggestions button[aria-selected='true'] {
  background: var(--soft);
  color: var(--accent);
}
.mention-suggestions button small {
  margin-left: auto;
  color: var(--sub);
  max-width: 46%;
  font-size: var(--tiny);
}
.mention-suggestions p {
  padding: var(--s2);
  font-size: var(--caption);
}
@media (max-width: 759px) {
  textarea {
    font-size: max(var(--reading), 16px);
  }
}
</style>
