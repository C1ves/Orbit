import { tr } from '../i18n'
import { ref, computed, watch, inject, provide, onBeforeUnmount, type InjectionKey } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Attachment, Catalog, ChatChange, Scope, Thread, Hit } from '@orbit/contracts'
import {
  scopeRank,
  canForward,
  needsReceiverAcceptance,
  roomIdentity,
  type PiFeatures,
} from '@orbit/contracts'
import { published, useOutputs } from './outputs'
import { useHistory } from './history'
import { inkRef, transcription, useExpiredInk, useHandwriting } from './handwriting'
import { api, headersFor, HttpError, tabId } from '../shared/api'
import { confirmAction, errorMessage, say } from '../shared/feedback'
import { board, project, task, resource } from '../projects/data'
import { user } from '../auth/session'
import { choices, openTask } from '../projects/panels'
import { onProjectEvent } from '../projects/useProject'
import type { useLibrary } from '../files/library'
import { useFileGrants } from './fileGrants'

const key: InjectionKey<ReturnType<typeof createChat>> = Symbol()
export function provideChat(library: ReturnType<typeof useLibrary>) {
  const chat = createChat(library)
  provide(key, chat)
  return chat
}
export const useChat = () => inject(key)!
export const scopes = {
  get message() {
    return tr('仅消息与附件')
  },
  get project() {
    return tr('任务、文档与白板')
  },
  get discussion() {
    return tr('项目资料及评论')
  },
}
export const scopeDetails = (value: Scope) =>
  value === 'message' ? scopes.message : tr('项目名、') + scopes[value]
