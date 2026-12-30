<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Copy, Ellipsis, ListTodo, Pencil, Reply, Undo2 } from '@lucide/vue'
import { displayName, type SpaceMessage, type Person } from '@orbit/contracts'
import { me } from '../auth/session'
import { useProfile } from '../auth/profile'
import { archived, person, who } from '../projects/data'
import { openTask, taskForm } from '../projects/panels'
import { useActionPopup } from '../shared/actionPopup'
import { copyText } from '../shared/browser'
import { attempt, dateTime, say } from '../shared/feedback'
import PersonMark from '../shared/PersonMark.vue'
import { openReference } from './navigation'
import ReferenceLabel from './ReferenceLabel.vue'

const props = defineProps<{ item: SpaceMessage; grouped: boolean; time: string; busy: boolean }>()
const emit = defineEmits<{
  jump: [id: number]
  compose: [message: SpaceMessage, action: 'edit' | 'reply']
  withdraw: [message: SpaceMessage]
}>()
const router = useRouter()
const { openProfile } = useProfile()
const open = ref(false)
const { trigger, panel, key, id } = useActionPopup(open, 'bottom', {
  align: 'end',
  minWidth: 164,
  maxHeight: 316,
})
const own = computed(() => me.value?.user.id === props.item.author.id)
const author = computed(() => person(props.item.author.id))
const name = (author: Person) => (person(author.id) ? who(author.id) : displayName(author))

type Part = { text: string; member?: number }
const parts = computed<Part[]>(() => {
  const { body, mentions } = props.item
  if (!mentions.length) return [{ text: body }]
  const names = new Map(mentions.map((id) => [person(id)?.name.toLowerCase(), id]))
  const result: Part[] = []
  let offset = 0
  // Only mark the server-confirmed mentions. Render everything as text.
  for (const match of body.matchAll(/(?:^|[^A-Za-z0-9_@])@([a-z][a-z0-9_]{2,23})(?![A-Za-z0-9_])/gi)) {
    const member = names.get(match[1].toLowerCase())
    if (!member) continue
    const start = match.index + match[0].indexOf('@')
    if (offset < start) result.push({ text: body.slice(offset, start) })
    offset = start + 1 + match[1].length
    result.push({ text: body.slice(start, offset), member })
  }
  if (offset < body.length) result.push({ text: body.slice(offset) })
  return result
})
function close() {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}
function compose(action: 'edit' | 'reply') {
  close()
  emit('compose', props.item, action)
}
function toTask() {
  close()
  if (props.item.task) openTask(props.item.task.id)
  else if (!archived.value && !props.item.withdrawn) taskForm.value = { discussion: props.item }
}
function withdraw() {
  close()
  emit('withdraw', props.item)
}
function copy() {
  close()
  void attempt(async () => {
    await copyText(props.item.body)
    say(tr('已复制消息'))
  })
}
</script>

<template>
  <div v-if="item.withdrawn" class="withdrawn">
    <Undo2 /><span class="ellipsis">{{ name(item.author) }} {{ tr('撤回了一条消息') }}</span>
    <time :datetime="item.created" :title="dateTime(item.created)">{{ time }}</time>
  </div>
  <article v-else class="entry" :class="{ grouped, open }" :aria-label="name(item.author) + ' ' + time">
    <div class="gutter">
      <time v-if="grouped" :datetime="item.created" :title="dateTime(item.created)">{{ time }}</time>
      <button
        v-else-if="author && !author.disabled && !author.left_at"
        class="sender-avatar"
        :aria-label="tr('查看 ') + name(item.author) + tr(' 的资料')"
        @click="openProfile(item.author.id)"
      >
        <PersonMark :id="item.author.id" :record="item.author" />
      </button>
      <PersonMark v-else :id="item.author.id" :record="item.author" />
    </div>
    <div class="content">
      <div v-if="!grouped" class="byline">
        <strong class="ellipsis" :title="name(item.author)">{{ name(item.author) }}</strong>
        <time :datetime="item.created" :title="dateTime(item.created)">{{ time }}</time>
      </div>
      <button
        v-if="item.reply"
        class="quote"
        :disabled="item.reply.withdrawn"
        @click="emit('jump', item.reply.id)"
      >
        <template v-if="!item.reply.withdrawn">
          <strong class="ellipsis">{{ name(item.reply.author) }}</strong>
          <span class="ellipsis">{{ item.reply.body || tr('项目引用') }}</span>
        </template>
        <span v-else>{{ tr('原消息已撤回') }}</span>
      </button>
      <p v-if="item.body" class="body" dir="auto">
        <template v-for="(part, i) in parts" :key="i"
          ><mark v-if="part.member" :class="{ mine: part.member === me?.user.id }">{{ part.text }}</mark
          ><template v-else>{{ part.text }}</template></template
        >
      </p>
      <div v-if="item.refs.length || item.task" class="links">
        <button
          v-for="itemRef in item.refs"
          :key="itemRef.kind + itemRef.id"
          :disabled="!itemRef.name"
          @click="openReference(router, itemRef)"
        >
          <ReferenceLabel :item="itemRef" />
        </button>
        <button
          v-if="item.task"
          class="linked"
          :aria-label="tr('查看关联任务 #') + item.task.num"
          @click="openTask(item.task.id)"
        >
          <ListTodo /><span>{{ tr('已转为任务 #') }}{{ item.task.num }}</span
          ><span class="ellipsis" :title="item.task.title">{{ item.task.title }}</span>
        </button>
      </div>
      <span v-if="item.edited" class="edited" :title="dateTime(item.edited)">{{ tr('已编辑') }}</span>
    </div>
    <div v-if="!archived || item.task || item.body" class="message-actions" @keydown="key">
      <button
        ref="trigger"
        class="icon"
        :aria-label="tr('更多消息操作')"
        :aria-controls="open ? id : undefined"
        :aria-expanded="open"
        @click="open = !open"
      >
        <Ellipsis />
      </button>
      <div
        v-if="open"
        :id="id"
        ref="panel"
        role="group"
        :aria-label="tr('消息操作')"
        class="popover actions-card"
        data-orbit-popup
        popover="manual"
      >
        <button v-if="!archived" :disabled="busy" @click="compose('reply')">
          <Reply />{{ tr('回复') }}
        </button>
        <button v-if="item.body" @click="copy"><Copy />{{ tr('复制消息') }}</button>
        <button v-if="!archived || item.task" @click="toTask">
          <ListTodo />{{ item.task ? tr('查看关联任务') : tr('转为任务') }}
        </button>
        <template v-if="own && !archived">
          <button :disabled="busy" @click="compose('edit')"><Pencil />{{ tr('编辑消息') }}</button>
          <button class="danger" :disabled="busy" @click="withdraw">
            <Undo2 />{{ tr('撤回消息') }}
          </button>
        </template>
      </div>
    </div>
  </article>
