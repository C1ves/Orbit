<script setup lang="ts">
import { tr } from '../i18n'

import { randomUUID } from '../shared/browser'
import { accountLabel } from '@orbit/contracts'
import DueDate from './DueDate.vue'
import ProfileLink from '../shared/ProfileLink.vue'
import SingleSelect from '../shared/SingleSelect.vue'
import { requestReturn } from './useTaskDrag'
import { useRouter } from 'vue-router'
import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue'
import {
  UserRound,
  CalendarDays,
  Trash2,
  Archive,
  ArchiveRestore,
  ListChecks,
  Pencil,
  Unlink,
  FileText,
  Shapes,
  Send,
  MessageSquareText,
  ArrowUpRight,
} from '@lucide/vue'
import { events, actions } from '../labels'
import {
  permitted,
  roomIdentity,
  type Detail,
  type Action,
  type Source,
  type SpaceRef,
} from '@orbit/contracts'
import {
  detailRevision,
  mine,
  archived,
  who,
  project,
  links,
  resource,
  board,
  task,
  write,
} from '../projects/data'
import { user } from '../auth/session'
import { api } from '../shared/api'
import { offline } from '../desktop/status'
import DeliveryLinks from './DeliveryLinks.vue'
import TaskFiles from '../files/TaskFiles.vue'
import ReferenceLabel from '../messages/ReferenceLabel.vue'
import { messagesOnline } from '../messages/inbox'
import { openReference } from '../messages/navigation'
import { active, closePanel, taskForm } from '../projects/panels'
import { confirmAction, errorMessage, dateTime, say, offer } from '../shared/feedback'
defineEmits<{ jump: [link: Source] }>()
const router = useRouter()
const t = computed(() => task(active.value))
// Resolve task and document names from the current project on each refresh.
// Real files (including their source revision) already appear under attachments.
const discussionReferences = computed<SpaceRef[]>(() => {
  const origin = t.value?.origin
  if (!origin?.discussion) return []
  return (origin.references || []).map((item) => {
    if (item.kind === 'doc') {
      const doc = resource(item.id)
      return { ...item, name: doc?.kind === 'doc' ? doc.name : null }
    }
    const target = item.kind === 'task' ? task(item.id) : undefined
    return { ...item, name: target?.title ?? null, num: target?.num }
  })
})
function openDiscussion(message: number) {
  if (!board.value || !messagesOnline.value) return
  void router.push({
    path: '/' + board.value.project.id + '/discussion',
    query: { message: String(message) },
  })
}
const members = computed(() => [
  { value: null, label: tr('未分配') },
  ...board
    .value!.members.filter((m) => !m.disabled)
    .map((m) => ({ value: m.id, label: accountLabel(m) })),
])
const path = '/tasks/' + active.value,
  uid = user.value.id
const details = ref<Detail & { partial?: true }>(),
  error = ref(''),
  busy = ref(false),
  reason = ref(''),
  editing = ref(0),
  edited = ref('')
const submission = computed(() => details.value?.events.find((e) => e.action === 'submit'))
const documents = computed(() => submission.value?.artifacts?.filter((a) => a.document) || [])
const key = 'orbit-draft-' + roomIdentity(uid, board.value!.project) + project.value + path
const draft = ref(sessionStorage.getItem(key) || '')
watch(draft, (v) => sessionStorage.setItem(key, v))
let ticket = 0,
  commentKey = randomUUID()
watch(
  [detailRevision, offline],
  async () => {
    const n = ++ticket
    try {
      const result = await api<Detail>(project.value + path)
      if (n === ticket) {
        details.value = result
        error.value = ''
      }
    } catch (e) {
      if (n === ticket) error.value = errorMessage(e)
    }
  },
  { immediate: true },
)
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = errorMessage(e)
    say(error.value)
  } finally {
    busy.value = false
  }
}
const returning = ref(false),
  reasonInput = ref<HTMLTextAreaElement>(),
  undo = ref<{ field: 'due' | 'assignee'; value: string | number | null; version: number }>(),
  retry = ref<() => void>()
