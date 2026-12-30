<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, onMounted, ref } from 'vue'
import { ChevronRight, KeyRound, LockKeyhole, ShieldCheck, Smartphone } from '@lucide/vue'
import Dialog from '../shared/Dialog.vue'
import HttpNotice from '../shared/HttpNotice.vue'
import { dateTime, errorMessage } from '../shared/feedback'
import { api, HttpError } from '../shared/api'
import { unsaved, waitForRoomSave } from '../projects/panels'
import { me, user, loginNotice } from './session'
import { passwordProblem, securityOpen, showIssuedCodes, type SecurityState } from './reauth'
import ProofFields from './ProofFields.vue'
import SecretField from './SecretField.vue'
import MfaSetup from './MfaSetup.vue'

type View = 'account' | 'password' | 'recovery' | 'enroll' | 'backups'
const account = user.value.id
const step = ref<View>('account')
const security = ref<SecurityState>()
const password = ref('')
const newPassword = ref('')
const factor = ref('')
const busy = ref(false)
const loading = ref(false)
const error = ref('')
let triggerId = ''
const title = computed(
  () =>
    ({
      account: tr('账号安全'),
      password: tr('修改密码'),
      recovery: security.value?.recovery ? tr('更换密码恢复码') : tr('领取密码恢复码'),
      enroll: tr('绑定验证器'),
      backups: tr('更换验证器备用码'),
    })[step.value],
)
const needsProof = computed(() => step.value !== 'recovery' || !security.value?.recent)
const form = ref<HTMLFormElement>()
function close() {
  if (!busy.value) securityOpen.value = false
}
async function refresh() {
  loading.value = true
  error.value = ''
  try {
    security.value = await api<SecurityState>('/account/security')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}
onMounted(refresh)
function navigate(view: View, event?: Event) {
  if (busy.value) return
  if (event) triggerId = (event.currentTarget as HTMLButtonElement).id
  password.value = ''
  newPassword.value = ''
  factor.value = ''
  error.value = ''
  step.value = view
  nextTick(() => {
    if (view === 'account') {
      document.getElementById(triggerId)?.focus()
      void refresh()
    } else form.value?.querySelector<HTMLElement>('input, button')?.focus()
  })
}
async function syncChanges() {
  if (!unsaved.value) return
  await waitForRoomSave.value?.()
  if (unsaved.value) throw new Error(tr('还有修改未同步，请先保存后再继续。'))
}
async function submit() {
  if (busy.value || me.value?.user.id !== account) return
  if (step.value === 'password') {
    error.value = passwordProblem(newPassword.value)
    if (error.value) return
  }
  error.value = ''
  busy.value = true
  try {
    const proof = needsProof.value
      ? { password: password.value, factor: factor.value.trim() || undefined }
      : {}
    if (step.value === 'password') {
      await syncChanges()
      if (me.value?.user.id !== account) return
      await api('/account/password', { ...proof, newPassword: newPassword.value })
      if (me.value?.user.id === account) me.value = undefined
      if (!me.value) loginNotice.value = tr('密码已修改，请重新登录并领取新的密码恢复码。')
    } else if (step.value === 'backups') {
      const { codes } = await api<{ codes: string[] }>('/account/backups', proof)
      showIssuedCodes('backups', codes, account)
    } else if (step.value === 'recovery') {
      const { code } = await api<{ code: string }>('/account/recovery', proof)
      showIssuedCodes('recovery', [code], account)
    }
  } catch (e) {
    if (e instanceof HttpError && e.status === 428 && security.value) {
      security.value.recent = false
      nextTick(() => form.value?.querySelector('input')?.focus())
    }
    error.value = errorMessage(e)
    factor.value = ''
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog class="security-dialog" :title="title" @close="close">
    <template v-if="step === 'account'">
      <p class="security-user">{{ user.name }}</p>
      <HttpNotice>{{ tr('密码、恢复码和验证器密钥') }}</HttpNotice>
      <p v-if="!security && loading" role="status" class="security-copy">
        {{ tr('正在获取账号状态…') }}
      </p>
      <div v-if="security" class="security-actions">
        <button
          id="security-password"
          @click="navigate('password', $event)"
          :aria-label="tr('修改密码')"
        >
          <LockKeyhole />
          <span
            >{{ tr('修改密码')
            }}<span v-if="security.passwordChanged"
              >{{ tr('上次修改于') }} {{ dateTime(security.passwordChanged) }}</span
            ></span
          >
          <ChevronRight />
        </button>
        <button
          id="security-recovery"
          @click="navigate('recovery', $event)"
          :aria-label="tr('密码恢复码')"
        >
          <KeyRound />
          <span
            >{{ tr('密码恢复码')
            }}<span>{{ security.recovery ? tr('已领取，可更换') : tr('未领取') }}</span></span
          >
          <ChevronRight />
        </button>
        <button
          v-if="security.mfa"
          id="security-backups"
          @click="navigate('backups', $event)"
          :aria-label="tr('验证器备用码')"
        >
          <ShieldCheck />
          <span
            >{{ tr('验证器备用码')
            }}<span :class="{ error: !security.backupRemaining }"
              >{{ tr('已绑定 · 剩余') }} {{ security.backupRemaining }} {{ tr('枚') }}</span
            ></span
          >
          <ChevronRight />
        </button>
        <button
          v-else-if="security.available"
          id="security-enroll"
          @click="navigate('enroll', $event)"
          :aria-label="tr('绑定验证器')"
        >
          <Smartphone />
          <span>{{ tr('绑定验证器') }}</span>
          <ChevronRight />
        </button>
      </div>
      <p
        v-if="security?.resetExpires && Date.parse(security.resetExpires) > Date.now()"
        class="security-copy"
        role="status"
      >
        {{ tr('密码重置请求有效至') }} {{ dateTime(security.resetExpires)
        }}{{ tr('。若非本人申请，请立即联系平台管理员。') }}
      </p>
      <p v-else-if="security?.resetCompleted && !security.recovery" class="security-copy">
        {{ dateTime(security.resetCompleted) }} {{ tr('已重置密码。请领取新的密码恢复码。') }}
      </p>
      <template v-if="error">
        <p class="error" role="alert">{{ error }}</p>
        <footer>
          <button type="button" class="outline" @click="refresh">{{ tr('重试') }}</button>
        </footer>
      </template>
    </template>
    <MfaSetup
      v-else-if="step === 'enroll'"
      :before-confirm="syncChanges"
      @busy="busy = $event"
      @cancel="navigate('account')"
    />
    <form v-else-if="security" ref="form" @submit.prevent="submit" :aria-busy="busy">
      <p class="security-copy" v-if="step === 'password'">
        {{ tr('修改后所有设备将退出登录，原密码恢复码和全部 Agent 令牌将失效。') }}
      </p>
      <p class="security-copy" v-else-if="step === 'recovery'">
        {{ tr('忘记密码时，请平台管理员发起限时重置，再使用本人持有的恢复码。') }}
        <strong v-if="security.recovery">{{ tr('更换后原恢复码立即失效。') }}</strong>
      </p>
      <p class="security-copy" v-else>{{ tr('更换后，之前未使用的验证器备用码全部失效。') }}</p>
      <ProofFields
        v-if="needsProof"
        prefix="account"
        v-model:password="password"
        v-model:factor="factor"
        :mfa="security.mfa"
        :busy="busy"
      />
      <SecretField
        v-if="step === 'password'"
        id="account-new-password"
        :label="tr('新密码')"
        v-model="newPassword"
        autocomplete="new-password"
        :readonly="busy"
      />
      <p role="alert" class="error" v-if="error">{{ error }}</p>
      <footer>
        <button type="button" @click="navigate('account')" :disabled="busy">{{ tr('返回') }}</button>
        <button type="submit" class="primary" :disabled="busy">
          {{
            busy
              ? tr('请稍候…')
              : step === 'password'
                ? tr('修改密码')
                : step === 'backups'
                  ? tr('更换备用码')
                  : security.recovery
                    ? tr('更换恢复码')
                    : tr('领取恢复码')
          }}
        </button>
      </footer>
    </form>
  </Dialog>
</template>
