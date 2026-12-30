<script setup lang="ts">
import { tr } from '../../i18n'

import { computed, ref, watch } from 'vue'
import { agentScopes } from '../../labels'
import { presetScopes, agentPresetIds, type AgentScope, type AgentPreset } from '@orbit/contracts'
import Decision from '../settings/Decision.vue'
import HttpNotice from '../../shared/HttpNotice.vue'
import SingleSelect from '../../shared/SingleSelect.vue'
import GrantScopes from './GrantScopes.vue'
import { roles, unsafeAgentName, type Operation, type Proof, type IssueOptions } from './access'

const props = defineProps<{
  operation: Operation
  manage: boolean
  projectName: string
  submit: (options: IssueOptions) => Promise<void>
}>()
defineEmits<{ close: []; conflict: [] }>()
const rotate = props.operation.type === 'rotate' ? props.operation.grant : undefined
const name = ref('')
const invalidName = ref(false)
function setName(event: Event) {
  const target = event.target as HTMLInputElement
  invalidName.value = unsafeAgentName(target.value)
  if (invalidName.value) target.value = ''
  name.value = target.value
}
function pasteName(event: ClipboardEvent) {
  if (!unsafeAgentName(event.clipboardData?.getData('text') ?? '')) return
  event.preventDefault()
  invalidName.value = true
  name.value = ''
}
const preset = ref<AgentPreset>('read')
const days = ref(30)
const extras = ref<AgentScope[]>([])
const options = computed(() =>
  agentPresetIds
    .filter((k) => k !== 'coordinate' || props.manage)
    .map((value) => ({ value, label: roles[value] })),
)
const reads: AgentScope[] = ['documents:read', 'canvases:read', 'files:read']
const full = computed(() => preset.value === 'full')
const preview = computed(() => presetScopes(preset.value, props.manage))
const extraOptions = computed(() => {
  const visible = reads.slice()
  if (preset.value !== 'read') {
    if (extras.value.includes('documents:read')) visible.push('documents:propose')
    if (extras.value.includes('files:read')) visible.push('files:revise')
  }
  return visible
})
watch(extraOptions, (visible) => {
  if (extras.value.some((item) => !visible.includes(item)))
    extras.value = extras.value.filter((item) => visible.includes(item))
})
watch(
  () => props.manage,
  (allowed) => {
    if (full.value || (!allowed && preset.value === 'coordinate')) preset.value = 'read'
  },
)
const valid = computed(
  () =>
    !!(rotate || (name.value.trim() && !invalidName.value)) &&
    Number.isInteger(days.value) &&
    days.value >= 1 &&
    days.value <= 365,
)
const subject = computed(() => (rotate ? rotate.name + ' · ' + props.projectName : props.projectName))
const impact = computed(() =>
  rotate
    ? tr('新令牌生成后旧令牌立即失效，授权范围和历史署名保持不变。')
    : full.value
      ? tr('仅限当前项目。验收和管理设置由本人操作，已下载的副本无法收回。')
      : tr('外部 Agent 将代表你执行所选操作。已下载的副本无法收回。'),
)
async function submit(proof: Proof) {
  if (!valid.value) throw new Error(tr('请填写名称并设置 1 至 365 天的有效期。'))
  await props.submit({
    ...proof,
    days: days.value,
    ...(rotate
      ? {}
      : {
          name: name.value.trim(),
          preset: preset.value,
          expectedManage: props.manage,
          extras: full.value ? [] : extras.value.slice(),
        }),
  })
}
</script>

<template>
  <Decision
    class="agent-dialog"
    :title="rotate ? tr('轮换访问令牌') : tr('创建 Agent 授权')"
    :subject="subject"
    :action="rotate ? tr('确认轮换') : tr('生成令牌')"
    :impact="impact"
    :disabled="!valid"
    :commit="submit"
    @close="$emit('close')"
    @conflict="$emit('conflict')"
  >
    <div class="agent-form">
      <label v-if="!rotate"
        >{{ tr('Agent 名称')
        }}<input
          :value="name"
          @paste="pasteName"
          @input="setName"
          required
          maxlength="48"
          autocomplete="off"
          autofocus
          :aria-invalid="invalidName"
      /></label>
      <p v-if="invalidName" class="error" role="alert">
        {{ tr('令牌不能用作授权名称，请填写便于识别的名称。') }}
      </p>
      <div class="agent-fields" :class="{ rotating: rotate }">
        <div v-if="!rotate">
          <span>{{ tr('权限预设') }}</span>
          <SingleSelect :label="tr('权限预设')" v-model="preset" :options="options" />
        </div>
        <label
          >{{ tr('有效期（天）')
          }}<input v-model.number="days" type="number" inputmode="numeric" min="1" max="365" required
        /></label>
      </div>
      <GrantScopes v-if="rotate" :scopes="rotate.scopes" />
      <GrantScopes v-else-if="full" :scopes="preview" concise />
      <p class="agent-impact" v-else>
        {{ preview.map((item) => agentScopes[item]).join('、') }}
      </p>
      <fieldset v-if="!rotate && !full">
        <legend>{{ tr('额外权限') }}</legend>
        <label class="check" v-for="item in extraOptions" :key="item">
          <input type="checkbox" :value="item" v-model="extras" />{{ agentScopes[item] }}
        </label>
      </fieldset>
    </div>
    <HttpNotice>{{ tr('访问令牌') }}</HttpNotice>
  </Decision>
</template>
