<script setup lang="ts">
import { tr } from '../../i18n'

import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ChevronDown, Plus, RefreshCw } from '@lucide/vue'
import type { AgentGrant } from '@orbit/contracts'
import { api, HttpError } from '../../shared/api'
import { errorMessage, say } from '../../shared/feedback'
import { me } from '../../auth/session'
import Dialog from '../../shared/Dialog.vue'
import { board } from '../data'
import AccessGuide from './AccessGuide.vue'
import GrantScopes from './GrantScopes.vue'
import IssueGrant from './IssueGrant.vue'
import IssuedToken from './IssuedToken.vue'
import { roles, time, publicGrant, type Operation, type Receipt, type IssueOptions } from './access'
import './agents.css'

const props = defineProps<{ project: number }>()
type Access = { grants: AgentGrant[]; manage: boolean; archived: boolean }
const access = shallowRef<Access>()
const operation = shallowRef<Operation>()
const issued = shallowRef<Receipt>()
const guide = ref<InstanceType<typeof AccessGuide>>()
const base = computed(() => '/projects/' + props.project + '/agents')
const current = computed(() => board.value?.project)
const readOnly = computed(() => !!current.value?.archived || !!access.value?.archived)
const manage = computed(() => !!access.value?.manage && !!current.value?.manage)
const busy = ref(false)
const now = ref(Date.now())
const loading = ref(false)
const error = ref('')
const failed = ref('')
let request: AbortController | undefined
let timer: number | undefined
let generation = 0
const status = (item: AgentGrant) =>
  item.revoked ? tr('已撤销') : Date.parse(item.expires) <= now.value ? tr('已到期') : tr('有效')
