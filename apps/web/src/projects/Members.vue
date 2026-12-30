<script setup lang="ts">
import { tr, locale } from '../i18n'

import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useProfile } from '../auth/profile'
import { roles } from '../labels'
import { accountLabel, type Member } from '@orbit/contracts'
import { ChevronRight, Crown, Search, UserPlus, UserRound, X } from '@lucide/vue'
import { user } from '../auth/session'
import { board, project, live, online, refresh, mine, owner, archived } from './data'
import PersonMark from '../shared/PersonMark.vue'
import { ShieldIcon } from '../shared/productIcons'
import SingleSelect from '../shared/SingleSelect.vue'
import { api } from '../shared/api'
import { say } from '../shared/feedback'
import Invites from './settings/Invites.vue'
import MemberGroup from './settings/MemberGroup.vue'
import MemberMenu from './settings/MemberMenu.vue'
import Decision from './settings/Decision.vue'
import Departure from './settings/Departure.vue'
const router = useRouter()
const { openProfile } = useProfile()
const role = ref(''),
  query = ref(''),
  search = ref<HTMLInputElement>(),
  roster = ref<HTMLElement>(),
  target = ref<Member>(),
  departing = ref<number>(),
  invites = ref<InstanceType<typeof Invites>>()
const filters = computed(() => [
  { label: tr('所有角色'), value: '' },
  ...Object.entries(roles).map(([value, label]) => ({ value, label })),
  ...(board.value!.members.some((m) => m.disabled) ? [{ label: tr('已停用'), value: 'disabled' }] : []),
  ...(board.value!.project.manage && board.value!.former.length
    ? [{ label: tr('已离开'), value: 'former' }]
    : []),
])
const connected = computed(() => new Set(online.value))
const workload = computed(() => {
  const counts = new Map<number, number>()
  for (const item of board.value!.tasks) {
    if (item.assignee && item.state !== 'done')
      counts.set(item.assignee, (counts.get(item.assignee) || 0) + 1)
  }
  return counts
})
const term = computed(() => query.value.trim().toLowerCase())
const matches = (name: string) => name.toLowerCase().includes(term.value)
const sections = computed(() => {
  const management: Member[] = [],
    team: Member[] = [],
    disabled: Member[] = []
  for (const member of board.value!.members) {
    if (role.value && role.value !== member.role && !(role.value === 'disabled' && member.disabled))
      continue
    if (!matches('@' + member.name) && !matches(member.nickname)) continue
    if (member.disabled) disabled.push(member)
    else if (member.role === 'member') team.push(member)
    else management.push(member)
  }
  return [
    { label: tr('管理团队'), items: management },
    { label: tr('协作成员'), items: team },
    { label: tr('已停用'), items: disabled },
  ].filter((group) => group.items.length)
})
function clearSearch() {
  query.value = ''
  search.value?.focus()
}
function resetFilters() {
  role.value = ''
  clearSearch()
}
function day(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString(locale.value, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    : tr('未记录')
}
const former = computed(() =>
  role.value === 'former' && board.value!.project.manage
    ? board.value!.former.filter((m) => matches('@' + m.name))
    : [],
)
const promote = computed(() => target.value?.role === 'member')
async function change(proof: object) {
  if (!target.value) return
  const { id, version } = target.value
  await api(
    project.value + '/members/' + id + '/role',
    { role: promote.value ? 'admin' : 'member', version, ...proof },
    'PATCH',
  )
  await refresh()
  say(tr('成员权限已更新'))
}
async function reinvite(id: number) {
  if (!(await invites.value?.invite(id))) return
  role.value = ''
  query.value = ''
}
async function closeAction() {
  const id = target.value?.id ?? departing.value
  target.value = undefined
  departing.value = undefined
  await nextTick()
  // Moving to a different role can replace the card while its dialog is open.
  if (!roster.value || roster.value.contains(document.activeElement)) return
  const trigger = roster.value.querySelector<HTMLButtonElement>(
    '[data-member="' + id + '"] .options > button',
  )
  ;(trigger ?? search.value)?.focus()
}
watch(filters, (options) => {
  if (!options.some((option) => option.value === role.value)) role.value = ''
})
watch(
  () => board.value?.project.role,
  () => {
    role.value = ''
    target.value = undefined
    departing.value = undefined
  },
)
</script>
<template>
  <section class="members" ref="roster">
    <div class="member-toolbar">
      <div class="member-filters">
        <div class="field">
          <Search aria-hidden="true" />
          <input
            ref="search"
            type="search"
            :aria-label="tr('搜索成员')"
            :placeholder="tr('搜索成员')"
            autocomplete="off"
            :spellcheck="false"
            v-model="query"
          />
          <button
            type="button"
            class="icon"
            v-if="query"
            :aria-label="tr('清空搜索')"
            @click="clearSearch"
          >
            <X />
          </button>
        </div>
        <SingleSelect
          :label="tr('筛选角色')"
          :options="filters"
          v-model="role"
          variant="compact"
          align="end"
        />
      </div>
      <Invites v-if="mine" ref="invites" />
    </div>
    <div class="member-groups" v-if="sections.length">
      <MemberGroup
        v-for="group in sections"
        :key="group.label"
        :label="group.label"
        :items="group.items"
        :filter="role + ':' + term"
        v-slot="{ rows }"
      >
        <div class="member-grid">
          <section v-for="m in rows" :key="m.id" class="person" :data-member="m.id" :data-role="m.role">
            <div class="person-body">
              <button
                type="button"
                class="identity"
                :title="accountLabel(m)"
                :aria-label="tr('查看 ') + accountLabel(m) + tr(' 的主页')"
                :disabled="m.disabled"
                @click="openProfile(m.id)"
              >
                <PersonMark :id="m.id" />
                <span class="names">
                  <span class="person-name">
                    <b dir="auto">{{ m.nickname }}</b><small v-if="m.id === user.id">{{
                      tr('我')
                    }}</small>
                  </span>
                  <span class="username">@{{ m.name }}</span>
                </span>
              </button>
              <MemberMenu
                class="options"
                :person="m"
                v-if="
                  m.role !== 'owner' &&
                  (m.id === user.id || owner || (board!.project.manage && m.role === 'member'))
                "
                @role="target = m"
                @remove="departing = m.id"
              />
              <div class="responsibility">
                <span class="role">
                  <Crown v-if="m.role === 'owner'" /><ShieldIcon
                    v-else-if="m.role === 'admin'"
                  /><UserRound v-else />
                  {{ roles[m.role] }}
                </span>
                <span
                  class="status"
                  :class="{
                    connected: live && connected.has(m.id) && !m.disabled,
                    disabled: m.disabled,
                  }"
                >
                  {{
                    m.disabled
                      ? tr('已停用')
                      : !live
                        ? tr('状态未知')
                        : connected.has(m.id)
                          ? tr('在线')
                          : tr('离线')
                  }}
                </span>
              </div>
              <span class="joined">{{
                m.joined ? day(m.joined) + tr(' 加入') : tr('加入时间未记录')
              }}</span>
              <button
                class="total"
                :class="{ assigned: workload.has(m.id) }"
                :aria-label="m.name + tr(' 的未完成任务 ') + (workload.get(m.id) ?? 0) + tr(' 项')"
                @click="
                  router.push({
                    name: 'board',
                    params: { p: board!.project.id },
                    query: { member: m.id },
                  })
                "
              >
                {{ workload.get(m.id) ?? 0 }} {{ tr('项未完成') }} <ChevronRight />
              </button>
            </div>
          </section>
        </div>
      </MemberGroup>
    </div>
    <MemberGroup
      v-else-if="former.length"
      :label="tr('已离开')"
      :items="former"
      :filter="term"
      v-slot="{ rows }"
    >
      <div class="member-grid">
        <section v-for="f in rows" :key="f.id" class="former">
          <PersonMark :id="f.id" />
          <div class="names">
            <b>@{{ f.name }}</b
            ><small>{{ day(f.left_at) }} {{ tr('离开') }}</small>
          </div>
          <button v-if="!archived" class="outline" @click="reinvite(f.id)">
            <UserPlus />{{ tr('重新邀请') }}
          </button>
        </section>
      </div>
    </MemberGroup>
    <div v-else class="member-empty">
      <p role="status">{{ tr('未找到成员') }}</p>
      <button class="text" @click="resetFilters">{{ tr('清除筛选') }}</button>
    </div>
  </section>
  <Decision
    v-if="target && owner"
    :title="promote ? tr('设为项目管理员') : tr('收回管理权')"
    :subject="accountLabel(target) + ' · ' + board!.project.name"
    :impact="
      promote
        ? tr('可管理普通成员、验收任务、管理项目文件与 Pi 配置。已签发的 Agent 授权范围保持不变。')
        : tr('将保留普通成员身份。未完成的配置测试会停止，签发的邀请及超出权限的授权范围将失效。')
    "
    :action="promote ? tr('确认任命') : tr('收回管理权')"
    :danger="!promote"
    :commit="change"
    @close="closeAction"
    @conflict="refresh()"
  />
  <Departure v-if="departing" :target="departing" @close="closeAction" />
</template>
<style scoped src="./settings/memberCards.css"></style>
