<script setup lang="ts">
import { tr } from '../../i18n'

import { accountLabel } from '@orbit/contracts'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { states } from '../../labels'
import { type State } from '@orbit/contracts'
import { me, user } from '../../auth/session'
import { api } from '../../shared/api'
import { errorMessage, say } from '../../shared/feedback'
import SingleSelect from '../../shared/SingleSelect.vue'
import Decision from './Decision.vue'
import { board, archived, project, refresh, identityOf } from '../data'
const props = defineProps<{ target: number }>()
const emit = defineEmits<{ close: [] }>()
type Preview = {
  tasks: { id: number; version: number; num: number; title: string; state: State }[]
  target: { name: string; version: number }
  projectVersion: number
  archived: boolean
}
const base = project.value + '/members/' + props.target
const data = ref<Preview>(),
  self = props.target === user.value.id,
  router = useRouter()
const recipient = ref<number | null>(null),
  unassign = ref<number[]>([]),
  error = ref('')
const options = computed(() => [
  { label: tr('全部退回待分配'), value: null },
  ...board
    .value!.members.filter((u) => !u.disabled && u.id !== props.target)
    .map((u) => ({ label: accountLabel(u), value: u.id })),
])
const groups = computed(() =>
  Object.entries(states)
    .map(([state, title]) => ({
      title,
      tasks: data.value?.tasks.filter((t) => t.state === state) || [],
    }))
    .filter((g) => g.tasks.length),
)
const count = computed(
  () =>
    data.value?.tasks.filter(
      (t) => t.state === 'review' && (!recipient.value || unassign.value.includes(t.id)),
    ).length || 0,
)
const impact = computed(() => {
  const personal = self ? tr('你') : data.value?.target.name || tr('该成员')
  const pending = data.value?.tasks.length
    ? archived.value
      ? tr('恢复项目时，未完成任务将退回待分配。')
      : count.value
        ? count.value + tr(' 项待验收将撤回，保留提交记录和附件。')
        : ''
    : ''
  return pending + personal + tr('将失去本项目访问权，个人 Agent 授权与邀请失效。成果和署名保留。')
})
async function load() {
  data.value = undefined
  error.value = ''
  unassign.value = []
  recipient.value = null
  try {
    data.value = await api(base + '/handoff')
  } catch (e) {
    error.value = errorMessage(e)
  }
}
async function commit(proof: object) {
  if (!data.value) throw Error(tr('请刷新后重试'))
  const { tasks, target, projectVersion } = data.value
  await api(self ? project.value + '/leave' : base + '/remove', {
    version: target.version,
    projectVersion,
    tasks: tasks.map(({ id, version }) => ({ id, version })),
    recipient: recipient.value,
    unassign: recipient.value ? unassign.value : [],
    ...proof,
  })
  if (self) {
    me.value = await api('/me')
    await router.replace('/')
    say(tr('已退出项目'))
  } else {
    await refresh()
    say(tr('已移除成员'))
  }
}
onMounted(load)
</script>
<template>
  <Decision
    :title="self ? tr('退出项目') : tr('移除成员')"
    :subject="identityOf(target) + ' · ' + board!.project.name"
    :impact="impact"
    :action="self ? tr('确认退出') : tr('确认移除')"
    :disabled="!data"
    danger
    :commit="commit"
    @close="emit('close')"
    @conflict="load"
  >
    <p v-if="error" class="error">
      {{ error }}<button type="button" @click="load">{{ tr('重试') }}</button>
    </p>
    <template v-else-if="data">
      <label v-if="data.tasks.length && !self && !archived"
        >{{ tr('未完成任务交给') }}
        <SingleSelect :label="tr('交接给')" :options="options" searchable v-model="recipient" />
      </label>
      <div class="handoff" v-if="groups.length">
        <p v-if="recipient" class="muted">{{ tr('勾选要单独退回待分配的任务') }}</p>
        <section v-for="group in groups" :key="group.title">
          <h3>{{ group.title }} · {{ group.tasks.length }}</h3>
          <label v-for="item in group.tasks" :key="item.id">
            <input v-if="recipient" type="checkbox" v-model="unassign" :value="item.id" />
            <span class="muted">#{{ item.num }}</span
            >{{ item.title }}
          </label>
        </section>
      </div>
    </template>
    <p v-else class="muted">{{ tr('正在检查未完成任务…') }}</p>
  </Decision>
</template>
<style scoped>
.handoff {
  margin-block: 12px;
  max-height: 32dvh;
  overflow: auto;
  font-size: var(--body);
  background: var(--canvas);
  padding: 12px 16px;
  border-radius: var(--r2);
}
.handoff label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 36px;
  overflow-wrap: anywhere;
}
.handoff input {
  flex: none;
  width: 16px;
  height: 16px;
  accent-color: var(--action);
}
.handoff section:first-child h3 {
  margin-top: 0;
}
</style>
