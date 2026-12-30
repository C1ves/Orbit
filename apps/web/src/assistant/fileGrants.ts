import { tr } from '../i18n'
import { computed, ref, watch, type Ref } from 'vue'
import type { Catalog, FileAccess, Scope } from '@orbit/contracts'
import type { useLibrary } from '../files/library'
import { confirmAction, say } from '../shared/feedback'

type Model = Catalog['models'][number]
type Library = ReturnType<typeof useLibrary>
const key = (grant: FileAccess) =>
  'folder' in grant ? 'd' + grant.folder : 'f' + grant.file + ':' + (grant.version || '*')

export function useFileGrants(
  lib: Library,
  receiver: Readonly<Ref<string>>,
  scope: Readonly<Ref<Scope>>,
) {
  const files = ref<FileAccess[]>([])
  const editions = ref(new Map<number, number>())
  const previous = new Set<string>()
  const current = computed(() => files.value.map(key).sort().join('|'))
  const reset = () => {
    files.value = []
    previous.clear()
  }
  watch(receiver, () => previous.clear(), { flush: 'sync' })
  watch(
    current,
    () => {
      const keys = new Set(files.value.map(key))
      for (const id of previous) if (!keys.has(id)) previous.delete(id)
    },
    { flush: 'sync' },
  )
  function addFile(item: FileAccess) {
    const next = files.value.filter(
      (g) => !('file' in g && 'file' in item && g.file === item.file) && key(g) !== key(item),
    )
    if (next.length >= 64) return say(tr('每次最多选择 64 项文件或目录'))
    if ('version' in item && item.version) {
      const row = lib.entry(item.file)
      if (row?.version === item.version) editions.value.set(item.version, row.number!)
      else
        void lib
          .versions(item.file)
          .then((list) => {
            for (const v of list) editions.value.set(v.id, v.number)
          })
          .catch(() => {})
    }
    files.value = [...next, item]
  }
  function describe(a: FileAccess) {
    const name = lib.rightsLabel(a)
    if ('folder' in a) return name
    if (a.version) {
      const edition = editions.value.get(a.version)
      return (
        name +
        (edition ? tr(' · 仅 v') + edition : tr(' · 仅指定版本')) +
        (a.page ? ' · ' + tr('第 {0} 页', a.page) : a.line ? ' · ' + tr('第 {0} 行', a.line) : '')
      )
    }
    return name + tr(' · 全部版本')
  }
  const permission = (a: FileAccess) => {
    if ('folder' in a) return lib.rightsLabel(a) + tr('（含子目录、后续新增文件和历史版本）')
    return describe(a) + (a.version ? tr('（可读取整版）') : '')
  }
  async function allow(model: Model, request: { review: boolean; scope: string }, valid: () => boolean) {
    if (files.value.length && !model.tools) {
      say(tr('当前模型不支持读取共享文件'))
      return false
    }
    const signature = receiver.value + '/' + scope.value + '/' + current.value
    const approved = files.value.every((a) => previous.has(key(a)))
    if (approved && !request.review) return true
    const withFiles = files.value.length > 0
    const ok = await confirmAction({
      title: withFiles ? tr('允许 Pi 读取共享文件？') : tr('确认本次发送范围'),
      subject:
        model.provider +
        ' · ' +
        model.name +
        (model.name !== model.upstream ? ' (' + model.upstream + ')' : ''),
      tone: 'primary',
      description:
        request.scope +
        (withFiles
          ? tr('\n\n按需发送以下文件的名称和内容。移除附件后停止读取。\n') +
            files.value.map(permission).join('\n')
          : ''),
      action: withFiles ? tr('授权并发送') : tr('确认并发送'),
    })
    if (!ok || !valid() || receiver.value + '/' + scope.value + '/' + current.value !== signature)
      return false
    for (const a of files.value) previous.add(key(a))
    return true
  }
  return { files, addFile, describe, reset, allow }
}
