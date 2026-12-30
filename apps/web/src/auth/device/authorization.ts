import { tr } from '../../i18n'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  roomIdentity,
  unsafeAgentName,
  type AgentPreset,
  type AgentScope,
  type Identity,
  type Project,
} from '@orbit/contracts'
import { api, HttpError } from '../../shared/api'
import { me } from '../session'
import { finishVerification, reauthenticate, verification } from '../reauth'

export type Approval = {
  project: number
  membership: string
  expectedManage: boolean
  name: string
  preset: AgentPreset
  extras: AgentScope[]
  days: number
}
type Inspection = {
  id: string
  user_code: string
  device_name: string
  expires: string
  server_time?: string
}
type Outcome = 'approved' | 'rejected' | 'expired' | 'handled'

export const manages = (p: Project) => p.role === 'owner' || p.role === 'admin'
export const invalidName = (value: string) =>
  value.length > 48 || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) || unsafeAgentName(value)

// Accept the CLI alphabet only. Never take a prefix of a longer pasted secret.
export function formatCode(value: string) {
  const letters = value.replace(/[ -]/g, '')
  if (!/^[BCDFGHJKLMNPQRSTVWXZ]{0,8}$/i.test(letters)) return
  const code = letters.toUpperCase()
  return code.length <= 4 ? code : code.slice(0, 4) + '-' + code.slice(4)
}

export function useAuthorization() {
  const request = shallowRef<Inspection & { deadline: number }>()
  const outcome = ref<Outcome>()
  const error = ref('')
  const busy = ref<'' | 'inspect' | 'verify' | 'allow' | 'reject'>('')
  const now = ref(Date.now())
  const projects = computed(() => me.value?.projects.filter((p) => !p.archived) ?? [])
  const remaining = computed(() => {
    if (!request.value) return 0
    return Math.max(0, Math.ceil((request.value.deadline - now.value) / 1000))
  })
  const countdown = computed(() => {
    const seconds = remaining.value
    return [Math.floor(seconds / 60), seconds % 60].map((v) => String(v).padStart(2, '0')).join(':')
  })
  let controller = new AbortController()
  let timer: number | undefined
  let prompt: typeof verification.value
  function reset(result?: Outcome) {
    window.clearInterval(timer)
    window.removeEventListener('focus', tick)
    document.removeEventListener('visibilitychange', tick)
    if (prompt && verification.value === prompt) finishVerification()
    prompt = undefined
    request.value = undefined
    outcome.value = result
    error.value = ''
  }
  function tick() {
    now.value = Date.now()
    // Once sent, the server decides whether a decision arrived in time.
    if (request.value && !remaining.value && (!busy.value || busy.value === 'verify')) reset('expired')
  }
  function dispose() {
    controller.abort()
    reset()
    busy.value = ''
  }
  watch(
    () => me.value?.user.id,
    () => {
      dispose()
      controller = new AbortController()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(dispose)

  async function refresh(signal: AbortSignal) {
    const identity = await api<Identity>('/me', undefined, 'GET', signal)
    if (signal.aborted || identity.user.id !== me.value?.user.id) return false
    me.value = identity
    return true
  }
  async function inspect(code: string) {
    if (
      !me.value ||
      busy.value ||
      request.value ||
      outcome.value ||
      code.length !== 9 ||
      formatCode(code) !== code
    )
      return
    const { signal } = controller
    busy.value = 'inspect'
    error.value = ''
    try {
      const { id, user_code, device_name, expires, server_time } = await api<Inspection>(
        '/device/inspect',
        { user_code: code },
        'POST',
        signal,
      )
      if (signal.aborted) return
      // Use the database clock for the remaining duration. Earlier servers
      // only supplied an absolute expiry. The server still decides validity.
      const received = Date.now()
      const lifetime = Date.parse(expires) - (server_time ? Date.parse(server_time) : received)
      const deadline = received + Math.min(lifetime, 600_000)
      if (
        !id ||
        formatCode(user_code) !== code ||
        !device_name.trim() ||
        invalidName(device_name) ||
        !Number.isFinite(deadline)
      ) {
        error.value = tr('无法核对设备信息，请在终端重新发起登录。')
        return
      }
      if (!(await refresh(signal))) return
      if (deadline <= Date.now()) return reset('expired')
      request.value = { id, user_code: code, device_name, expires, deadline }
      now.value = Date.now()
      timer = window.setInterval(tick, 1000)
      window.addEventListener('focus', tick)
      document.addEventListener('visibilitychange', tick)
    } catch (e) {
      if (!signal.aborted) report(e)
    } finally {
      if (!signal.aborted) busy.value = ''
    }
  }
  function report(e: unknown) {
    const status = e instanceof HttpError ? e.status : 0
    if (status === 410) return reset('expired')
    if (status === 409) return reset('handled')
    if (status === 429) error.value = tr('尝试次数过多，请稍后再试。')
    else if (status === 428) error.value = tr('未完成身份验证，请重新确认。')
    else if (status === 404 && request.value) reset('expired')
    else if (status === 400 && request.value) error.value = tr('请重新核对授权名称、权限和有效期。')
    else if (status === 404 || status === 400)
      error.value = tr('短码无效或已过期，请核对终端显示的短码。')
    else if (status === 403) error.value = tr('项目权限不足，请重新核对。')
    else error.value = tr('暂时无法连接服务，请检查网络后重试。')
  }
  function current(input: Approval) {
    const p = projects.value.find((item) => item.id === input.project)
    return p &&
      me.value &&
      input.membership === roomIdentity(me.value.user.id, p) &&
      input.expectedManage === manages(p)
      ? p
      : undefined
  }
  async function decide(input?: Approval) {
    tick()
    const source = request.value
    if (!me.value || busy.value || !source || verification.value) return
    const { signal } = controller
    error.value = ''
    const changed = tr('项目权限已变化，请重新选择项目和权限。')
    try {
      if (input) {
        const project = current(input)
        if (!project) {
          error.value = changed
          return
        }
        busy.value = 'verify'
        const verified = reauthenticate({
          subject: project.name,
          impact: tr('确认允许这台设备通过 Orbit CLI 访问所选项目。'),
          action: tr('验证并授权'),
        })
        prompt = verification.value
        if (!(await verified) || signal.aborted || request.value !== source) return
        prompt = undefined
        tick()
        if (request.value !== source) return
        if (!current(input)) {
          error.value = changed
          return
        }
      }
      busy.value = input ? 'allow' : 'reject'
      const result = await api<{ ok: true; approved: boolean }>(
        '/device/decision',
        {
          id: source.id,
          user_code: source.user_code,
          approve: !!input,
          ...input,
        },
        'POST',
        signal,
      )
      if (signal.aborted) return
      if (!result.ok || result.approved !== !!input) return reset('handled')
      reset(result.approved ? 'approved' : 'rejected')
    } catch (e) {
      if (signal.aborted) return
      if (input && e instanceof HttpError && [403, 404, 409].includes(e.status)) {
        // A membership change and an already completed request can both
        // conflict. A fresh project choice must precede any new decision.
        if (await refresh(signal).catch(() => false)) {
          if (!current(input)) {
            error.value = changed
            return
          }
        }
      }
      if (!signal.aborted) report(e)
    } finally {
      if (!signal.aborted) {
        busy.value = ''
        tick()
      }
    }
  }
  return { request, outcome, error, busy, projects, countdown, remaining, inspect, decide, reset }
}
