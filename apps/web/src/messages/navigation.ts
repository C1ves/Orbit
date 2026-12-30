import { tr } from '../i18n'
import type { SpaceRef } from '@orbit/contracts'
import type { Router } from 'vue-router'
import { board } from '../projects/data'
import { openTask } from '../projects/panels'
import { say } from '../shared/feedback'

export function openReference(router: Router, ref: SpaceRef) {
  const data = board.value
  if (!data || !ref.name || Number(router.currentRoute.value.params.p) !== data.project.id) {
    say(tr('引用的内容已不可用'))
    return
  }
  if (ref.kind === 'task') {
    if (data.tasks.some((t) => t.id === ref.id)) openTask(ref.id)
    else say(tr('引用的任务已不可用'))
    return
  }
  const base = '/' + data.project.id
  if (ref.kind === 'doc') {
    if (data.resources.some((d) => d.id === ref.id && d.kind === 'doc'))
      void router.push(base + '/doc/' + ref.id)
    else say(tr('引用的文档已不可用'))
    return
  }
  // Reuse the project file preview, including its download-only states.
  // Closing it restores the exact point in the discussion or task.
  const here = router.currentRoute.value
  void router.push({
    path: here.path,
    query: {
      ...here.query,
      file: String(ref.id),
      v: undefined,
      page: undefined,
      line: undefined,
      info: undefined,
    },
    state: { fileOverlay: true },
  })
}
