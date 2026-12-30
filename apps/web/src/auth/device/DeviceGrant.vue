<script setup lang="ts">
import { tr } from '../../i18n'

import { computed, ref, watch } from 'vue'
import { agentPresetLabels, agentScopes } from '../../labels'
import {
  agentPresetIds,
  presetScopes,
  roomIdentity,
  type AgentPreset,
  type AgentScope,
  type Project,
} from '@orbit/contracts'
import { me } from '../session'
import SingleSelect from '../../shared/SingleSelect.vue'
import ProjectMark from '../../shared/ProjectMark.vue'
import { duplicateProjectNames } from '../../projects/ProjectName.vue'
import GrantScopes from '../../projects/agents/GrantScopes.vue'
import { invalidName, manages, type Approval } from './authorization'

const props = defineProps<{
  projects: Project[]
  deviceName: string
  userCode: string
  busy: string
  error: string
}>()
const emit = defineEmits<{ allow: [input: Approval]; reject: []; select: [] }>()
const projectId = ref<number | null>(null)
const project = computed(() => props.projects.find((p) => p.id === projectId.value))
const options = computed(() => {
  const duplicates = duplicateProjectNames(props.projects)
  return props.projects.map(({ name, id }) => {
    const label = duplicates.has(name) ? tr('项目 #') + id + ' · ' + name : name
    return { value: id, label, title: label }
  })
})
const membership = computed(() =>
  me.value && project.value ? roomIdentity(me.value.user.id, project.value) : '',
)
const manage = computed(() => !!project.value && manages(project.value))
const presets = computed(() =>
  agentPresetIds
    .filter((id) => id !== 'coordinate' || manage.value)
    .map((value) => ({ value, label: agentPresetLabels[value] })),
)
const preset = ref<AgentPreset>('read')
const preview = computed(() => presetScopes(preset.value, manage.value))
const extras = ref<AgentScope[]>([])
const extraOptions = computed(() => {
  if (preset.value === 'full') return []
  const visible: AgentScope[] = ['documents:read', 'canvases:read', 'files:read']
  if (preset.value !== 'read') {
    if (extras.value.includes('documents:read')) visible.push('documents:propose')
    if (extras.value.includes('files:read')) visible.push('files:revise')
  }
  return visible
})
watch(extraOptions, (visible) => {
  if (extras.value.some((key) => !visible.includes(key)))
    extras.value = extras.value.filter((key) => visible.includes(key))
})
// Don't carry an expanded scope across projects, even between two owner roles.
watch([projectId, membership, manage], ([id], [previous]) => {
  if (id && id === previous) projectId.value = null
  preset.value = 'read'
  extras.value = []
})
function blockedName(value: string) {
  return (
    invalidName(value) ||
    value.toUpperCase().replace(/[ -]/g, '').includes(props.userCode.replace('-', ''))
  )
}
const blocked = ref(blockedName(props.deviceName))
const name = ref(blocked.value ? '' : props.deviceName)
function setName(event: Event) {
  const field = event.target as HTMLInputElement
  blocked.value = blockedName(field.value)
  if (blocked.value) field.value = ''
  name.value = field.value
}
function pasteName(event: ClipboardEvent) {
  if (!blockedName(event.clipboardData?.getData('text') ?? '')) return
  event.preventDefault()
  blocked.value = true
  name.value = ''
}
const days = ref(30)
const validDays = computed(() => Number.isInteger(days.value) && days.value >= 1 && days.value <= 365)
const valid = computed(
  () => !!membership.value && !!name.value.trim() && !blocked.value && validDays.value,
)
function allow() {
  if (props.busy || !valid.value || !project.value) return
  emit('allow', {
    project: project.value.id,
    membership: membership.value,
    expectedManage: manage.value,
    name: name.value.trim(),
    preset: preset.value,
    extras: extras.value.slice(),
    days: days.value,
  })
}
</script>

<template>
  <section class="device-grant" :aria-label="tr('授权范围')" :aria-busy="!!busy">
    <template v-if="projects.length">
      <div class="grant-field grant-project">
        <span>{{ tr('授权项目') }}</span>
        <SingleSelect
          :label="tr('授权项目')"
          v-model="projectId"
          :options="options"
          :disabled="!!busy"
          :placeholder="tr('选择一个项目')"
          searchable
          @update:model-value="emit('select')"
        >
          <template #prefix><ProjectMark v-if="project" :project="project" /></template>
        </SingleSelect>
      </div>
      <div class="grant-fields">
        <label class="grant-field"
          >{{ tr('授权名称') }}
          <input
            :value="name"
            autocomplete="off"
            maxlength="48"
            :disabled="!!busy"
            :aria-invalid="blocked || !name.trim()"
            @input="setName"
            @paste="pasteName"
            @drop.prevent
          />
        </label>
        <label class="grant-field"
          >{{ tr('有效期（天）') }}
          <input
            v-model.number="days"
            type="number"
            inputmode="numeric"
            :disabled="!!busy"
            :aria-invalid="!validDays"
            min="1"
            max="365"
            required
          />
        </label>
      </div>
      <p v-if="blocked" role="alert" class="error">
        {{ tr('授权名称不能含短码、凭据或控制符，最多 48 个字符。') }}
      </p>
      <p v-else-if="!name.trim()" role="alert" class="error">{{ tr('请输入便于识别的授权名称。') }}</p>
      <p v-if="!validDays" role="alert" class="error">{{ tr('有效期须为 1 至 365 天的整数。') }}</p>
      <div class="grant-field">
        <span>{{ tr('权限预设') }}</span>
        <SingleSelect
          :label="tr('权限预设')"
          v-model="preset"
          :options="presets"
          :disabled="!project || !!busy"
        />
        <p class="muted" v-if="preset === 'read'">{{ agentScopes['tasks:read'] }}</p>
        <GrantScopes :key="preset" v-else :scopes="preview" concise />
      </div>
      <fieldset v-if="extraOptions.length" :disabled="!project || !!busy">
        <legend>{{ tr('额外权限') }}</legend>
        <label v-for="key in extraOptions" :key="key" class="check">
          <input type="checkbox" :value="key" v-model="extras" />{{ agentScopes[key] }}
        </label>
      </fieldset>
      <p class="grant-note">
        {{ tr('设备将以你的身份访问所选项目。可在「项目设置 → Agent 接入」撤销授权。')
        }}<template v-if="preset === 'full' || extras.includes('files:read')">{{
          tr('已下载的副本无法收回。')
        }}</template>
      </p>
    </template>
    <div v-else class="grant-empty">
      <h2>{{ tr('暂无可授权的项目') }}</h2>
      <p class="muted">{{ tr('请先创建或加入一个未归档的项目，再回到这里输入短码。') }}</p>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <footer>
      <RouterLink v-if="!projects.length" to="/?tab=projects">{{ tr('前往我的项目') }}</RouterLink>
      <button type="button" class="outline" :disabled="!!busy" @click="emit('reject')">
        {{ busy === 'reject' ? tr('正在拒绝…') : tr('拒绝登录') }}
      </button>
      <button
        v-if="projects.length"
        type="button"
        class="primary"
        :disabled="!!busy || !valid"
        @click="allow"
      >
        {{ busy === 'verify' ? tr('正在验证…') : busy === 'allow' ? tr('正在授权…') : tr('允许登录') }}
      </button>
    </footer>
  </section>
</template>