function createChat(library: ReturnType<typeof useLibrary>) {
  const route = useRoute(),
    router = useRouter()
  const base = project.value + '/assistant',
    p = board.value!.project.id
  const initial = board.value!.project
  const storage = 'orbit-chat:' + roomIdentity(user.value.id, initial) + ':' + p
  const handwriting = useHandwriting(base, p)
  const { ink } = handwriting
  const config = ref<Catalog>(),
    model = ref<number | null>(null),
    scope = ref<Scope>('project')
  const threads = ref<Thread[]>([]),
    thread = ref<number>()
  const prompt = ref(''),
    busy = ref(false),
    loading = ref(false),
    error = ref(''),
    historyError = ref(''),
    progress = ref('')
  const attachments = ref<Attachment[]>([]),
    carry = ref<number[]>([])
  const selected = computed(() => config.value?.models.find((m) => m.id === model.value))
  const canChat = computed(
    () => !!config.value && !config.value.reason && config.value.models.length > 0,
  )
  const canSeeHistory = computed(() => !!config.value?.hasHistory || threads.value.length > 0)
  const receiver = computed(() =>
    selected.value ? selected.value.id + ':' + selected.value.revision : '',
  )
  const mustReview = ref(false)
  const overrides = ref<Partial<PiFeatures>>({})
  const featureKey = () => storage + ':preferences:' + receiver.value
  const features = computed(() =>
    selected.value?.features ? { ...selected.value.features, ...overrides.value } : undefined,
  )
  function toggleFeature(name: keyof PiFeatures) {
    if (!features.value || busy.value) return
    overrides.value = { ...overrides.value, [name]: !features.value[name] }
    try {
      localStorage.setItem(featureKey(), JSON.stringify(overrides.value))
    } catch {
      /* Settings still apply to this tab. */
    }
  }
  function loadFeatures() {
    overrides.value = {}
    if (!receiver.value) return
    try {
      const stored = JSON.parse(localStorage.getItem(featureKey()) || '{}')
      for (const k of ['thinking', 'webSearch'] as const)
        if (typeof stored[k] === 'boolean') overrides.value[k] = stored[k]
    } catch {
      /* Ignore corrupt preferences. */
    }
  }
  const activeScope = computed(() => (selected.value && !selected.value.tools ? 'message' : scope.value))
  const fileGrants = useFileGrants(library, receiver, activeScope)
  const { files } = fileGrants
  // A selection starts one attachment-only exchange. An explicit choice of
  // message-only is different and remains in effect for the next conversation.
  let preferredScope: Scope = 'project'
  function changeScope(next: Scope) {
    preferredScope = next === 'message' ? 'message' : 'project'
    scope.value = next
  }
  const visible = computed(() => route.name === 'pi' || !!route.query.pi)
  watch(
    [visible, loading, library.pendingQuestion],
    ([show, wait, item]) => {
      if (!show || wait || !item) return
      library.pendingQuestion.value = undefined
      fileGrants.addFile(item)
      if (!thread.value && !prompt.value) scope.value = 'message'
    },
    { flush: 'post' },
  )
  const outputs = useOutputs(base, thread, receiver, activeScope)
  const historyPages = useHistory(base, thread, outputs, error)
  const { messages } = historyPages
  const expiredInk = useExpiredInk(messages, handwriting.active)
  watch([expiredInk, outputs.selected], ([expired, draft]) => {
    if (!expired.size) return
    const remove = draft && !published(draft) && expired.has(draft.message)
    const remaining = carry.value.filter((id) => !expired.has(id))
    if (!remove && remaining.length === carry.value.length) return
    if (remove) outputs.detach()
    carry.value = remaining
    say(tr('原笔迹已变更，已移除引用'))
  })
  const canvas = ref<number>()
  const currentCanvas = computed(() =>
    activeScope.value !== 'message' && canvas.value && resource(canvas.value)?.kind === 'canvas'
      ? canvas.value
      : undefined,
  )
  function locateCanvas() {
    const id = Number(route.params.resource)
    if (route.name === 'canvas' && route.query.pi && resource(id)?.kind === 'canvas') canvas.value = id
    else if (route.name !== 'pi') canvas.value = undefined
  }
  const previous = computed(() =>
    messages.value.filter(
      (m) =>
        m.id > 0 &&
        canForward(m, receiver.value) &&
        !expiredInk.value.has(m.id) &&
        (m.receiver !== receiver.value || scopeRank(m.data.scope) > scopeRank(activeScope.value)),
    ),
  )
  let controller: AbortController | undefined,
    sequence = 0,
    alive = true,
    refreshId = 0
  let confirming = false
  const draftKey = (id = thread.value) => storage + ':draft:' + (id || 'new')
  function clearDraft(key: string) {
    sessionStorage.removeItem(key)
    sessionStorage.removeItem(key + ':scope')
    sessionStorage.removeItem(key + ':receiver')
  }
  function saveDraft() {
    if (loading.value) return
    const key = draftKey()
    if (!prompt.value) return clearDraft(key)
    sessionStorage.setItem(key, prompt.value)
    // Remember the scope of this draft, never the permission to send it.
    sessionStorage.setItem(key + ':scope', activeScope.value)
    if (receiver.value && !mustReview.value) sessionStorage.setItem(key + ':receiver', receiver.value)
  }
  watch([prompt, scope], saveDraft, { flush: 'sync' })
  watch([receiver, scope], () => (carry.value = []))
  function setThread(id?: number) {
    thread.value = id
    if (!alive || Number(route.params.p) !== p || !visible.value) return
    void router.replace({
      path: route.path,
      query: { ...route.query, thread: id ? String(id) : undefined },
      state: { orbitPanel: !!history.state?.orbitPanel },
    })
  }
  async function catalog() {
    const id = ++refreshId
    try {
      const data = await api<Catalog>(base)
      if (id !== refreshId || !alive) return
      if (error.value && (error.value === config.value?.reason || error.value === data.reason))
        error.value = ''
      if (
        config.value &&
        config.value.lastReceiver &&
        config.value.lastReceiver !== data.lastReceiver &&
        prompt.value
      )
        mustReview.value = true
      config.value = data
      if (!data.models.some((m) => m.id === model.value))
        model.value =
          data.models.find((m) => m.id === data.defaultModel)?.id ?? data.models[0]?.id ?? null
      // Navigation only needs availability. Never fetch private titles on
      // other project surfaces until the conversation has been opened.
      if (!visible.value && !thread.value) return
      // A suspended tab can miss the delete event. Only reconcile the
      // conversation that was already open when this full list was requested.
      const open = thread.value
      const list = await api<Thread[]>(base + '/threads')
      if (id !== refreshId || !alive) return
      threads.value = list
      if (open && open === thread.value && !list.some((t) => t.id === open)) clearThread(open)
    } catch (e) {
      if (id === refreshId && alive) error.value = errorMessage(e)
    }
  }
  function refreshCatalog() {
    if (!busy.value) void catalog()
  }
  if (!visible.value) refreshCatalog()
  onProjectEvent('catalog-changed', refreshCatalog)
  const deferred = new Set<number>()
  let reconnect = false
  async function sync(message?: number, reconnecting = false) {
    if (busy.value || loading.value) {
      deferred.add(message ?? 0)
      reconnect ||= reconnecting
      return
    }
    const open = thread.value
    try {
      await historyPages.sync(message, reconnecting)
    } catch (e) {
      if (!alive || thread.value !== open) return
      if (open && !message && e instanceof HttpError && e.status === 404) clearThread(open)
      else if (visible.value) error.value = errorMessage(e)
    }
  }
  function catchUp() {
    if (!alive || busy.value || loading.value) return
    for (const message of deferred) void sync(message || undefined, !message && reconnect)
    deferred.clear()
    reconnect = false
  }
  function clearThread(id: number) {
    outputs.forget(id)
    historyPages.position.delete(id)
    clearDraft(draftKey(id))
    threads.value = threads.value.filter((t) => t.id !== id)
    if (config.value?.reason) {
      if (!visible.value) refreshCatalog()
      else config.value.hasHistory = threads.value.length > 0
    }
    if (thread.value === id) {
      controller?.abort()
      ++sequence
      loading.value = true
      deferred.clear()
      reconnect = false
      error.value = ''
      setThread()
      historyPages.reset()
      prompt.value = ''
      fileGrants.reset()
      attachments.value = []
      ink.value = undefined
      carry.value = []
      loading.value = false
    }
  }
  onProjectEvent('open', () => {
    if (config.value || error.value) refreshCatalog()
    if (thread.value) void sync(undefined, true)
  })
  onProjectEvent('assistant-changed', (event) => {
    if (!(event instanceof MessageEvent)) return
    const change = JSON.parse(event.data) as ChatChange
    if (change.origin === tabId) return
    if (change.deleted) {
      clearThread(change.thread)
      return
    }
    if (change.thread === thread.value) void sync(change.message)
    if (!change.message && (visible.value || config.value?.reason)) void catalog()
  })
  function restoreReference() {
    if (thread.value && !loading.value && receiver.value) void outputs.restore(messages.value)
  }
  watch(receiver, (value, prev) => {
    loadFeatures()
    if (!prev && value) restoreReference()
    if (prev && value !== prev) {
      mustReview.value = true
      const attached = !!(ink.value || attachments.value.length || files.value.length || canvas.value)
      if (ink.value) dropInk()
      fileGrants.reset()
      attachments.value = []
      canvas.value = undefined
      carry.value = []
      outputs.detach()
      if (attached) say(tr('接收方已变更，请重新选择附件'))
    }
  })
  function dropInk() {
    ink.value = undefined
    if (prompt.value === transcription()) prompt.value = ''
    if (!attachments.value.length && !prompt.value) scope.value = preferredScope
  }
  async function attachBoardInk() {
    const visibleBoard = handwriting.active.value
    if (!visibleBoard || loading.value || busy.value) return
    const selectedThread = thread.value
    loading.value = true
    try {
      const preview = await visibleBoard.preview()
      if (handwriting.active.value !== visibleBoard || selectedThread !== thread.value || !visible.value)
        return
      ink.value = preview
      scope.value = 'message'
      if (!prompt.value.trim()) prompt.value = transcription()
      error.value = ''
    } catch (e) {
      error.value = errorMessage(e)
    } finally {
      loading.value = false
      saveDraft()
      catchUp()
    }
  }
  async function choose(id?: number) {
    if (busy.value) return
    const ticket = ++sequence
    loading.value = true
    try {
      const list = id ? await historyPages.page(id) : undefined
      if (ticket !== sequence) return
      setThread(id)
      if (!id || route.name !== 'pi') canvas.value = undefined
      if (route.name !== 'pi') locateCanvas()
      historyPages.reset(list)
      fileGrants.reset()
      carry.value = []
      attachments.value = []
      ink.value = undefined
      error.value = ''
      prompt.value = sessionStorage.getItem(draftKey()) || ''
      if (prompt.value) {
        const saved = sessionStorage.getItem(draftKey() + ':scope')
        scope.value = saved === 'discussion' || saved === 'project' ? saved : 'message'
      } else if (!id) scope.value = preferredScope
    } catch (e) {
      if (ticket !== sequence) return
      if (id && e instanceof HttpError && e.status === 404) clearThread(id)
      error.value = errorMessage(e)
      // A failed switch must leave the draft and its references in the
      // original conversation, even when navigation came from the Back button.
      setThread(thread.value)
    } finally {
      if (ticket === sequence) {
        loading.value = false
        restoreReference()
        catchUp()
      }
    }
  }
  watch(
    () =>
      [
        route.name,
        route.query.pi,
        route.query.fromTask,
        route.query.thread,
        route.params.resource,
        choices.value,
      ] as const,
    async (val, old) => {
      if (!visible.value) {
        fileGrants.reset()
        canvas.value = undefined
        attachments.value = []
        if (ink.value) dropInk()
        carry.value = []
        return
      }
      if (!old || val[4] !== old[4] || (val[1] && !old[1])) locateCanvas()
      if (route.name === 'pi' && old?.[1] && thread.value === (Number(route.query.thread) || undefined))
        return
      const id = Number(route.query.thread) || undefined
      const from = Number(route.query.fromTask)
      const changed =
        !old || val[0] !== old[0] || val[1] !== old[1] || val[2] !== old[2] || val[5] !== old[5]
      if (changed) void catalog()
      if (!id && thread.value && route.name === 'pi') setThread(thread.value)
      if (!busy.value && !id && thread.value && route.query.pi && changed) {
        const last = messages.value.findLast((m) => m.role === 'user')
        if (from || choices.value.length || last?.data.attachments?.length || last?.data.ink)
          await choose()
      }
      const opening = !old || (old[0] !== 'pi' && !old[1])
      if (!busy.value && ((id && id !== thread.value) || (!id && !thread.value && opening)))
        await choose(id)
      if (!visible.value) return
      if (changed && !(old?.[0] === 'pi' && route.name === 'pi' && val[5] !== old[5])) {
        attachments.value =
          from && task(from) ? [{ task: from }] : choices.value.filter((c) => 'source' in c)
        ink.value = choices.value.find((c) => 'strokes' in c)
        if (ink.value && !prompt.value.trim()) prompt.value = transcription()
        if (attachments.value.length || ink.value) scope.value = 'message'
        else if (!prompt.value && (!old || !old[1] || old[2] || old[5]?.length))
          scope.value = preferredScope
      }
    },
    { immediate: true },
  )
  async function remove(id: number) {
    historyError.value = ''
    if (
      busy.value ||
      !(await confirmAction({
        title: tr('删除对话？'),
        subject: threads.value.find((t) => t.id === id)?.title,
        description: tr('消息和未发布的草稿将永久删除。已保存的文档和任务会保留。'),
        action: tr('确认删除'),
      })) ||
      !alive ||
      busy.value
    )
      return
    try {
      await api(base + '/threads/' + id, undefined, 'DELETE')
      clearThread(id)
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) clearThread(id)
      else historyError.value = errorMessage(e)
    }
  }
  function jump(h: Hit) {
    if (h.kind === 'file' && h.file) return void library.preview(h.file)
    if (h.kind === 'folder') return void router.push(library.folderPath(h.id))
    if (h.kind === 'task') {
      if (task(h.id)) openTask(h.id)
      else say(tr('任务已删除或不可访问'))
    } else if (resource(h.id))
      void router.push({ path: '/' + p + '/' + h.kind + '/' + h.id, query: { source: h.source } })
    else say(tr('来源已移除或不可访问'))
  }
  async function send() {
    const text = prompt.value.trim()
    if (
      confirming ||
      !text ||
      busy.value ||
      loading.value ||
      !config.value ||
      !selected.value ||
      config.value.reason
    )
      return
    if (ink.value && !selected.value.vision) return
    const snapshot = () => ({
      accessEpoch: initial.access_epoch,
      projectEpoch: initial.epoch,
      ...features.value,
      thread: thread.value,
      text,
      receiver: receiver.value,
      model: model.value,
      scope: activeScope.value,
      history: [...carry.value],
      reference: outputs.reference(),
      currentCanvas: currentCanvas.value,
      ink: ink.value && inkRef(ink.value),
      attachments: attachments.value.slice(),
      files: files.value.length ? files.value.slice() : undefined,
    })
    const request = snapshot()
    const draftReceiver = sessionStorage.getItem(draftKey() + ':receiver')
    const review =
      mustReview.value ||
      !!(draftReceiver && draftReceiver !== request.receiver) ||
      needsReceiverAcceptance(config.value, request.receiver, request.scope) ||
      !!request.history.length
    const modelName = selected.value.name
    if (review || files.value.length) {
      confirming = true
      const signature = JSON.stringify(request)
      const valid = () =>
        alive &&
        visible.value &&
        !busy.value &&
        !loading.value &&
        prompt.value.trim() === text &&
        signature === JSON.stringify(snapshot())
      const scope = [
        request.scope === 'message'
          ? tr('仅消息与所选附件')
          : tr('消息及按需读取的') + scopeDetails(request.scope),
        request.currentCanvas ? tr('当前白板') : '',
        request.attachments.length ? request.attachments.length + tr(' 项附件') : '',
        request.history.length ? request.history.length + tr(' 条转发消息') : '',
        request.ink ? tr('所选笔迹截图') : '',
        request.reference ? tr('当前引用') : '',
      ]
        .filter(Boolean)
        .join('、')
      try {
        if (!(await fileGrants.allow(selected.value, { review, scope }, valid)) || !valid()) return
      } finally {
        confirming = false
      }
    }
    const submission = { ...request, acceptedReceiver: review ? request.receiver : undefined }
    const signal = (controller = new AbortController()).signal
    busy.value = true
    progress.value = tr('连接中…')
    error.value = ''
    prompt.value = ''
    let started = false
    try {
      // A chat request travels over HTTP and can otherwise overtake a recent
      // erasure sent through the collaboration socket.
      const canvas = handwriting.active.value
      if (canvas && (request.scope !== 'message' || request.ink || request.thread)) {
        await canvas.waitForSync()
        if (request.ink && request.ink.fingerprint !== ink.value?.fingerprint)
          throw Error(tr('笔迹已变更，请重新选择'))
      }
      const response = await fetch('/api' + base + '/chat', {
        method: 'POST',
        body: JSON.stringify(submission),
        headers: headersFor(submission, base),
        signal,
      })
      if (!response.ok) throw Error((await response.json()).message)
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = '',
        completed = false
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value
        const lines = buffer.split('\n')
        buffer = lines.pop()!
        for (const line of lines) {
          const e = JSON.parse(line)
          if (e.error) throw Error(e.error)
          if (e.thread) {
            started = true
            mustReview.value = false
            if (config.value) {
              config.value.lastReceiver = request.receiver
              config.value.lastScope = request.scope
            }
            if (request.ink?.fingerprint === ink.value?.fingerprint) ink.value = undefined
            const previousDraft = draftKey()
            setThread(e.thread)
            if (prompt.value && previousDraft !== draftKey()) {
              clearDraft(previousDraft)
              saveDraft()
            }
            carry.value = []
            messages.value.push(e.user, {
              id: -e.user.id,
              role: 'assistant',
              body: '',
              receiver: request.receiver,
              created: new Date().toISOString(),
              data: { scope: request.scope, modelName },
            })
            progress.value = tr('正在回答…')
          }
          if (e.progress) progress.value = tr(e.progress)
          if (e.text) {
            progress.value = ''
            messages.value.at(-1)!.body += e.text
          }
          if (e.done) {
            messages.value[messages.value.length - 1] = e.done
            completed = true
          }
        }
      }
      if (!completed) throw Error(tr('连接中断，已保留收到的内容'))
    } catch (e) {
      if (!alive || (signal.aborted && request.thread && request.thread !== thread.value)) return
      const msg = signal.aborted ? tr('生成已停止') : errorMessage(e)
      if (!started) {
        error.value = msg
        if (!prompt.value && !(request.ink && !ink.value && text === transcription()))
          prompt.value = text
      } else {
        const pending = messages.value.at(-1)
        if (pending && pending.id < 0) pending.data.error = msg
        deferred.add(0)
      }
    } finally {
      busy.value = false
      progress.value = ''
      if (alive) void catalog()
      catchUp()
    }
  }
  async function retry() {
    const m = messages.value.findLast((m) => m.role === 'user')
    if (m) {
      if (m.receiver !== receiver.value) {
        mustReview.value = true
        say(tr('接收方已变更，请重新选择引用或输入消息'))
        return false
      }
      if (m.data.ink) {
        const id = thread.value
        try {
          const preview = await handwriting.preview(inkRef(m.data.ink))
          if (!alive || thread.value !== id || busy.value || !visible.value) return false
          ink.value = preview
        } catch (e) {
          error.value = errorMessage(e)
          return false
        }
      } else ink.value = undefined
      prompt.value = m.body
      attachments.value = m.data.attachments || []
      files.value = m.data.files?.slice() || []
      scope.value = m.data.scope
      return true
    }
  }
  async function grant(next: 'project' | 'discussion') {
    if (!(await retry())) return
    scope.value = next
    await send()
  }
  const stop = () => controller?.abort()
  onBeforeUnmount(() => {
    alive = false
    stop()
  })
  return {
    fileGrants,
    handwriting,
    expiredInk,
    attachBoardInk,
    dropInk,
    outputs,
    historyPages,
    currentCanvas,
    canvas,
    config,
    canChat,
    canSeeHistory,
    selected,
    features,
    toggleFeature,
    previous,
    model,
    scope,
    changeScope,
    attachments,
    threads,
    thread,
    messages,
    prompt,
    progress,
    carry,
    loading,
    busy,
    error,
    historyError,
    choose,
    remove,
    jump,
    send,
    stop,
    retry,
    catalog,
    grant,
  }
}
