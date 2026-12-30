<script setup lang="ts">
import { tr } from '../i18n'

import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { api } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { showIssuedCodes } from './reauth'
import { me } from './session'
import SecretField from './SecretField.vue'

type Setup = { secret: string; uri: string; expires: string }
const props = defineProps<{ beforeConfirm?: () => Promise<void> }>()
const emit = defineEmits<{ cancel: []; busy: [value: boolean] }>()
const account = me.value?.user.id
const setup = shallowRef<Setup>()
const canvas = ref<HTMLCanvasElement>()
const factor = ref('')
const error = ref('')
const renderFailed = ref(false)
const busy = ref(false)
let timer: number | undefined
let closed = false
function loading(value: boolean) {
  busy.value = value
  emit('busy', value)
}
function expire() {
  setup.value = undefined
  factor.value = ''
  error.value = tr('绑定已过期，请重新开始。')
}
async function start() {
  if (busy.value) return
  loading(true)
  error.value = ''
  factor.value = ''
  renderFailed.value = false
  try {
    const response = await api<Setup>('/auth/mfa/start', {})
    if (closed) return
    setup.value = response
    timer = window.setTimeout(expire, Math.max(0, Date.parse(response.expires) - Date.now()))
    // Render locally. Neither the QR contents nor the enrollment key are written to storage.
    try {
      await nextTick()
      const { toCanvas } = await import('qrcode')
      if (canvas.value) await toCanvas(canvas.value, response.uri, { margin: 4, scale: 5 })
    } catch {
      renderFailed.value = true
    }
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading(false)
  }
}
async function submit() {
  if (busy.value || !setup.value) return
  const code = factor.value.trim()
  if (!/^\d{6}$/.test(code)) {
    error.value = tr('请输入验证器中的 6 位验证码')
    return
  }
  loading(true)
  error.value = ''
  try {
    await props.beforeConfirm?.()
    if (closed || !setup.value) return
    const result = await api<{ codes: string[] }>('/auth/mfa/confirm', { factor: code })
    // Session revocation can already have unmounted this view.
    showIssuedCodes('enrollment', result.codes, account)
  } catch (e) {
    factor.value = ''
    error.value = errorMessage(e)
  } finally {
    loading(false)
  }
}
onMounted(start)
onBeforeUnmount(() => {
  closed = true
  window.clearTimeout(timer)
})
</script>

<template>
  <form class="auth-setup" :aria-busy="busy" @submit.prevent="submit">
    <p v-if="!setup && busy" role="status" class="security-copy">{{ tr('正在准备绑定…') }}</p>
    <template v-if="setup">
      <p class="security-copy">{{ tr('用验证器扫描二维码，或在应用内手动输入密钥。') }}</p>
      <canvas v-if="!renderFailed" ref="canvas" data-private :aria-label="tr('验证器绑定二维码')" />
      <details class="security-help" :open="renderFailed">
        <summary>{{ tr('手动输入密钥') }}</summary>
        <code data-private>{{ setup.secret }}</code>
      </details>
      <SecretField
        id="setup-factor"
        v-model="factor"
        :label="tr('6 位验证码')"
        numeric
        autocomplete="one-time-code"
        :readonly="busy"
      />
      <p class="security-copy">{{ tr('绑定后所有设备都需重新登录。') }}</p>
    </template>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <footer>
      <button type="button" :disabled="busy" @click="emit('cancel')">{{ tr('取消') }}</button>
      <button v-if="setup" type="submit" class="primary" :disabled="busy">
        {{ busy ? tr('请稍候…') : tr('确认绑定') }}
      </button>
      <button type="button" v-else-if="!busy" class="primary" @click="start">{{ tr('重试') }}</button>
    </footer>
  </form>
</template>