let timer: number
onBeforeUnmount(() => clearTimeout(timer))
watch(
  requestReturn,
  (id) => {
    if (id && id === active.value) {
      requestReturn.value = undefined
      returning.value = true
      nextTick(() => reasonInput.value?.focus())
    }
  },
  { immediate: true },
)
function patch(
  field: 'due' | 'assignee',
  value: string | number | null,
  version = t.value!.version,
  reverse = false,
) {
  const old = t.value!
  if (busy.value) return
  if (old.version !== version) {
    undo.value = undefined
    error.value = tr('任务已更新，请核对最新状态')
    return
  }
  if (old[field] === value) return
  retry.value = undefined
  void run(async () => {
    try {
      const result = await write(path, { ...old, [field]: value, version }, 'PATCH')
      clearTimeout(timer)
      undo.value = reverse ? undefined : { field, value: old[field], version: result.version }
      timer = window.setTimeout(() => (undo.value = undefined), 6500)
    } catch (e) {
      if (t.value?.version === version) retry.value = () => patch(field, value, version, reverse)
      else undo.value = undefined
      throw e
    }
  })
}
function act(a: Action) {
  if (a === 'return' && !returning.value) {
    returning.value = true
    nextTick(() => reasonInput.value?.focus())
    return
  }
  const version = t.value!.version
  void run(async () => {
    await write(path + '/actions', { action: a, version, reason: a === 'return' ? reason.value : '' })
    reason.value = ''
    returning.value = false
  })
}
function send() {
  if (!draft.value.trim()) return
  const body = draft.value
  void run(async () => {
    await write(path + '/comments', { key: commentKey, body })
    commentKey = randomUUID()
    if (draft.value === body) draft.value = ''
  })
}
function toggleArchive() {
  const current = t.value!
  const action = current.archived ? 'unarchive' : 'archive'
  const p = project.value
  void run(async () => {
    const { version } = await write(path + '/actions', { action, version: current.version })
    if (p !== project.value) return
    if (action === 'archive' && active.value === current.id) closePanel()
    offer(action === 'archive' ? tr('任务已归档') : tr('已恢复到看板'), async () => {
      if (p === project.value)
        await write(path + '/actions', {
          action: current.archived ? 'archive' : 'unarchive',
          version,
        })
    })
  })
}
async function remove() {
  const current = t.value
  if (
    current &&
    (await confirmAction({
      title: tr('删除任务？'),
      subject: '#' + current.num + ' ' + current.title,
      description: tr('删除后无法从看板恢复。任务和评论将移除，关联的文件、文档原文与白板对象会保留。'),
      action: tr('确认删除'),
    }))
  )
    void run(async () => {
      await write(path, { version: current.version }, 'DELETE')
    })
}
async function unlink(l: Source) {
  if (
    await confirmAction({
      title: tr('解除关联？'),
      subject: resource(l.resource)?.name,
      description: tr('原文和任务都会保留。'),
      action: tr('确认解除'),
    })
  )
    void run(async () => {
      await write(path + '/links', l, 'DELETE')
    })
}
async function change(id: number, del = false) {
  if (
    del &&
    !(await confirmAction({
      title: tr('删除评论？'),
      description: tr('这条评论删除后无法恢复。'),
      action: tr('确认删除'),
    }))
  )
    return
  void run(async () => {
    await write(
      path + '/comments/' + id,
      del ? undefined : { body: edited.value },
      del ? 'DELETE' : 'PATCH',
    )
    editing.value = 0
  })
}
</script>
<template>
  <div v-if="t" class="detail scrolling">
    <div class="task-title">
      <div class="title-actions" v-if="!offline && mine && (t.state === 'todo' || t.state === 'done')">
        <button
          v-if="t.state === 'done'"
          class="icon"
          :disabled="busy"
          :aria-label="t.archived ? tr('取消归档') : tr('归档任务')"
          :title="t.archived ? tr('取消归档') : tr('归档任务')"
          @click="toggleArchive"
        >
          <ArchiveRestore v-if="t.archived" /><Archive v-else />
        </button>
        <button
          v-else
          class="icon"
          :aria-label="tr('编辑任务')"
          :title="tr('编辑任务')"
          @click="taskForm = { edit: t }"
        >
          <Pencil /></button
        ><button
          class="icon"
          :aria-label="tr('删除任务')"
          :title="tr('删除任务')"
          :disabled="busy"
          @click="remove"
        >
          <Trash2 />
        </button>
      </div>
      <h2 :class="{ lengthy: t.title.length > 40 }">{{ t.title }}</h2>
    </div>
    <p v-if="t.archived" class="row muted"><Archive />{{ tr('已归档') }}</p>
    <p v-if="offline" class="muted" role="status">{{ tr('离线只读，联网后可继续处理任务。') }}</p>
    <p class="task-intro" v-if="t.description">{{ t.description }}</p>
    <div class="row facts">
      <span><UserRound />{{ tr('负责人') }}</span
      ><SingleSelect
        v-if="!offline && mine && t.state === 'todo'"
        :label="tr('负责人')"
        :disabled="busy"
        :model-value="t.assignee"
        :options="members"
        variant="plain"
        searchable
        @update:model-value="patch('assignee', $event)"
      /><ProfileLink v-else-if="t.assignee" :id="t.assignee" /><template v-else>{{
        tr('未分配')
      }}</template>
    </div>
    <div class="row facts">
      <span><CalendarDays />{{ tr('截止日期') }}</span>
      <DueDate
        v-if="!offline && mine && t.state === 'todo'"
        :disabled="busy"
        :model-value="t.due"
        @update:model-value="patch('due', $event)"
      />
      <template v-else>{{ t.due || tr('不限') }}</template>
    </div>
    <div class="row muted" v-if="!offline && undo">
      {{ tr('已更新') }}{{ undo.field === 'due' ? tr('截止日期') : tr('负责人')
      }}<button class="text" :disabled="busy" @click="patch(undo.field, undo.value, undo.version, true)">
        {{ tr('撤销') }}
      </button>
    </div>
    <section class="acceptance" v-if="t.acceptance">
      <h3><ListChecks />{{ tr('验收标准') }}</h3>
      <p>{{ t.acceptance }}</p>
    </section>
    <div v-if="t.origin?.discussion" class="row facts">
      <span><MessageSquareText />{{ tr('来源') }}</span>
      <button
        class="text shrink"
        :aria-label="tr('查看原消息')"
        :disabled="!messagesOnline"
        :title="messagesOnline ? tr('查看原消息') : tr('请联网后查看原消息')"
        @click="openDiscussion(t.origin.discussion)"
      >
        <span class="ellipsis">{{ t.origin.label }} · {{ who(t.origin.uid) }}</span
        ><ArrowUpRight />
      </button>
    </div>
    <div v-else-if="t.origin" class="row">
      <span>{{ tr('来源') }}</span><button
        class="text"
        v-if="t.origin.uid === uid && t.origin.thread"
        @click="
          router.push({ path: '/' + board!.project.id + '/pi', query: { thread: t.origin.thread } })
        "
      >
        {{ t.origin.label }}<ArrowUpRight /></button
      ><span v-else>{{ t.origin.label }}</span>
    </div>
    <template v-if="links(t.id).length || discussionReferences.length"
      ><h3>{{ tr('关联来源') }}</h3>
      <div class="row" v-for="item in discussionReferences" :key="item.kind + item.id">
        <button
          class="text shrink discussion-reference"
          :title="item.name ?? undefined"
          :disabled="!item.name"
          @click="openReference(router, item)"
        >
          <ReferenceLabel :item="item" /><ArrowUpRight v-if="item.name" />
        </button>
      </div>
      <div class="row" v-for="l in links(t.id)" :key="l.resource + l.source">
        <button class="text shrink" @click="$emit('jump', l)">
          <component :is="resource(l.resource)?.kind === 'doc' ? FileText : Shapes" /><span
            class="ellipsis"
            >{{ resource(l.resource)?.name }}</span
          ><ArrowUpRight />
        </button>
        <button
          v-if="!offline && !archived"
          class="icon push"
          :title="tr('解除关联')"
          :aria-label="tr('解除关联')"
          @click="unlink(l)"
        >
          <Unlink />
        </button>
      </div>
    </template>
    <p v-if="details?.events[0]?.action === 'return'" class="rejection">
      {{ tr('退回原因') }}　{{ details.events[0].reason }}
    </p>
    <textarea
      v-if="!offline && mine && t.state === 'review' && returning"
      v-model="reason"
      ref="reasonInput"
      maxlength="2000"
      :aria-label="tr('退回原因')"
      :placeholder="tr('退回原因')"
    ></textarea>
    <div class="row actions" v-if="!offline && permitted(t, uid, board!.project).length">
      <button
        v-for="a in permitted(t, uid, board!.project).filter((a) => !returning || a === 'return')"
        :key="a"
        :disabled="busy || (a === 'return' && returning && !reason.trim())"
        :class="a === 'return' ? 'outline' : 'primary'"
        @click="act(a)"
      >
        {{ a === 'return' && returning ? tr('退回任务') : actions[a] }}
      </button>
      <button v-if="returning" :disabled="busy" @click="returning = false">{{ tr('取消') }}</button>
    </div>
    <p v-if="error" class="error" role="alert">
      {{ error }} <button v-if="retry" @click="retry()">{{ tr('重试') }}</button>
    </p>
    <template v-if="(t.state === 'review' || t.state === 'done') && submission">
      <section v-if="submission.reason || documents.length" class="acceptance">
        <h3>
          {{ tr('交付 ·') }} {{ who(submission.actor)
          }}{{ submission.agentName ? ' · ' + submission.agentName : '' }}
        </h3>
        <p v-if="submission.reason">{{ submission.reason }}</p>
        <DeliveryLinks v-if="documents.length" :items="documents" />
      </section>
    </template>
    <TaskFiles :task="t.id" />
    <h3 class="discussion">
      {{ tr('评论') }}
      <span class="muted">{{ !details || details.partial ? t.comments : details.comments.length }}</span>
    </h3>
    <p v-if="details?.partial" class="muted">{{ tr('评论和活动记录尚未缓存，请联网查看。') }}</p>
    <div v-for="c in details?.comments" :key="c.id" class="comment">
      <div class="row">
        <ProfileLink :id="c.author" :agent="c.agentName ?? undefined" /><small
          >{{ dateTime(c.created) }}{{ c.edited ? tr(' · 已编辑') : '' }}</small
        >
        <template v-if="!offline && !archived && c.author === uid"
          ><button
            class="icon push"
            :title="tr('编辑评论')"
            :aria-label="tr('编辑评论')"
            @click="
              () => {
                editing = c.id
                edited = c.body
              }
            "
          >
            <Pencil /></button
          ><button
            class="icon"
            :title="tr('删除评论')"
            :aria-label="tr('删除评论')"
            @click="change(c.id, true)"
          >
            <Trash2 /></button
        ></template>
      </div>
      <template v-if="!offline && editing === c.id">
        <textarea v-model="edited" maxlength="4000"></textarea
        ><button @click="editing = 0">{{ tr('取消') }}</button
        ><button class="text" @click="change(c.id)">{{ tr('保存') }}</button></template
      >
      <p v-else>{{ c.body }}</p>
    </div>
    <form v-if="!offline && !archived" @submit.prevent="send" class="send">
      <textarea
        v-model="draft"
        :placeholder="tr('写下评论…')"
        :aria-label="tr('写下评论')"
        rows="1"
        maxlength="4000"
        @keydown.ctrl.enter.prevent="!$event.isComposing && send()"
        @keydown.meta.enter.prevent="!$event.isComposing && send()"
      ></textarea
      ><button
        class="icon"
        :aria-label="tr('发送评论')"
        :title="tr('发送评论 (Ctrl + Enter)')"
        :disabled="!draft.trim() || busy"
      >
        <Send />
      </button>
    </form>
    <details class="history" v-if="details?.events.length">
      <summary>{{ tr('活动记录 ·') }} {{ details.events.length }}</summary>
      <div class="event" v-for="e in details?.events" :key="e.version">
        <small>{{ dateTime(e.created) }}</small> {{ who(e.actor)
        }}{{ e.agentName ? ' · ' + e.agentName : '' }} · {{ events[e.action] }}
        <p v-if="e.action === 'handoff'">
          {{ who(e.previous_assignee ?? null) }} → {{ who(e.next_assignee ?? null) }}
        </p>
        <p v-if="e.reason">{{ e.reason }}</p>
        <DeliveryLinks v-if="e.artifacts?.length" :items="e.artifacts" />
      </div>
    </details>
  </div>
</template>
