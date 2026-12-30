<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { ArrowRight, LoaderCircle } from '@lucide/vue'
import { usernamePattern, usernameRule, nicknameRule, validNickname } from '@orbit/contracts'
import { api } from '../shared/api'
import { dateTime, errorMessage } from '../shared/feedback'
import OrbitArt from '../shared/OrbitArt.vue'
import HttpNotice from '../shared/HttpNotice.vue'
import DisplayOptions from '../shared/DisplayOptions.vue'
import ThemeToggle from '../shared/ThemeToggle.vue'
import DownloadLink from '../downloads/DownloadLink.vue'
import { desktop } from '../desktop/status'
import { press } from '../shared/press'
import SecretField from './SecretField.vue'
import FactorField from './FactorField.vue'
import { loginNotice } from './session'
import { passwordProblem } from './reauth'
import './auth.css'
import './security.css'

type Restricted = 'password' | 'factor'
type Mode = 'login' | 'register' | 'recover' | Restricted
type Challenge = { step: Restricted | null; expires?: string }
const titles = {
  get login() {
    return tr('登录')
  },
  get register() {
    return tr('创建账号')
  },
  get recover() {
    return tr('找回密码')
  },
  get password() {
    return tr('设置新密码')
  },
  get factor() {
    return tr('双重验证')
  },
}
const emit = defineEmits<{ authenticated: [] }>()
const mode = ref<Mode>('login')
const checking = ref(true)
const restricted = computed(() => mode.value === 'password' || mode.value === 'factor')
const needsName = computed(() => !restricted.value)
const name = ref('')
const nickname = ref(''),
  nicknameInput = ref<HTMLInputElement>()
const password = ref('')
const code = ref('')
const error = ref('')
const busy = ref(false)
const expires = ref('')
const username = ref<HTMLInputElement>()
const secret = ref<InstanceType<typeof SecretField>>()
const recovery = ref<InstanceType<typeof SecretField>>()
const invalid = ref<'name' | 'nickname' | 'password' | 'code'>()
let timer: number | undefined

