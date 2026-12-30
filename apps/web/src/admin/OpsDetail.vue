<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  X,
  Check,
  Copy,
  Ban,
  UserCheck,
  Unplug,
  KeyRound,
  ShieldPlus,
  ShieldOff,
  Archive,
  ArchiveRestore,
  ArrowLeftRight,
  CircleX,
  FileKey2,
  ArrowUpRight,
  HardDrive,
  CircleCheck,
} from '@lucide/vue'
import {
  AgentIcon,
  BoardIcon,
  CanvasIcon,
  DocumentIcon,
  LibraryIcon,
  PeopleIcon,
  PulseIcon,
} from '../shared/productIcons'
import { agentScopes } from '../labels'
import { type AgentScope } from '@orbit/contracts'
import { user } from '../auth/session'
import { copyText } from '../shared/browser'
import { attempt } from '../shared/feedback'
import { useResource } from './useResource'
import { useAdmin, type Group } from './useAdmin'
import { count, ratio, duration, timestamp } from './format'
import {
  actions,
  grantPreset,
  grantStatus,
  operationName,
  recordName,
  userStatus,
  type Detail,
  type Action,
} from './operations'
import LoadState from './LoadState.vue'
import OpsAction from './OpsAction.vue'
import UserRelations from './UserRelations.vue'
import RecordMark from './RecordMark.vue'
import StorageSummary from '../shared/StorageSummary.vue'
import './details.css'

