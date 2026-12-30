<script setup lang="ts">
import { tr } from '../i18n'

import { ref } from 'vue'
import { Ellipsis } from '@lucide/vue'
import { useRouter } from 'vue-router'
import type { Project } from '@orbit/contracts'
import { messagesOnline } from '../messages/inbox'
import { BoardIcon, DocumentIcon, CanvasIcon, LibraryIcon, DiscussionIcon } from '../shared/productIcons'
import { useActionPopup } from '../shared/actionPopup'

const props = defineProps<{ project: Project }>()
const open = ref(false)
const { trigger, panel, key, id } = useActionPopup(open, 'bottom', { align: 'end', minWidth: 164 })
const router = useRouter()
const destinations = [
  ['board', '任务看板', BoardIcon],
  ['doc', '协作文档', DocumentIcon],
  ['canvas', '在线白板', CanvasIcon],
  ['files', '共享文件', LibraryIcon],
  ['discussion', '项目交流', DiscussionIcon],
] as const

function visit(route: string) {
  open.value = false
  return router.push('/' + props.project.id + '/' + route)
}
</script>
<template>
  <div @keydown="key" class="project-actions">
    <button
      class="icon"
      type="button"
      ref="trigger"
      :aria-label="tr('项目操作，项目 #') + project.id"
      :aria-description="project.name"
      :title="tr('项目操作')"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click="open = !open"
    >
      <Ellipsis />
    </button>
    <div
      v-if="open"
      :id="id"
      ref="panel"
      role="group"
      :aria-label="tr('项目操作')"
      class="destinations popover actions-card"
      popover="manual"
      data-orbit-popup
    >
      <button
        v-for="[route, label, icon] in destinations"
        :key="route"
        :data-destination="route"
        :disabled="route === 'discussion' && !messagesOnline"
        @click="visit(route)"
      >
        <component :is="icon" />{{ tr(label) }}
      </button>
    </div>
  </div>
</template>
