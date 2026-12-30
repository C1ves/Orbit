<script setup lang="ts">
import { tr } from '../../i18n'

import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowRight, CircleCheck, CircleMinus, Clock3, SquareTerminal } from '@lucide/vue'
import { accountLabel, supportsDeviceLogin } from '@orbit/contracts'
import DisplayOptions from '../../shared/DisplayOptions.vue'
import ThemeToggle from '../../shared/ThemeToggle.vue'
import PersonMark from '../../shared/PersonMark.vue'
import HttpNotice from '../../shared/HttpNotice.vue'
import { press } from '../../shared/press'
import { me } from '../session'
import DeviceGrant from './DeviceGrant.vue'
import { formatCode, useAuthorization } from './authorization'
import './device.css'

const supported = supportsDeviceLogin(location)
const { request, outcome, error, busy, projects, countdown, remaining, inspect, decide, reset } =
  useAuthorization()
const service = location.origin
const code = ref('')
const input = ref<HTMLInputElement>()
const heading = ref<HTMLHeadingElement>()
const results = {
  approved: {
    icon: CircleCheck,
    get title() {
      return tr('已允许 CLI 登录')
    },
    get help() {
      return tr('请回到发起登录的终端查看结果。')
    },
  },
  rejected: {
    icon: CircleMinus,
    get title() {
      return tr('已拒绝 CLI 登录')
    },
    get help() {
      return tr('这次请求没有获得项目访问权限。')
    },
  },
  expired: {
    icon: Clock3,
    get title() {
      return tr('登录短码已过期')
    },
    get help() {
      return tr('请在终端重新发起登录，获取新的短码。')
    },
  },
  handled: {
    icon: CircleMinus,
    get title() {
      return tr('登录请求已处理')
    },
    get help() {
      return tr('请在发起登录的终端确认结果。')
    },
  },
}
const result = computed(() => outcome.value && results[outcome.value])
const stage = computed(() => outcome.value || (request.value ? 'review' : 'enter'))

function enter(event: Event) {
  const field = event.target as HTMLInputElement
  const next = formatCode(field.value)
  error.value = next === undefined ? tr('请输入终端显示的 8 位短码。') : ''
  const position = field.selectionStart ?? field.value.length
  const prefix = field.value.slice(0, position).replace(/[ -]/g, '')
  code.value = field.value = next ?? ''
  const cursor = prefix.length + (prefix.length > 4 ? 1 : 0)
  field.setSelectionRange(cursor, cursor)
}
async function proceed() {
  await inspect(code.value)
  if (error.value && input.value) {
    input.value.focus()
    input.value.select()
  }
}
function focusStage() {
  const target = input.value ?? heading.value
  target?.focus({ preventScroll: true })
}
onMounted(focusStage)
watch([stage, () => me.value?.user.id], async () => {
  code.value = ''
  await nextTick()
  focusStage()
  heading.value?.scrollIntoView({ block: 'nearest' })
})
</script>

<template>
  <main v-if="me" class="device-page" @click.capture="press">
    <header class="row">
      <RouterLink to="/" class="brand"><img src="/orbit.svg" alt="" />Orbit</RouterLink>
      <div class="row push">
        <DisplayOptions />
        <ThemeToggle />
      </div>
    </header>
    <div
      :key="stage"
      class="device-surface"
      :class="{ 'is-review': request && projects.length, 'is-empty': request && !projects.length }"
    >
      <section v-if="!supported" class="device-result">
        <SquareTerminal class="device-icon" aria-hidden="true" />
        <h1>{{ tr('设备登录需要安全连接') }}</h1>
        <p class="muted">
          {{ tr('请在终端使用 Orbit 的 HTTPS 地址重新登录。仅本机回环地址可使用 HTTP。') }}
        </p>
        <RouterLink to="/">{{ tr('返回 Orbit') }}</RouterLink>
      </section>
      <section v-else-if="result" class="device-result" :class="outcome">
        <component :is="result.icon" class="device-icon" aria-hidden="true" />
        <h1 ref="heading" tabindex="-1">{{ result.title }}</h1>
        <p class="muted">{{ result.help }}</p>
        <div class="row">
          <button type="button" class="outline" @click="reset()">{{ tr('输入其他短码') }}</button>
          <RouterLink to="/">{{ tr('返回 Orbit') }}</RouterLink>
        </div>
      </section>
      <template v-else>
        <section class="device-identity">
          <SquareTerminal class="device-icon" aria-hidden="true" />
          <h1 ref="heading" tabindex="-1">{{ request ? tr('确认 CLI 登录') : tr('登录 Orbit CLI') }}</h1>
          <template v-if="request">
            <p class="muted">{{ tr('请与终端核对短码。如果登录由他人发起，请拒绝。') }}</p>
            <div class="device-challenge" data-private>
              <div class="row">
                <span>{{ tr('验证短码') }}</span>
                <span role="timer" class="push" :class="{ late: remaining <= 60 }">
                  {{ tr('剩余') }} {{ countdown }}
                </span>
              </div>
              <code>{{ request.user_code }}</code>
            </div>
          </template>
          <p v-else class="muted" id="device-tip">
            {{ tr('只输入你自己在终端发起登录时看到的 8 位短码。请勿使用他人发来的短码。') }}
          </p>
          <HttpNotice>{{ tr('登录短码和授权信息') }}</HttpNotice>
          <dl>
            <template v-if="request">
              <dt>{{ tr('设备自报名称') }}</dt>
              <dd>
                <bdi>{{ request.device_name }}</bdi>
              </dd>
            </template>
            <dt>{{ tr('当前服务') }}</dt>
            <dd>
              <bdi>{{ service }}</bdi>
            </dd>
            <dt>{{ tr('当前账号') }}</dt>
            <dd class="row">
              <PersonMark :id="me.user.id" />
              <bdi>{{ accountLabel(me.user) }}</bdi>
            </dd>
          </dl>
          <button v-if="request" type="button" class="text" :disabled="!!busy" @click="reset()">
            {{ tr('重新输入短码') }}
          </button>
        </section>
        <DeviceGrant
          v-if="request"
          :device-name="request.device_name"
          :user-code="request.user_code"
          :projects="projects"
          :busy="busy"
          :error="error"
          @allow="decide"
          @reject="decide()"
          @select="error = ''"
        />
        <form
          v-else
          class="device-entry"
          data-private
          autocomplete="off"
          :aria-busy="!!busy"
          @submit.prevent="proceed"
        >
          <label
            >{{ tr('登录短码') }}
            <input
              ref="input"
              type="text"
              dir="ltr"
              autocomplete="off"
              autocapitalize="characters"
              :spellcheck="false"
              :value="code"
              :disabled="!!busy"
              :aria-invalid="!!error"
              aria-describedby="device-tip"
              placeholder="XXXX-XXXX"
              @input="enter"
              @drop.prevent
            />
          </label>
          <p v-if="error" role="alert" class="error">{{ error }}</p>
          <button type="submit" class="primary" :disabled="!!busy || code.length !== 9">
            {{ busy ? tr('正在核对…') : tr('继续') }}<ArrowRight aria-hidden="true" />
          </button>
        </form>
      </template>
    </div>
  </main>
</template>