const props = defineProps<{ group: Group; id: number; ids: number[] }>()
const emit = defineEmits<{ updated: [] }>()
const { range, closeDetails, stepDetails, visit } = useAdmin()
const drawer = ref<HTMLDialogElement>()
const subject = {
  get users() {
    return tr('用户')
  },
  get projects() {
    return tr('项目')
  },
  get agents() {
    return tr('授权')
  },
}[props.group]
const title = tr('{0}详情', subject)
const pos = computed(() => props.ids.indexOf(props.id))
const previous = computed(() => props.ids[pos.value - 1])
const next = computed(() => props.ids[pos.value + 1])
const offset = ref(0)
const { data, error, loading, reload } = useResource<Detail>(
  () => '/admin/ops/' + props.group + '/' + props.id + '?range=' + range.value,
)
const action = ref<Action>()
const success = ref('')
const copied = ref(false)
let timer: number | undefined
const actionIcon = {
  disable: Ban,
  enable: UserCheck,
  invalidate: Unplug,
  reset: KeyRound,
  grant: ShieldPlus,
  revoke: ShieldOff,
  archive: Archive,
  restore: ArchiveRestore,
  transfer: ArrowLeftRight,
  cancel: CircleX,
  revokeGrant: FileKey2,
  storage: HardDrive,
}
async function copyId() {
  const id = props.id
  await copyText(String(id))
  if (props.id !== id) return
  copied.value = true
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    copied.value = false
  }, 1600)
}
watch(
  () => props.id,
  (id, prior) => {
    const oldIndex = props.ids.indexOf(prior)
    const newIndex = props.ids.indexOf(id)
    offset.value = Math.min(oldIndex, newIndex) < 0 ? 0 : Math.sign(newIndex - oldIndex)
    const control = document.activeElement
    if (control instanceof HTMLButtonElement && control.closest('.record-step'))
      void nextTick(() => {
        if (control.disabled && !action.value)
          drawer.value
            ?.querySelector<HTMLButtonElement>('.record-step button:enabled')
            ?.focus({ preventScroll: true })
      })
    action.value = undefined
    success.value = ''
    copied.value = false
    if (drawer.value) drawer.value.scrollTop = 0
  },
)
function step(id: number | undefined) {
  if (!id) return
  stepDetails(id)
}
function browse(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    step(event.key === 'ArrowLeft' ? previous.value : next.value)
  }
}
const allowed = computed<Action[]>(() => {
  const item = data.value
  if (!item) return []
  if ('admin' in item) {
    if (item.disabled) return ['enable']
    if (item.state !== 'active' || user.value.id === item.id) return []
    return ['invalidate', 'reset', item.admin ? 'revoke' : 'grant', 'disable']
  }
  if ('owner' in item) {
    const list: Action[] = [item.archived ? 'restore' : 'archive']
    if (item.pending) list.push('cancel')
    else if (
      !item.archived &&
      item.ownerUnavailable &&
      item.candidates.some((c) => c.id !== user.value.id && c.id !== item.owner)
    )
      list.push('transfer')
    return list
  }
  return item.status === 'active' ? ['revokeGrant'] : []
})
function chooseAction(item: Action) {
  success.value = ''
  action.value = item
}
function updated(message: string) {
  success.value = message
  action.value = undefined
  reload()
  emit('updated')
}
onMounted(() => {
  const el = drawer.value
  if (!el) return
  const from = document.activeElement?.closest('.directory-item, .ops-table tr')
  if (from) {
    const rect = from.getBoundingClientRect()
    const x = (rect.left + rect.width / 2) / innerWidth
    const y = (rect.top + rect.height / 2) / innerHeight
    el.style.setProperty(
      '--dialog-origin',
      Math.min(90, Math.max(10, x * 100)) + '% ' + Math.min(90, Math.max(10, y * 100)) + '%',
    )
  }
  el.showModal()
})
onBeforeUnmount(() => {
  clearTimeout(timer)
  drawer.value?.close()
})
</script>
<template>
  <dialog
    class="ops-drawer"
    ref="drawer"
    :aria-label="title"
    @cancel.prevent="closeDetails"
    @click.self="closeDetails"
  >
    <section class="record-view">
      <header class="record-head">
        <h2>{{ title }}</h2>
        <div
          v-if="pos >= 0 && ids.length > 1"
          class="record-step"
          role="group"
          :aria-label="tr('本页{0}', subject)"
          @keydown="browse"
        >
          <button
            class="icon"
            :aria-label="tr('上一个{0}', subject)"
            :title="tr('上一个{0}', subject)"
            :disabled="!previous"
            @click="step(previous)"
          >
            <ChevronLeft />
          </button>
          <span :title="tr('本页位置')" aria-live="polite">{{ pos + 1 }} / {{ ids.length }}</span>
          <button
            class="icon"
            :aria-label="tr('下一个{0}', subject)"
            :title="tr('下一个{0}', subject)"
            :disabled="!next"
            @click="step(next)"
          >
            <ChevronRight />
          </button>
        </div>
        <button
          class="icon"
          :aria-label="tr('关闭详情')"
          :title="tr('关闭详情')"
          autofocus
          @click="closeDetails"
        >
          <X />
        </button>
      </header>
      <LoadState :error="error" :loading="loading && !data" @retry="reload" />
      <div v-if="data" :key="id" class="record-layout" :style="{ '--record-direction': offset }">
        <div class="record-side">
          <div
            class="record-heading"
            :class="{ 'long-identity': Array.from(recordName(data)).length > 14 }"
          >
            <RecordMark :item="data" />
            <div class="record-id">
              <h3>{{ recordName(data) }}</h3>
              <button
                class="copy-id"
                @click="attempt(copyId)"
                :aria-label="tr('复制{0} ID', subject)"
                :title="tr('复制{0} ID', subject)"
              >
                <span v-if="copied" class="success" role="status">{{ tr('已复制') }}</span><span v-else
                  >ID {{ data.id }}</span
                >
                <Check v-if="copied" /><Copy v-else />
              </button>
            </div>
          </div>
          <div class="record-byline">
            <template v-if="'admin' in data">
              <span
                :class="['ops-status', data.disabled ? 'error' : data.online ? 'success' : 'muted']"
                >{{ userStatus(data) }}</span
              >
              <span>{{ data.admin ? tr('平台管理员') : tr('普通用户') }}</span>
              <span v-if="user.id === data.id">{{ tr('当前账号') }}</span>
            </template>
            <span v-else-if="'owner' in data" class="ops-status" :class="{ success: !data.archived }">{{
              data.archived ? tr('已归档') : tr('未归档')
            }}</span>
            <template v-else>
              <span class="ops-status" :class="{ success: data.status === 'active' }">{{
                grantStatus[data.status]
              }}</span>
              <span>{{ grantPreset[data.preset] }}</span>
            </template>
          </div>
          <div v-if="'admin' in data" class="record-account">
            <dl class="account-protection">
              <div>
                <dt>{{ tr('双重验证') }}</dt>
                <dd :class="{ success: data.mfa }">
                  <Check v-if="data.mfa" />{{ data.mfa ? tr('已启用') : tr('未启用') }}
                </dd>
              </div>
              <div>
                <dt>{{ tr('密码恢复码') }}</dt>
                <dd :class="{ success: data.recovery }">
                  <Check v-if="data.recovery" />{{ data.recovery ? tr('已领取') : tr('未领取') }}
                </dd>
              </div>
            </dl>
            <dl class="record-facts">
              <dt>{{ tr('最近登录') }}</dt>
              <dd>{{ timestamp(data.lastLogin) }}</dd>
              <dt>{{ tr('注册时间') }}</dt>
              <dd>{{ timestamp(data.registered) }}</dd>
              <template v-if="data.resetAt">
                <dt>{{ tr('发起重置') }}</dt>
                <dd>{{ timestamp(data.resetAt) }}</dd>
                <dt>{{ tr('重置进度') }}</dt>
                <dd>
                  {{
                    data.resetCompleted
                      ? tr('已完成')
                      : data.resetExpires && Date.parse(data.resetExpires) > Date.now()
                        ? tr('有效至 ') + timestamp(data.resetExpires)
                        : tr('已失效')
                  }}
                </dd>
              </template>
            </dl>
          </div>
          <dl v-else-if="'owner' in data" class="record-facts">
            <dt>{{ tr('当前所有者') }}</dt>
            <dd>{{ data.ownerName }}{{ data.ownerDisabled ? tr(' · 已停用') : '' }}</dd>
            <dt>{{ tr('创建者') }}</dt>
            <dd>{{ data.creatorName || tr('未记录') }}</dd>
            <dt>{{ tr('创建时间') }}</dt>
            <dd>{{ timestamp(data.created) }}</dd>
            <dt>{{ tr('最近活跃') }}</dt>
            <dd>{{ timestamp(data.lastActivity) }}</dd>
            <template v-if="data.archived"
              ><dt>{{ tr('归档时间') }}</dt>
              <dd>{{ timestamp(data.archived) }}</dd></template
            >
          </dl>
          <dl v-else class="record-facts">
            <dt>{{ tr('委托人') }}</dt>
            <dd>{{ data.userName }}</dd>
            <dt>{{ tr('项目') }}</dt>
            <dd>{{ data.projectName }}</dd>
            <dt>{{ tr('创建时间') }}</dt>
            <dd>{{ timestamp(data.created) }}</dd>
            <dt>{{ tr('到期时间') }}</dt>
            <dd>{{ timestamp(data.expires) }}</dd>
            <template v-if="data.revoked"
              ><dt>{{ tr('撤销时间') }}</dt>
              <dd>{{ timestamp(data.revoked) }}</dd></template
            >
            <dt>{{ tr('最近使用') }}</dt>
            <dd>{{ timestamp(data.lastUsed) }}</dd>
          </dl>
          <div v-if="allowed.length" class="record-actions">
            <h3>{{ group === 'users' ? tr('账号操作') : tr('{0}操作', subject) }}</h3>
            <button
              v-for="command in allowed"
              :key="command"
              :class="{ 'ops-danger': command === 'disable' || command === 'revokeGrant' }"
              :disabled="loading || (command === 'reset' && 'recovery' in data && !data.recovery)"
              @click="chooseAction(command)"
              aria-haspopup="dialog"
            >
              <component :is="actionIcon[command]" />
              {{ actions[command] }}
            </button>
            <p
              v-if="allowed.includes('reset') && 'recovery' in data && !data.recovery"
              class="detail-note"
            >
              {{ tr('用户尚未领取密码恢复码，需另行核验身份。') }}
            </p>
          </div>
          <p class="record-success success" role="status" v-if="success"><CircleCheck />{{ success }}</p>
        </div>
        <div class="record-content">
          <UserRelations v-if="'admin' in data" :item="data" />
          <template v-else-if="'owner' in data">
            <p class="detail-note" v-if="data.pending">
              {{ tr('待') }} {{ data.pending.candidateName }} {{ tr('接受')
              }}{{ data.pending.exceptional ? tr('异常') : '' }}{{ tr('交接，')
              }}{{ timestamp(data.pending.expires) }} {{ tr('到期。') }}
            </p>
            <section class="relation-section">
              <div class="section-heading">
                <h3>{{ tr('项目协作') }}</h3>
                <span class="member-total"
                  ><PeopleIcon />{{ count(data.members) }} {{ tr('位成员') }}</span
                >
              </div>
              <div class="record-task">
                <div class="section-heading">
                  <span><BoardIcon />{{ tr('已完成任务') }}</span>
                  <span v-if="data.tasks"
                    >{{ count(data.done) }} / {{ count(data.tasks)
                    }}<b>{{ ratio(data.done, data.tasks) }}</b></span
                  >
                  <span v-else>{{ tr('还没有任务') }}</span>
                </div>
                <progress
                  v-if="data.tasks"
                  :aria-label="tr('项目任务进度')"
                  :value="data.done"
                  :max="data.tasks"
                />
              </div>
              <dl class="record-metrics">
                <div>
                  <dt><DocumentIcon />{{ tr('文档') }}</dt>
                  <dd>{{ count(data.docs) }}</dd>
                </div>
                <div>
                  <dt><CanvasIcon />{{ tr('白板') }}</dt>
                  <dd>{{ count(data.canvases) }}</dd>
                </div>
                <div>
                  <dt><LibraryIcon />{{ tr('文件') }}</dt>
                  <dd>{{ count(data.files) }}</dd>
                </div>
              </dl>
            </section>
            <StorageSummary :stats="data.storage" :quota="data.quota">
              <button class="outline" :disabled="loading" @click="chooseAction('storage')">
                {{ tr('扩容存储') }}
              </button>
            </StorageSummary>
            <div class="relation-list">
              <button class="relation-link" @click="visit('agents', { project: id })">
                <AgentIcon />{{ tr('项目 Agent 授权') }}<ArrowUpRight class="push" />
              </button>
              <button class="relation-link" @click="visit('calls', { project: id })">
                <PulseIcon />{{ tr('项目 Pi 用量') }}<ArrowUpRight class="push" />
              </button>
            </div>
          </template>
          <template v-else>
            <section class="relation-section">
              <h3>{{ tr('授权范围') }}</h3>
              <ul class="scope-list">
                <li v-for="scope of data.scopes" :key="scope">
                  <Check />{{ agentScopes[scope as AgentScope] || scope }}
                </li>
              </ul>
            </section>
            <section class="relation-section">
              <h3>{{ tr('外部 API') }}</h3>
              <dl class="record-metrics api-metrics">
                <div>
                  <dt>{{ tr('请求数') }}</dt>
                  <dd>{{ count(data.requests) }}</dd>
                </div>
                <div>
                  <dt>{{ tr('失败率') }}</dt>
                  <dd :class="{ 'ops-danger': data.failed > 0 }">
                    {{ ratio(data.failed, data.requests) }}
                  </dd>
                </div>
                <div>
                  <dt>{{ tr('平均耗时') }}</dt>
                  <dd>{{ duration(data.duration) }}</dd>
                </div>
              </dl>
            </section>
            <section class="relation-section">
              <h3>{{ tr('近期异常') }}</h3>
              <div class="api-event" v-for="e of data.errors" :key="e.requestId">
                <span>{{ operationName(e.operation) }} · {{ e.status }} {{ e.code }}</span>
                <code>{{ e.operation }}</code>
                <span>{{ timestamp(e.created) }} · {{ duration(e.duration) }}</span>
                <code>{{ e.requestId }}</code>
              </div>
              <p class="empty-relation" v-if="!data.errors.length">{{ tr('暂无异常') }}</p>
            </section>
          </template>
        </div>
        <OpsAction
          v-if="action"
          :group="group"
          :action="action"
          :item="data"
          @close="action = undefined"
          @updated="updated"
        />
      </div>
    </section>
  </dialog>
</template>