</template>

<style scoped>
.entry,
.withdrawn {
  --portrait-size: 36px;
  --gutter: 40px;
  padding: var(--s2);
  border-radius: var(--r2);
  transition: background-color var(--fast);
}
.entry {
  display: grid;
  grid-template-columns: var(--gutter) minmax(0, 1fr) max-content;
  align-items: start;
  gap: var(--s2);
}
.entry.grouped {
  padding-block: var(--s1);
}
.entry.open,
.entry:focus-within {
  background: var(--hover);
}
.gutter {
  width: var(--gutter);
  display: flex;
  justify-content: center;
  padding-top: var(--s0);
}
.sender-avatar {
  border-radius: 50%;
  min-height: 0;
  border: 0;
  padding: 0;
}
.content {
  min-width: 0;
}
.byline,
.withdrawn,
.links {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.byline {
  margin-bottom: var(--s0);
  min-height: 1.35rem;
}
.byline strong {
  font-size: var(--body);
  font-weight: 600;
}
time,
.edited,
.withdrawn {
  font-size: var(--tiny);
  color: var(--sub);
  font-variant-numeric: tabular-nums;
}
time {
  white-space: nowrap;
}
.gutter time {
  padding-top: var(--s0);
  transition: opacity var(--fast);
}
.withdrawn {
  padding-inline-start: calc(var(--gutter) + var(--s4));
}
.withdrawn svg {
  width: 15px;
  height: 15px;
}
.body {
  white-space: pre-wrap;
  font-size: var(--reading);
  line-height: 1.62;
}
.body mark {
  background: transparent;
  color: var(--accent);
  font-weight: var(--medium);
}
.body mark.mine {
  background: var(--soft);
  border-radius: var(--s1);
}
.edited {
  display: block;
  margin-top: var(--s0);
}
.links {
  flex-wrap: wrap;
  margin-top: 6px;
  gap: 6px;
}
.links button,
.quote {
  padding: var(--s1) var(--s2);
  min-height: 32px;
  max-width: 100%;
  min-width: 0;
  font-size: var(--caption);
  font-weight: 400;
}
.quote {
  display: flex;
  text-align: left;
  justify-content: flex-start;
  border-left: 2px solid var(--control);
  border-radius: 0 var(--r1) var(--r1) 0;
  color: var(--sub);
  line-height: 1.5;
  margin-block: var(--s1);
  min-height: 26px;
}
.quote strong {
  max-width: 44%;
  font-weight: var(--medium);
  color: var(--muted-ink);
}
.links button {
  border-color: var(--line);
  background: var(--material);
}
.links .linked {
  color: var(--accent);
  background: var(--soft);
  border-color: transparent;
}
.message-actions {
  position: sticky;
  top: var(--s1);
  margin-top: -4px;
  margin-bottom: -6px;
}
.message-actions :deep(.danger) {
  color: var(--red);
}
.message-actions .icon[aria-expanded='true'] {
  background: var(--active);
}
@media (hover: hover) and (pointer: fine) {
  .entry:hover {
    background: var(--hover);
  }
  .entry:not(:hover, :focus-within, .open) :is(.message-actions .icon, .gutter time) {
    opacity: 0;
  }
  .links button:enabled:hover {
    background: var(--surface);
    border-color: var(--control);
    box-shadow: var(--card-shadow);
    transform: translateY(-1px);
  }
}
@media (pointer: coarse) {
  .links button,
  .quote {
    min-height: 40px;
  }
}
@container (max-width:480px) {
  .entry,
  .withdrawn {
    --gutter: 32px;
    --portrait-size: 31px;
    gap: 6px;
    padding-inline: var(--s1);
  }
  .withdrawn {
    padding-inline-start: calc(var(--gutter) + 10px);
  }
  .gutter time {
    font-size: 11px;
  }
}
</style>
