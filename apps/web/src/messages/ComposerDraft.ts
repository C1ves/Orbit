import { tr } from '../i18n'
import { computed, ref, onBeforeUnmount, watch } from 'vue'
import {
  messageLength,
  messageReferenceLimit,
  type SpaceMessage,
  type SpaceRef,
  type SpaceRefKey,
  type MessageSend,
  type MessageInput,
} from '@orbit/contracts'
import { randomUUID } from '../shared/browser'
import { errorMessage, say } from '../shared/feedback'
import { archived, resource, task } from '../projects/data'
import { useLibrary } from '../files/library'

export type ComposerOptions = {
  items: SpaceMessage[]
  online: boolean
  send: (input: MessageSend) => Promise<SpaceMessage>
  edit: (item: SpaceMessage, input: MessageInput) => Promise<SpaceMessage>
}

type Draft = {
  body: string
  refs: SpaceRefKey[]
  pending: string[]
  reply?: number
  editing?: SpaceMessage
}
const fresh = (): Draft => ({ body: '', refs: [], pending: [] })
function insert(draft: Draft, item: SpaceRefKey) {
  if (!draft.refs.some((r) => r.kind === item.kind && r.id === item.id))
    draft.refs.push({ kind: item.kind, id: item.id })
}

// Drafts stay with this mounted project and membership only. Keep an unsent
// reply and its attachments intact while editing a previous message.
export function useComposer(room: ComposerOptions) {
  const normal = ref<Draft>(fresh())
  const revision = ref<Draft>()
  const draft = computed(() => revision.value ?? normal.value)
  const editing = computed(() => draft.value.editing)
  const active = computed(() => editing.value?.id ?? draft.value.reply)
  const source = computed(() => room.items.find((m) => m.id === active.value))
  const busy = ref(false)
  const error = ref('')
  const editable = computed(
    () => room.online && !archived.value && !busy.value && (!editing.value || !!source.value),
  )
  const { uploads, entry } = useLibrary()
  const { queue: jobs } = uploads
  const remaining = computed(
    () => messageReferenceLimit - draft.value.refs.length - draft.value.pending.length,
  )
  const selected = computed<SpaceRef[]>(() =>
    draft.value.refs.map((r) => {
      if (r.kind === 'doc') return { ...r, name: resource(r.id)?.name ?? null }
      if (r.kind === 'task') {
        const row = task(r.id)
        return { ...r, name: row?.title ?? null, num: row?.num }
      }
      const file = entry(r.id)
      return { ...r, name: file && !file.trashed ? file.name : null }
    }),
  )
  const transfers = computed(() => jobs.value.filter((j) => draft.value.pending.includes(j.key)))
  const outdated = computed(
    () => !!editing.value && !!source.value && editing.value.version !== source.value.version,
  )
  const blocked = computed(() => {
    if (!room.online || archived.value || busy.value) return ''
    if (active.value && !source.value) return tr('原消息不在当前记录中，请先回到原消息。')
    if (source.value?.withdrawn) return tr('原消息已撤回，请先取消回复。')
    if (outdated.value) return tr('这条消息已在别处修改。请先复制要保留的文字，再重新载入。')
    if (selected.value.some((r) => !r.name)) return tr('有引用暂不可用，请检查或移除后再发送。')
    if (draft.value.body.length > messageLength) return tr('消息太长，请分段发送。')
    if (transfers.value.some((j) => !['sending', 'waiting', 'done'].includes(j.state)))
      return tr('请处理上传记录，或移除未成功上传的引用。')
    return ''
  })
  const canSend = computed(
    () =>
      editable.value &&
      !blocked.value &&
      !draft.value.pending.length &&
      (!!draft.value.body.trim() || !!draft.value.refs.length),
  )
  let mounted = true
  onBeforeUnmount(() => {
    mounted = false
  })

  // Use the existing project upload queue. Attach the server's *file id* on
  // success, including after a duplicate-name decision. Never match by name.
  function upload(files: File[]) {
    if (!editable.value || !files.length) return
    if (files.length > remaining.value) {
      error.value =
        tr('每条消息最多引用 ') +
        messageReferenceLimit +
        tr(' 项，本次还能添加 ') +
        remaining.value +
        tr(' 项。')
      return
    }
    error.value = ''
    draft.value.pending.push(...uploads.add(files))
  }
  watch(
    () => jobs.value.map((j) => [j.key, j.state, j.result?.id] as const),
    (rows) => {
      const status = new Map(rows.map((r) => [r[0], r]))
      for (const d of [normal.value, revision.value]) {
        if (!d?.pending.length) continue
        d.pending = d.pending.filter((key) => {
          const job = status.get(key)
          if (!job || job[1] === 'cancelled') return false
          if (job[1] !== 'done' || !job[2]) return true
          insert(d, { kind: 'file', id: job[2] })
          return false
        })
      }
    },
  )

  function removeUpload(key: string) {
    const job = jobs.value.find((j) => j.key === key)
    if (!job) return
    if (job.state === 'sending' || job.state === 'waiting') uploads.cancel(job)
    else uploads.remove(job)
    draft.value.pending = draft.value.pending.filter((k) => k !== key)
  }
  function attach(item: SpaceRefKey) {
    if (!editable.value || remaining.value <= 0) return
    insert(draft.value, item)
    error.value = ''
  }
  function begin(item: SpaceMessage, action: 'reply' | 'edit') {
    if (!editable.value || item.withdrawn) return false
    if (editing.value) {
      say(tr('请先保存或取消当前编辑'))
      return false
    }
    error.value = ''
    if (action === 'reply') normal.value.reply = item.id
    else
      revision.value = {
        editing: item,
        body: item.body,
        refs: item.refs.map(({ id, kind }) => ({ id, kind })),
        pending: [],
      }
    return true
  }
  function cancel() {
    if (busy.value) return
    if (editing.value) revision.value = undefined
    else normal.value.reply = undefined
    error.value = ''
  }
  function reload() {
    const current = source.value
    if (!current || current.withdrawn || !editable.value) return
    cancel()
    begin(current, 'edit')
  }
  watch(
    () => [source.value?.withdrawn, busy.value],
    () => {
      if (!busy.value && editing.value && source.value?.withdrawn) {
        cancel()
        say(tr('这条消息已撤回，已退出编辑'))
      }
    },
  )

  let last: { content: string; key: string } | undefined
  async function submit() {
    if (!canSend.value) return false
    const current = draft.value
    const input = { body: current.body.trim(), refs: current.refs.map(({ kind, id }) => ({ kind, id })) }
    busy.value = true
    error.value = ''
    try {
      if (current.editing) {
        await room.edit(current.editing, input)
        revision.value = undefined
      } else {
        const post = { ...input, reply: current.reply }
        const content = JSON.stringify(post)
        // A lost response must not turn a retry into a second message.
        if (last?.content !== content) last = { content, key: randomUUID() }
        await room.send({ ...post, key: last.key })
        normal.value = fresh()
        last = undefined
      }
      return mounted
    } catch (e) {
      if (mounted) error.value = errorMessage(e)
      return false
    } finally {
      busy.value = false
    }
  }
  return {
    draft,
    editing,
    active,
    source,
    busy,
    editable,
    remaining,
    selected,
    transfers,
    blocked,
    outdated,
    error,
    canSend,
    upload,
    removeUpload,
    attach,
    begin,
    cancel,
    reload,
    submit,
  }
}
