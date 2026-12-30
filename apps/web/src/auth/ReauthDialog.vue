<script setup lang="ts">
import { tr } from '../i18n'

import { onBeforeUnmount, onMounted, ref } from 'vue'
import Dialog from '../shared/Dialog.vue'
import { api } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { verification, finishVerification, type SecurityState } from './reauth'
import { me } from './session'
import ProofFields from './ProofFields.vue'

const request = verification.value!
const security = ref<SecurityState>()
const error = ref('')
const busy = ref(false)
const password = ref('')
const factor = ref('')
const delayed = ref(false)
const timeout = window.setTimeout(() => {
  delayed.value = true
}, 400)
onBeforeUnmount(() => window.clearTimeout(timeout))
async function load() {
  error.value = ''
  try {
    const status = await api<SecurityState>('/account/security')
    if (verification.value !== request) return
    if (status.recent && !request.force) finishVerification(true)
    else security.value = status
  } catch (e) {
    error.value = errorMessage(e)
  }
}
async function submit() {
  if (!security.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await api('/account/reauth', { password: password.value, factor: factor.value.trim() || undefined })
    if (verification.value === request) finishVerification(true)
  } catch (e) {
    error.value = errorMessage(e)
    factor.value = ''
  } finally {
    busy.value = false
  }
}
onMounted(load)
</script>

<template>
  <Dialog
    v-if="security || error || delayed"
    :title="request.title || tr('验证身份')"
    class="security-dialog"
    @close="finishVerification()"
  >
    <p class="decision-subject">{{ request.subject || me?.user.name }}</p>
    <p v-if="request.impact" class="decision-description">{{ request.impact }}</p>
    <form @submit.prevent="submit" :aria-busy="busy">
      <ProofFields
        v-if="security"
        prefix="verify"
        v-model:password="password"
        v-model:factor="factor"
        :mfa="security.mfa"
        :busy="busy"
      />
      <p v-if="error" role="alert" class="error">{{ error }}</p>
      <footer>
        <button type="button" @click="finishVerification()">{{ tr('取消') }}</button>
        <button v-if="security" class="primary" :disabled="busy">
          {{ busy ? tr('正在验证…') : request.action || tr('验证并继续') }}
        </button>
        <button v-else-if="error" type="button" class="primary" @click="load">{{ tr('重试') }}</button>
        <span class="muted" role="status" v-else>{{ tr('正在获取验证方式…') }}</span>
      </footer>
    </form>
  </Dialog>
</template>
