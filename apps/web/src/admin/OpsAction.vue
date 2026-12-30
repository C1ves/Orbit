<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref } from 'vue'
import { opsReasons, GiB, maxProjectGiB } from '@orbit/contracts'
import { bytes } from './format'
import { user } from '../auth/session'
import type { SecurityState } from '../auth/reauth'
import ProofFields from '../auth/ProofFields.vue'
import Dialog from '../shared/Dialog.vue'
import SingleSelect from '../shared/SingleSelect.vue'
import { api, HttpError } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { actions, impact, recordName, type Action, type Detail } from './operations'
import type { Group } from './useAdmin'
import { useResource } from './useResource'
import LoadState from './LoadState.vue'
import RecordMark from './RecordMark.vue'

const props = defineProps<{ group: Group; action: Action; item: Detail }>()
const emit = defineEmits<{ close: []; updated: [message: string] }>()
const { data, loading, error, reload } = useResource<SecurityState>(() => '/account/security')
const password = ref('')
const factor = ref('')
const reason = ref('')
const candidate = ref<number | null>(null)
const current = 'quota' in props.item ? props.item.quota : 0
const minimum = Math.floor(current / GiB) + 1
const limitGB = ref<number | ''>(minimum)
const validLimit = computed(
  () =>
    typeof limitGB.value === 'number' &&
    Number.isInteger(limitGB.value) &&
    limitGB.value >= minimum &&
    limitGB.value <= maxProjectGiB,
)
const saving = ref(false)
const failure = ref('')
const conflict = ref(false)
const candidates = computed(() =>
  'owner' in props.item
    ? props.item.candidates
        .filter((c) => c.id !== user.value.id && 'owner' in props.item && c.id !== props.item.owner)
        .map((c) => ({ value: c.id, label: c.name }))
    : [],
)
const reasons = opsReasons.map((label) => ({
  value: label,
  get label() {
    return tr(label)
  },
}))
const needsProof = computed(() => data.value && !data.value.recent)
const ready = computed(
  () =>
    !!data.value &&
    (props.action === 'storage'
      ? validLimit.value
      : props.group !== 'projects'
        ? !!reason.value
        : reason.value.trim().length >= 5) &&
    (props.action !== 'transfer' || !!candidate.value) &&
    !saving.value &&
    !conflict.value,
)
function close() {
  if (!saving.value) emit('close')
}
async function submit() {
  if (!ready.value) return
  saving.value = true
  failure.value = ''
  const { group, item, action } = props
  const operation = action === 'revokeGrant' ? 'revoke' : action
  try {
    await api('/admin/ops/' + group + '/' + item.id + '/' + operation, {
      ...(action === 'storage'
        ? { expectedQuota: current, limitGB: limitGB.value }
        : { reason: reason.value.trim(), ...('owner' in item ? { version: item.version } : {}) }),
      ...(needsProof.value
        ? { password: password.value, factor: factor.value.trim() || undefined }
        : {}),
      ...(action === 'transfer' ? { candidate: candidate.value } : {}),
      ...(action === 'cancel' && 'pending' in item ? { transfer: item.pending?.id } : {}),
    })
    emit(
      'updated',
      action === 'transfer' ? tr('已发起交接，等待接任人确认。') : tr('{0}成功', actions[action]),
    )
  } catch (e) {
    failure.value = errorMessage(e)
    password.value = ''
    factor.value = ''
    conflict.value = e instanceof HttpError && e.status === 409
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog class="ops-confirm" :title="actions[action]" @close="close">
    <form :aria-busy="saving" @submit.prevent="submit">
      <div class="ops-subject">
        <RecordMark :item="item" />
        <div>
          <p class="decision-subject">{{ recordName(item) }}</p>
          <span
            >{{ { users: tr('用户'), projects: tr('项目'), agents: tr('授权') }[group] }} #{{ item.id
            }}<template v-if="'uid' in item">
              · {{ item.userName }} · {{ item.projectName }}</template
            ></span
          >
        </div>
      </div>
      <p class="decision-description">{{ impact[action] }}</p>
      <div v-if="action === 'disable' && 'admin' in item" class="disable-impact">
        <p>
          {{ tr('影响') }} {{ item.joined }} {{ tr('个项目、') }}{{ item.grants }} {{ tr('份有效授权') }}
        </p>
        <ul v-if="item.joined" :aria-label="tr('受影响的项目')" tabindex="0">
          <li v-for="project of item.projects.filter((p) => p.joined)" :key="project.id">
            <RecordMark :item="project" />
            <span
              >{{ project.name }} <small>#{{ project.id }}</small></span
            >
            <small>{{ project.owned ? tr('所有者') : tr('成员') }}</small>
          </li>
        </ul>
      </div>
      <LoadState :loading="loading" :error="error" @retry="reload" />
      <template v-if="data">
        <div v-if="action === 'transfer'" class="ops-control">
          <span>{{ tr('接任人') }}</span>
          <SingleSelect
            :label="tr('接任人')"
            :options="candidates"
            searchable
            :placeholder="tr('选择项目成员')"
            v-model="candidate"
            :disabled="saving"
          />
        </div>
        <template v-if="action === 'storage'">
          <label
            >{{ tr('新容量上限（GB）') }}
            <input
              type="number"
              inputmode="numeric"
              step="1"
              :min="minimum"
              :max="maxProjectGiB"
              v-model.number="limitGB"
              required
              :readonly="saving"
              :aria-invalid="!validLimit"
            />
          </label>
          <p v-if="validLimit" role="status">{{ bytes(current) }} → {{ limitGB }} GB</p>
          <p v-else class="error">
            {{ tr('请输入大于') }} {{ bytes(current) }} {{ tr('的整数容量。') }}
          </p>
        </template>
        <label v-else-if="group === 'projects'"
          >{{ tr('处置原因') }}
          <textarea
            v-model="reason"
            rows="3"
            required
            minlength="5"
            maxlength="160"
            :placeholder="tr('请填写具体原因，至少 5 个字符')"
            :readonly="saving"
          />
        </label>
        <div v-else class="ops-control">
          <span>{{ tr('处置原因') }}</span>
          <SingleSelect
            :label="tr('处置原因')"
            v-model="reason"
            :options="reasons"
            :placeholder="tr('选择原因')"
            :disabled="saving"
          />
        </div>
        <ProofFields
          v-if="needsProof"
          prefix="ops"
          v-model:password="password"
          v-model:factor="factor"
          :mfa="data.mfa"
          :busy="saving"
        />
        <p v-if="failure" class="error" role="alert">{{ failure }}</p>
      </template>
      <footer>
        <button type="button" @click="close" :disabled="saving">{{ tr('取消') }}</button>
        <button type="button" @click="emit('updated', '')" v-if="conflict" class="outline">
          {{ tr('刷新详情') }}
        </button>
        <button
          v-else
          type="submit"
          :disabled="!ready"
          class="decision-button"
          :class="{
            primary: ['grant', 'enable', 'restore', 'reset', 'transfer', 'storage'].includes(action),
          }"
        >
          {{ saving ? tr('正在处理…') : tr('确认{0}', actions[action]) }}
        </button>
      </footer>
    </form>
  </Dialog>
</template>
