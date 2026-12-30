<script setup lang="ts">
import { tr } from '../../i18n'

import { accountLabel } from '@orbit/contracts'
import { computed, ref } from 'vue'
import { ArchiveRestore, ArrowRightLeft, LogOut } from '@lucide/vue'
import { BinIcon, ArchiveIcon } from '../../shared/productIcons'
import { useRouter } from 'vue-router'
import { me, user } from '../../auth/session'
import { connected } from '../../desktop/status'
import ProjectDecision from '../ProjectDecision.vue'
import { api } from '../../shared/api'
import { dateTime, say } from '../../shared/feedback'
import { board, owner, archived, project, refresh, who, identityOf, movingToTrash } from '../data'
import SingleSelect from '../../shared/SingleSelect.vue'
import Departure from './Departure.vue'
import Decision from './Decision.vue'
const candidate = ref<number | null>(null),
  leaving = ref(false)
const value = computed(() => board.value!.project)
const router = useRouter()
const removing = ref<{ project: typeof value.value; members: number }>()
function refreshRemoval() {
  removing.value = undefined
  void refresh()
}
async function trashed() {
  if (!me.value || !removing.value) return
  const id = removing.value.project.id
  removing.value = undefined
  try {
    me.value = { ...me.value, projects: me.value.projects.filter((p) => p.id !== id) }
    await router.replace('/')
    say(tr('项目已移入回收站，可在我的项目中恢复'))
  } finally {
    if (movingToTrash.value === id) movingToTrash.value = undefined
  }
}
const people = computed(() => [
  { label: tr('选择接任人'), value: null },
  ...board
    .value!.members.filter((u) => u.id !== user.value.id && !u.disabled)
    .map((u) => ({ label: accountLabel(u), value: u.id })),
])
const transfer = computed(() => board.value!.transfer)
const decisions = {
  archive: [
    '归档项目',
    '成员仍可查看内容。邀请和待交接失效，项目编辑、Pi 调用与 Agent 写入将停止。',
    '确认归档',
  ],
  restore: [
    '恢复项目',
    '恢复协作。归档期间已离开成员的未完成任务退回待分配，已撤销的授权和邀请不会恢复。',
    '确认恢复',
  ],
  transfer: [
    '移交所有权',
    '接任人确认后，你将成为普通成员，并失去项目管理权限。邀请与超出权限的 Agent 授权同时失效。',
    '发起交接',
  ],
  cancel: ['取消交接', '现有所有权保持不变。', '取消交接'],
  accept: [
    '接任所有者',
    '你将负责本项目。原所有者回到普通成员，现有任务和其他管理员保持不变。',
    '确认接任',
  ],
  decline: ['拒绝接任', '本次交接将结束，现所有者保持不变。', '拒绝接任'],
} as const
type Action = keyof typeof decisions
const pending = ref<{
  action: Action
  version: number
  candidate?: number
  transfer?: number
  subject: string
}>()
function request(action: Action) {
  const uid = action === 'transfer' ? candidate.value : transfer.value?.candidate
  pending.value = {
    action,
    subject: value.value.name + (uid ? ' · ' + identityOf(uid) : ''),
    version: value.value.version,
    candidate: action === 'transfer' ? candidate.value! : undefined,
    transfer: transfer.value?.id,
  }
}
async function commit(proof: object) {
  const { action, version, candidate, transfer } = pending.value!
  await api(project.value + '/' + action, { version, candidate, transfer, ...proof })
  await refresh()
  say(
    action === 'transfer'
      ? tr('已发送接任邀请')
      : action === 'accept'
        ? tr('已接任项目')
        : action === 'archive'
          ? tr('项目已归档')
          : action === 'restore'
            ? tr('已恢复项目')
            : tr('交接已结束'),
  )
}
</script>
<template>
  <section class="lifecycle">
    <div class="lifecycle-line" v-if="transfer">
      <div>
        <strong>{{ transfer.exceptional ? tr('平台发起的异常交接') : tr('等待确认接任') }}</strong>
        <p>
          {{ identityOf(transfer.owner) }} → {{ identityOf(transfer.candidate) }} ·
          {{ dateTime(transfer.expires) }} {{ tr('截止') }}
        </p>
      </div>
      <div v-if="transfer.candidate === user.id" class="row">
        <button @click="request('decline')">{{ tr('拒绝') }}</button><button
          class="primary"
          @click="request('accept')"
        >
          {{ tr('接任所有者') }}
        </button>
      </div>
      <button v-if="owner" @click="request('cancel')">{{ tr('取消交接') }}</button>
    </div>
    <template v-if="owner">
      <div class="lifecycle-line" v-if="!archived && !transfer">
        <div>
          <strong>{{ tr('项目所有者') }}</strong>
          <p>{{ who(value.owner) }}</p>
        </div>
        <div class="row transfer">
          <SingleSelect :label="tr('选择接任人')" v-model="candidate" :options="people" searchable />
          <button class="outline" :disabled="!candidate || !connected" @click="request('transfer')">
            <ArrowRightLeft />{{ tr('移交') }}
          </button>
        </div>
      </div>
      <div class="lifecycle-line">
        <div>
          <strong>{{ tr('项目状态') }}</strong>
          <p>
            {{
              archived
                ? tr('已归档 · 成员可以查看，恢复后可继续协作。')
                : tr('协作中 · 归档后成员仍可查看项目。')
            }}
          </p>
        </div>
        <button class="outline" v-if="archived" :disabled="!connected" @click="request('restore')">
          <ArchiveRestore />{{ tr('恢复项目') }}
        </button>
        <button class="outline" v-else :disabled="!connected" @click="request('archive')">
          <ArchiveIcon />{{ tr('归档项目') }}
        </button>
      </div>
      <div class="lifecycle-line lifecycle-remove">
        <div>
          <strong>{{ tr('移入回收站') }}</strong>
          <p>{{ tr('所有成员将失去访问权。项目会一直保留，直到你确认永久删除。') }}</p>
        </div>
        <button
          class="outline danger"
          :disabled="!connected"
          @click="removing = { project: value, members: board!.members.length }"
        >
          <BinIcon />{{ tr('删除项目') }}
        </button>
      </div>
    </template>
    <div class="lifecycle-line" v-else>
      <div>
        <strong>{{ tr('我的成员身份') }}</strong>
        <p>{{ user.name }}</p>
      </div>
      <button class="danger" @click="leaving = true"><LogOut />{{ tr('退出项目') }}</button>
    </div>
  </section>
  <ProjectDecision
    v-if="removing"
    mode="trash"
    :target="removing.project"
    :members="removing.members"
    @close="removing = undefined"
    @refresh="refreshRemoval"
    @done="trashed"
  />
  <Decision
    v-if="pending"
    :title="tr(decisions[pending.action][0])"
    :subject="pending.subject"
    :impact="tr(decisions[pending.action][1])"
    :action="tr(decisions[pending.action][2])"
    :danger="pending.action === 'archive' || pending.action === 'decline'"
    :commit="commit"
    @close="pending = undefined"
    @conflict="refresh()"
  />
  <Departure v-if="leaving" :target="user.id" @close="leaving = false" />
