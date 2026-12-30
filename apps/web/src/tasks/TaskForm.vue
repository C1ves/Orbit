<script setup lang="ts">
import { tr } from '../i18n'

import { randomUUID } from '../shared/browser'
import { accountLabel, displayName, type SpaceMessage } from '@orbit/contracts'
import { ref, computed, onBeforeUnmount } from 'vue'
import { ChevronRight, MessageSquareText } from '@lucide/vue'
import { board, mine, write, archived } from '../projects/data'
import { me, user } from '../auth/session'
import { openTask, type TaskFormInput } from '../projects/panels'
import { errorMessage, say, offer, dateTime } from '../shared/feedback'
import { messagesOnline } from '../messages/inbox'
import { visibleMessage } from '../messages/room'
import ReferenceLabel from '../messages/ReferenceLabel.vue'
import DueDate from './DueDate.vue'
import Dialog from '../shared/Dialog.vue'
import SingleSelect from '../shared/SingleSelect.vue'
const props = defineProps<{ form: TaskFormInput }>()
const emit = defineEmits<{ close: [] }>()
const { edit: t, source: s, discussion } = props.form
function suggestedTitle(message: SpaceMessage) {
  const line = message.body.trim().split(/[\r\n]/, 1)[0]
  if (line) return line.slice(0, 180).replace(/[\uD800-\uDBFF]$/, '')
  // Do not copy a restricted filename into the title visible to task-only Agents.
  return message.refs.every((item) => item.kind === 'task') ? tr('跟进关联任务') : tr('整理项目资料')
}
const title = ref(
    t?.title ||
      (discussion && suggestedTitle(discussion)) ||
      s?.text
        .trim()
        .replace(/^[-*] \[\s?\]\s*/, '')
        .slice(0, 180) ||
      '',
  ),
  description = ref(t?.description || discussion?.body || ''),
  acceptance = ref(t?.acceptance)
const due = ref(t?.due ?? null),
  assignee = ref(t ? t.assignee : user.value.id),
  existing = ref(0),
  choosing = ref(!!props.form.choose),
  find = ref('')
const options = computed(() =>
  board.value!.tasks.filter((t) =>
    ('#' + t.num + ' ' + t.title).toLowerCase().includes(find.value.trim().toLowerCase()),
  ),
)
const members = computed(() => [
  { value: null, label: tr('未分配') },
  ...board
    .value!.members.filter((m) => !m.disabled && (mine.value || m.id === user.value.id))
    .map((m) => ({ value: m.id, label: accountLabel(m) })),
])
function pick(id?: number) {
  if (id && !busy.value) {
    existing.value = id
    void submit()
  }
}
const busy = ref(false),
  error = ref(''),
  key = randomUUID()