function clearError() {
  invalid.value = undefined
  error.value = ''
  loginNotice.value = ''
}
function switchMode(next: Mode, expiresAt = '') {
  window.clearTimeout(timer)
  mode.value = next
  password.value = ''
  code.value = ''
  clearError()
  expires.value = expiresAt
  if (expiresAt) {
    timer = window.setTimeout(
      () => {
        switchMode('login')
        error.value =
          next === 'password'
            ? tr('临时凭据已过期，请由部署者在服务器上重置密码。')
            : tr('验证已过期，请重新登录。')
      },
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    )
  }
  nextTick(() => {
    if (next === 'password' || (next === 'login' && name.value)) secret.value?.focus()
    else if (next === 'recover' && name.value) recovery.value?.focus()
    else username.value?.focus()
  })
}
onMounted(async () => {
  try {
    const state = await api<Challenge>('/auth/step')
    if (state.step) switchMode(state.step, state.expires)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    checking.value = false
  }
})
onBeforeUnmount(() => {
  window.clearTimeout(timer)
  loginNotice.value = ''
})
async function cancel() {
  if (busy.value) return
  if (restricted.value) {
    busy.value = true
    try {
      await api('/auth/logout', {})
    } catch (e) {
      error.value = errorMessage(e)
      return
    } finally {
      busy.value = false
    }
  }
  switchMode('login')
}
function validate() {
  if (needsName.value && !/^[\p{L}\p{N}_.-]+$/u.test(name.value)) {
    invalid.value = 'name'
    error.value = name.value ? tr('用户名可使用文字、数字、下划线、点或短横线') : tr('请输入用户名')
    if (name.value && mode.value === 'register') error.value = tr(usernameRule)
    username.value?.focus()
  } else if (mode.value === 'register' && !usernamePattern.test(name.value)) {
    invalid.value = 'name'
    error.value = tr(usernameRule)
    username.value?.focus()
  } else if (mode.value === 'register' && nickname.value && !validNickname(nickname.value)) {
    invalid.value = 'nickname'
    error.value = tr(nicknameRule)
    nicknameInput.value?.focus()
  } else if (mode.value === 'recover' && !code.value.trim()) {
    invalid.value = 'code'
    error.value = tr('请输入密码恢复码')
    recovery.value?.focus()
  } else if (mode.value === 'factor') {
    if (!code.value.trim()) error.value = tr('请输入验证码或备用码')
  } else {
    error.value = passwordProblem(password.value, mode.value !== 'login')
    if (error.value) {
      invalid.value = 'password'
      secret.value?.focus()
    }
  }
  return !error.value
}
async function submit() {
  if (busy.value) return
  clearError()
  if (!validate()) return
  busy.value = true
  try {
    if (mode.value === 'recover' || mode.value === 'password') {
      const recover = mode.value === 'recover'
      await api(recover ? '/auth/recover' : '/auth/initialize', {
        ...(recover ? { name: name.value, code: code.value.trim() } : {}),
        password: password.value,
      })
      switchMode('login')
      loginNotice.value = recover
        ? tr('密码已重置，请重新登录并领取新的密码恢复码。')
        : tr('密码已设置，请用新密码登录。')
      return
    }
    if (mode.value === 'factor') {
      await api('/auth/factor', { factor: code.value.trim() })
      code.value = ''
    } else {
      const result = await api<Challenge | { ok: true }>('/auth/' + mode.value, {
        name: name.value,
        ...(mode.value === 'register' ? { nickname: nickname.value || name.value } : {}),
        password: password.value,
      })
      if ('step' in result && result.step) {
        switchMode(result.step, result.expires)
        return
      }
    }
    password.value = ''
    emit('authenticated')
  } catch (e) {
    error.value = errorMessage(e)
    if (mode.value === 'factor') code.value = ''
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main
    class="auth"
    :class="{ 'auth-extended': mode !== 'login' && mode !== 'register' }"
    @click.capture="press"
  >
    <div class="auth-mast row">
      <div class="brand"><img src="/orbit.svg" alt="" />Orbit</div>
      <div class="row push">
        <DownloadLink v-if="!desktop && !restricted && !checking" />
        <DisplayOptions />
        <ThemeToggle />
      </div>
    </div>
    <div class="auth-brand">
      <OrbitArt class="ephemeris" />
      <p class="auth-signature" lang="en">Orbit — Your team’s shared space.</p>
    </div>
    <section class="access">
      <p v-if="checking" role="status" class="muted">{{ tr('正在检查登录状态…') }}</p>
      <form v-else :key="mode" @submit.prevent="submit" novalidate :aria-busy="busy" @input="clearError">
        <header class="row">
          <h1>{{ titles[mode] }}</h1>
          <button
            v-if="mode === 'login'"
            type="button"
            class="push text"
            @click="switchMode('register')"
            :disabled="busy"
          >
            {{ tr('注册账号') }}
          </button>
          <button v-else type="button" class="push text" @click="cancel" :disabled="busy">
            {{ restricted ? tr('退出') : tr('返回登录') }}
          </button>
        </header>
        <div class="auth-fields">
          <p v-if="loginNotice" class="security-copy" role="status">{{ loginNotice }}</p>
          <p v-if="mode === 'password'" class="security-copy">
            {{ tr('临时密码已使用。请在') }} {{ dateTime(expires) }}
            {{ tr('前设置不同的新密码，再重新登录。') }}
          </p>
          <p v-else-if="mode === 'recover'" class="security-copy">
            {{ tr('请先让平台管理员发起限时重置，再用自己的密码恢复码找回密码。') }}
          </p>
          <div v-if="needsName" class="auth-control">
            <div class="auth-label">
              <label for="username">{{ tr('用户名') }}</label>
              <span v-if="mode === 'register'" id="username-rule">{{ tr('注册后不可更改') }}</span>
            </div>
            <input
              ref="username"
              id="username"
              v-model.trim="name"
              autocomplete="username"
              :placeholder="mode === 'register' ? tr('3～24 位，以英文字母开头') : undefined"
              autocapitalize="none"
              :spellcheck="false"
              :aria-invalid="invalid === 'name'"
              :aria-describedby="
                invalid === 'name' ? 'auth-error' : mode === 'register' ? 'username-rule' : undefined
              "
              required
              maxlength="24"
              :readonly="busy"
            />
          </div>
          <div v-if="mode === 'register'" class="auth-control">
            <div class="auth-label">
              <label for="nickname">{{ tr('昵称') }}</label>
              <span>{{ tr('选填') }}</span>
            </div>
            <input
              ref="nicknameInput"
              id="nickname"
              v-model.trim="nickname"
              autocomplete="nickname"
              :placeholder="tr('默认使用用户名')"
              :aria-invalid="invalid === 'nickname'"
              :aria-describedby="invalid === 'nickname' ? 'auth-error' : undefined"
              :readonly="busy"
            />
          </div>
          <div v-if="mode === 'recover'" class="auth-control">
            <SecretField
              id="recovery"
              ref="recovery"
              v-model="code"
              autocomplete="off"
              :label="tr('密码恢复码')"
              :readonly="busy"
              :invalid="invalid === 'code'"
              :describedby="invalid === 'code' ? 'auth-error' : undefined"
            />
          </div>
          <div class="auth-control">
            <FactorField
              v-if="mode === 'factor'"
              id="factor"
              v-model="code"
              :busy="busy"
              describe
              autofocus
            />
            <SecretField
              v-else
              ref="secret"
              id="password"
              v-model="password"
              :label="needsName && mode !== 'recover' ? tr('密码') : tr('新密码')"
              :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
              :invalid="invalid === 'password'"
              :describedby="invalid === 'password' ? 'auth-error' : undefined"
              :readonly="busy"
            />
          </div>
          <p v-if="mode === 'recover'" class="security-copy">
            {{ tr('重置后所有设备将退出登录，全部 Agent 令牌将失效。') }}
          </p>
          <HttpNotice>{{ mode === 'factor' ? tr('验证码') : tr('登录凭据') }}</HttpNotice>
          <p v-if="error" class="error" role="alert" id="auth-error">{{ error }}</p>
        </div>
        <div class="auth-actions">
          <button class="primary" :disabled="busy">
            {{
              busy
                ? tr('请稍候…')
                : mode === 'recover'
                  ? tr('重置密码')
                  : mode === 'factor'
                    ? tr('验证并登录')
                    : titles[mode]
            }}
            <LoaderCircle v-if="busy" class="spinner" /><ArrowRight v-else />
          </button>
          <button
            v-if="mode === 'login'"
            type="button"
            class="auth-recover"
            :disabled="busy"
            @click="switchMode('recover')"
          >
            {{ tr('找回密码') }}
          </button>
          <details v-else-if="mode === 'recover'" class="security-help">
            <summary>{{ tr('没有密码恢复码？') }}</summary>
            <p>
              {{ tr('请联系平台管理员核验身份。忘记 admin 密码时，部署者可在 Docker 项目目录运行') }}
              <code>docker compose exec app npm run admin:password</code>。
            </p>
          </details>
          <details v-else-if="mode === 'factor'" class="security-help">
            <summary>{{ tr('验证器和备用码都不可用？') }}</summary>
            <p>{{ tr('请联系部署者核验身份并恢复第二因素。重置密码不会解除验证器绑定。') }}</p>
          </details>
        </div>
      </form>
    </section>
  </main>
</template>