</template>
<style scoped>
.lifecycle {
  display: grid;
  gap: var(--s4);
  max-width: 880px;
}
.lifecycle-line {
  padding: var(--s5) var(--s6);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s4);
  flex-wrap: wrap;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--r3);
  box-shadow: var(--card-shadow);
  background: var(--surface);
}
.lifecycle-line strong {
  font-weight: var(--strong);
}
.lifecycle-line p {
  margin-top: var(--s1);
  color: var(--sub);
  font-size: var(--body);
}
.lifecycle-line > div:first-child {
  flex: 1 1 240px;
}
.lifecycle-remove {
  margin-top: var(--s2);
  border-color: color-mix(in srgb, var(--red) 22%, var(--line));
  box-shadow: none;
}
.lifecycle-line .danger {
  color: var(--red);
  border-color: color-mix(in srgb, var(--red) 28%, var(--line));
}
.lifecycle-line .danger:enabled:hover {
  background: color-mix(in srgb, var(--red) 8%, var(--surface));
}
.lifecycle-line > div {
  overflow-wrap: anywhere;
  min-width: 0;
}
.lifecycle-line .transfer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  width: min(100%, 340px);
}
.lifecycle-line button {
  box-shadow: var(--hairline), var(--card-shadow);
}
@container section (max-width:520px) {
  .lifecycle-line {
    padding: var(--s4);
  }
  .lifecycle-line .transfer {
    width: 100%;
  }
}
</style>