const descriptionField = ref<HTMLTextAreaElement>()
const version = ref(discussion?.version)
const scope = board.value!.project
const account = user.value.id
let closed = false
onBeforeUnmount(() => {
  closed = true
})
function stillHere() {
  const now = board.value?.project
  return (
    !closed &&
    me.value?.user.id === account &&
    now?.id === scope.id &&
    now.access_epoch === scope.access_epoch &&
    now.epoch === scope.epoch
  )
}
const source = computed(() => {
  if (!discussion || !stillHere() || discussion.project !== scope.id) return
  return visibleMessage(scope.id, discussion.id)
})
const changed = computed(() => !!source.value && version.value !== source.value.version)
const unavailable = computed(() => {
  if (!discussion) return ''
  if (!messagesOnline.value) return tr('请联网后转为任务')
  if (!source.value) return tr('原消息已不可用，请返回项目交流核对')
  if (source.value.withdrawn) return tr('消息已撤回，无法转为任务')
  if (source.value.task) return tr('这条消息已转为任务 #') + source.value.task.num
  if (archived.value) return tr('项目已归档，无法转为任务')
  if (source.value.refs.some((ref) => !ref.name)) return tr('引用的资料已不可用，请先核对原消息')
  return ''
})
function loadRevision() {
  if (!source.value || unavailable.value) return
  title.value = suggestedTitle(source.value)
  description.value = source.value.body
  version.value = source.value.version
  error.value = ''
}
function viewExisting() {
  const id = source.value?.task?.id
  if (!id || busy.value || !stillHere()) return
  emit('close')
  openTask(id)
}
function finishTitle(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (discussion) return descriptionField.value?.focus()
  if (!event.repeat && title.value.trim())
    (event.currentTarget as HTMLTextAreaElement).form?.requestSubmit()
}
async function submit() {
  if (busy.value || !stillHere() || (!existing.value && !title.value.trim())) return
  if (discussion && (changed.value || unavailable.value)) return
  busy.value = true
  error.value = ''
  try {
    const link = s ? { resource: s.resource, source: s.source, text: s.text } : undefined
    const body = {
      title: title.value.trim(),
      description: description.value,
      acceptance: acceptance.value,
      assignee: assignee.value,
      due: due.value,
    }
    const res = existing.value
      ? await write('/tasks/' + existing.value + '/links', link)
      : t
        ? await write('/tasks/' + t.id, { ...body, version: t.version }, 'PATCH')
        : await write('/tasks', {
            ...body,
            link,
            key,
            discussion: discussion ? { id: discussion.id, version: version.value } : undefined,
          })
    if (!stillHere()) return
    emit('close')
    if (existing.value && link) {
      const target = existing.value
      offer(tr('已关联任务'), async () => {
        await write('/tasks/' + target + '/links', { ...link, strict: true }, 'DELETE')
      })
      return
    }
    openTask(res.id)
    if (res.reused) say(discussion ? tr('已打开其他成员创建的任务') : tr('此来源已关联任务'))
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
    existing.value = 0
  }
}
</script>
<template>
  <Dialog
    :title="t ? tr('编辑任务') : s ? tr('关联任务') : discussion ? tr('从消息创建任务') : tr('新建任务')"
    @close="emit('close')"
  >
    <form class="task-form" @submit.prevent="!discussion && !choosing && submit()">
      <p v-if="unavailable" role="status" class="muted">{{ unavailable }}</p>
      <template v-else-if="source">
        <div class="discussion-source">
          <span><MessageSquareText />{{ tr('项目交流') }}</span>
          <span class="ellipsis" :title="accountLabel(source.author)">{{
            displayName(source.author)
          }}</span>
          <time :datetime="source.created">{{ dateTime(source.created) }}</time>
        </div>
        <div v-if="changed" class="source-change" role="status">
          {{ tr('消息已编辑，载入新内容会替换任务名称和描述。') }}
          <button class="text" type="button" :disabled="busy" @click="loadRevision">
            {{ tr('载入新内容') }}
          </button>
        </div>
      </template>
      <button v-if="s" type="button" class="text" @click="choosing = !choosing">
        {{ choosing ? tr('新建任务') : tr('关联已有任务') }}
      </button>
      <template v-if="choosing"
        ><input
          type="search"
          :placeholder="tr('搜索任务')"
          :aria-label="tr('搜索任务')"
          v-model="find"
          @keydown.enter.prevent="!$event.isComposing && pick(options[0]?.id)"
        />
        <div class="pick-list">
          <p v-if="!options.length" class="muted" role="status">{{ tr('无匹配任务') }}</p>
          <button
            v-for="item in options"
            type="button"
            :disabled="busy"
            @click="pick(item.id)"
            :key="item.id"
          >
            <small>#{{ item.num }}</small
            >{{ item.title }}
          </button>
        </div></template
      >
      <template v-else-if="!unavailable">
        <label class="task-name">
          {{ tr('任务名称') }}
          <textarea
            v-model="title"
            rows="1"
            maxlength="180"
            :placeholder="discussion ? tr('填写需要完成的事') : undefined"
            autofocus
            required
            @keydown.enter="finishTitle"
          ></textarea>
        </label>
        <label class="task-writing"
          >{{ tr('描述')
          }}<textarea ref="descriptionField" v-model="description" rows="3" maxlength="8000"></textarea>
        </label>
        <label v-if="t?.acceptance" class="task-writing"
          >{{ tr('验收标准') }}<textarea v-model="acceptance" maxlength="4000" rows="2"></textarea>
        </label>
        <div class="task-fields">
          <div class="task-owner">
            {{ tr('负责人')
            }}<SingleSelect :label="tr('负责人')" v-model="assignee" :options="members" searchable />
          </div>
          <div class="task-owner">{{ tr('截止日期') }}<DueDate v-model="due" :disabled="busy" /></div>
        </div>
        <details
          v-if="source?.refs.length && !changed"
          class="discussion-materials"
          :open="source.refs.length <= 3"
        >
          <summary>
            <span><ChevronRight />{{ tr('关联资料（') }}{{ source.refs.length }}）</span>
            <small v-if="source.refs.some((item) => item.kind === 'file')">{{
              tr('保留创建任务时的文件版本')
            }}</small>
          </summary>
          <div>
            <ReferenceLabel
              v-for="item in source.refs"
              :key="item.kind + item.id"
              :item="item"
              :title="item.name ?? undefined"
            />
          </div>
        </details>
      </template>
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <footer v-if="!choosing">
        <button type="button" @click="emit('close')">{{ tr('取消') }}</button>
        <button
          v-if="source?.task && messagesOnline"
          type="button"
          class="primary"
          :disabled="busy"
          @click="viewExisting"
        >
          {{ tr('查看已有任务') }}
        </button>
        <button
          v-else-if="discussion"
          type="button"
          class="primary"
          :disabled="busy || !title.trim() || !!unavailable || changed"
          @click="submit"
        >
          {{ busy ? tr('创建中…') : tr('确认创建') }}
        </button>
        <button v-else class="primary" :disabled="busy || !title.trim()">
          {{ t ? tr('保存修改') : tr('创建任务') }}
        </button>
      </footer>
    </form>
  </Dialog>
</template>
