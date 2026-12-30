<script setup lang="ts">
import { tr } from '../../i18n'

import { onMounted, ref } from 'vue'
import Dialog from '../../shared/Dialog.vue'
import ProofFields from '../../auth/ProofFields.vue'
import { type SecurityState } from '../../auth/reauth'
import { api, HttpError } from '../../shared/api'
import { errorMessage } from '../../shared/feedback'

const props = defineProps<{
  title: string
  subject: string
  impact: string
  action: string
  danger?: boolean
  disabled?: boolean
  commit: (proof: { password?: string; factor?: string }) => Promise<unknown>
}>()
const emit = defineEmits<{ close: []; conflict: [] }>()
const status = ref<SecurityState>(),
  error = ref(''),
  busy = ref(false),
  password = ref(''),
  factor = ref('')
async function verify() {
  error.value = ''
  try {
    status.value = await api('/account/security')
  } catch (e) {
    error.value = errorMessage(e)
  }
}
onMounted(verify)
async function submit() {
  if (!status.value || busy.value || props.disabled) return
  busy.value = true
  error.value = ''
  try {
    const proof = status.value.recent
      ? {}
      : { password: password.value, factor: factor.value.trim() || undefined }
    await props.commit(proof)
    emit('close')
  } catch (e) {
    error.value = errorMessage(e)
    if (e instanceof HttpError && e.status === 409) emit('conflict')
  } finally {
    password.value = ''
    factor.value = ''
    busy.value = false
  }
}
</script>
<template>
  <Dialog :title="title" class="decision-modal" @close="!busy && emit('close')">
    <form @submit.prevent="submit">
      <p class="decision-subject">{{ subject }}</p>
      <slot />
      <p class="decision-description">{{ impact }}</p>
      <ProofFields
        v-if="status && !status.recent"
        prefix="sensitive"
        :mfa="status.mfa"
        :busy="busy"
        v-model:password="password"
        v-model:factor="factor"
      />
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" :disabled="busy" @click="emit('close')">{{ tr('取消') }}</button>
        <button type="button" v-if="!status && error" @click="verify">{{ tr('重试') }}</button>
        <button
          v-else
          :disabled="busy || !status || disabled"
          :class="{ primary: !danger, 'decision-button': danger }"
        >
          {{ busy ? tr('正在处理…') : action }}
        </button>
      </footer>
    </form>
  </Dialog>
</template>