async function load() {
  if (!me.value || current.value?.id !== props.project) return
  request?.abort()
  const abort = new AbortController()
  request = abort
  loading.value = true
  error.value = ''
  try {
    const response = await api<Access>(base.value, undefined, 'GET', abort.signal)
    if (abort.signal.aborted) return
    access.value = { ...response, grants: response.grants.map(publicGrant) }
    now.value = Date.now()
    const stale = (prior: AgentGrant) =>
      !response.grants.some(
        (item) => item.id === prior.id && item.hint === prior.hint && status(item) === tr('有效'),
      )
    if (issued.value && stale(issued.value.grant)) issued.value = undefined
    const action = operation.value
    if (action && action.type !== 'create' && !busy.value && stale(action.grant)) {
      operation.value = undefined
      say(tr('授权状态已变化，请重新查看。'))
    }
  } catch (e) {
    if (abort.signal.aborted) return
    if (e instanceof HttpError && [401, 403, 404].includes(e.status)) clear()
    error.value = errorMessage(e)
  } finally {
    if (!abort.signal.aborted) loading.value = false
  }
}
function clear() {
  generation++
  request?.abort()
  operation.value = undefined
  issued.value = undefined
  access.value = undefined
  error.value = ''
  failed.value = ''
  busy.value = false
  loading.value = false
}
watch(
  [() => props.project, () => current.value?.id, () => me.value?.user.id],
  () => {
    clear()
    void load()
  },
  { immediate: true },
)
watch([() => current.value?.manage, () => current.value?.archived], () => {
  if (current.value?.archived && operation.value?.type !== 'revoke') operation.value = undefined
  void load()
})
async function issue(options: IssueOptions) {
  const action = operation.value
  if (!action || busy.value) return
  const ticket = generation
  busy.value = true
  try {
    const path = action.type === 'rotate' ? '/' + action.grant.id + '/rotate' : ''
    const receipt = await api<Receipt>(base.value + path, options)
    if (ticket !== generation) return
    issued.value = { ...receipt, grant: publicGrant(receipt.grant) }
    operation.value = undefined
    void load()
  } finally {
    if (ticket === generation) busy.value = false
  }
}
async function revoke(item: AgentGrant) {
  if (busy.value) return
  const ticket = generation
  busy.value = true
  failed.value = ''
  try {
    await api(base.value + '/' + item.id + '/revoke', {})
    if (ticket !== generation) return
    operation.value = undefined
    say(tr('授权已撤销'))
    void load()
  } catch (e) {
    if (ticket === generation) failed.value = errorMessage(e)
  } finally {
    if (ticket === generation) busy.value = false
  }
}
function begin(next: Operation) {
  failed.value = ''
  operation.value = next
}
function done(help: boolean) {
  issued.value = undefined
  if (help) nextTick(() => guide.value?.show())
}
function resume() {
  if (!document.hidden && !busy.value) void load()
}
onMounted(() => {
  window.addEventListener('pagehide', clear)
  window.addEventListener('pageshow', resume)
  document.addEventListener('visibilitychange', resume)
  timer = window.setInterval(resume, 60000)
})
onBeforeUnmount(() => {
  window.clearInterval(timer)
  window.removeEventListener('pagehide', clear)
  window.removeEventListener('pageshow', resume)
  document.removeEventListener('visibilitychange', resume)
  clear()
})
</script>
<template>
  <div class="agent-access">
    <div class="agent-actions">
      <strong>{{ tr('我的授权') }}</strong>
      <button
        class="push icon"
        :title="tr('刷新授权')"
        :aria-label="tr('刷新授权')"
        :disabled="loading || busy"
        @click="load"
      >
        <RefreshCw :class="{ spinner: loading }" />
      </button>
      <button v-if="access && !readOnly" class="primary" @click="begin({ type: 'create' })">
        <Plus />{{ tr('创建授权') }}
      </button>
    </div>
    <p v-if="readOnly" class="agent-impact">{{ tr('项目已归档，仅可撤销授权。') }}</p>
    <div v-if="error" role="alert" class="row error">
      {{ error }}<button @click="load">{{ tr('重试') }}</button>
    </div>
    <p v-if="loading && !access" class="agent-blank" role="status">{{ tr('正在获取授权…') }}</p>
    <template v-if="access">
      <p v-if="!access.grants.length" class="agent-blank">{{ tr('尚无授权') }}</p>
      <details v-for="item in access.grants" :key="item.id" class="agent-grant">
        <summary :aria-label="tr('查看授权 ') + item.name">
          <span class="agent-name">{{ item.name }}</span>
          <span class="agent-state" :class="{ success: status(item) === tr('有效') }">{{
            status(item)
          }}</span>
          <span class="agent-meta">{{ roles[item.preset] }} · #{{ item.id }}</span>
          <span class="agent-meta">{{ tr('到期') }} {{ time(item.expires) }}</span>
          <span class="agent-meta">{{
            item.lastUsed ? tr('最近使用 ') + time(item.lastUsed) : tr('尚未使用')
          }}</span>
          <ChevronDown />
        </summary>
        <div class="agent-content">
          <GrantScopes
            :scopes="readOnly ? item.scopes.filter((scope) => scope.endsWith(':read')) : item.scopes"
          />
          <dl class="agent-identity">
            <dt>{{ tr('授权标识') }}</dt>
            <dd>{{ item.hint }}</dd>
            <dt>{{ tr('创建时间') }}</dt>
            <dd>{{ time(item.created) }}</dd>
            <template v-if="item.rotated"
              ><dt>{{ tr('上次轮换') }}</dt>
              <dd>{{ time(item.rotated) }}</dd></template
            >
            <template v-if="item.revoked"
              ><dt>{{ tr('撤销时间') }}</dt>
              <dd>{{ time(item.revoked) }}</dd></template
            >
          </dl>
          <div class="row" v-if="status(item) === tr('有效')">
            <button class="outline" v-if="!readOnly" @click="begin({ type: 'rotate', grant: item })">
              {{ tr('轮换令牌') }}
            </button>
            <button class="decision-button" @click="begin({ type: 'revoke', grant: item })">
              {{ tr('撤销授权') }}
            </button>
          </div>
        </div>
      </details>
    </template>
    <AccessGuide ref="guide" :project="project" />
    <Dialog
      v-if="operation?.type === 'revoke'"
      :title="tr('撤销授权')"
      class="agent-dialog"
      @close="!busy && (operation = undefined)"
    >
      <p class="decision-subject">{{ operation.grant.name }} · #{{ operation.grant.id }}</p>
      <p class="agent-impact">
        {{ tr('这份授权将立即失效，其他 Agent 不受影响。已下载的副本无法收回。') }}
      </p>
      <p v-if="failed" class="error" role="alert">{{ failed }}</p>
      <footer>
        <button :disabled="busy" @click="operation = undefined">{{ tr('取消') }}</button>
        <button :disabled="busy" class="decision-button" @click="revoke(operation.grant)">
          {{ tr('确认撤销') }}
        </button>
      </footer>
    </Dialog>
    <IssueGrant
      v-else-if="operation && current"
      :operation="operation"
      :project-name="current.name"
      :manage="manage"
      :submit="issue"
      @close="operation = undefined"
      @conflict="load"
    />
    <IssuedToken v-if="issued" :issued="issued" @done="done" />
  </div>
</template>
