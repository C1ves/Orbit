<script setup lang="ts">
import { tr } from '../i18n'

import { archived } from '../projects/data'
import { useToolbar } from '../projects/panels'
const toolbar = useToolbar()
import { computed, defineAsyncComponent, ref } from 'vue'
import { useActionPopup } from '../shared/actionPopup'
import { stepTools } from './toolNavigation'
import { offline } from '../desktop/status'
import DocumentOutline from '../documents/DocumentOutline.vue'
import {
  CircleAlert,
  CloudCheck,
  CloudOff,
  CloudUpload,
  HardDrive,
  Ellipsis,
  History,
  MessageCircle,
  FileCode,
  Download,
  Link2,
  Paperclip,
  Upload,
  Undo2,
  Redo2,
  FileText,
} from '@lucide/vue'
import type { Resource } from '@orbit/contracts'
import Avatar from '../shared/Avatar.vue'
import { useRoom } from './useRoom'
const DocumentView = defineAsyncComponent(() => import('../documents/DocumentView.vue'))
const CanvasView = defineAsyncComponent(() => import('../canvas/CanvasView.vue'))
const props = defineProps<{ resource: Resource }>()
const room = useRoom(props.resource.id)
const { peers, status, saved, ready, online, failed, diskFailure } = room
const local = computed(() => ready.value && offline.value && !diskFailure.value && !failed.value)
const exportLabel = computed(() =>
  props.resource.kind === 'doc' ? tr('导出当前文档') : tr('导出当前白板'),
)
const editor = ref(),
  opened = ref(false)
const {
  trigger: more,
  panel: menu,
  key: step,
  id: popupId,
} = useActionPopup(opened, 'bottom', {
  align: 'end',
  minWidth: 240,
  maxHeight: 640,
})
</script>
<template>
  <Teleport v-if="toolbar" :to="toolbar"
    ><div class="resource-row row">
      <slot />
      <div v-if="resource.kind === 'canvas' && !archived" class="board-actions">
        <slot name="actions" />
      </div>
      <div class="resource-activity push">
        <span v-if="resource.kind === 'canvas' && peers.length && online" class="stack">
          <Avatar v-for="({ user }, i) in peers.slice(0, 4)" :key="i" :id="user.id" :name="user.name" />
        </span>
        <div class="doc-peers" v-else-if="peers.length && online">
          <button
            class="icon"
            v-for="(p, i) in peers.slice(0, 4)"
            :key="i"
            :title="tr('定位到 ') + p.user.name"
            :aria-label="tr('定位到 ') + p.user.name"
            @click="editor?.follow(p)"
          >
            <Avatar :id="p.user.id" :name="p.user.name" />
            <span v-if="peers.length <= 2" class="peer-name ellipsis">{{ p.user.name }}</span>
          </button>
        </div>
        <span
          role="status"
          :aria-label="status"
          :title="status"
          :class="[
            'sync',
            {
              success: saved && online && !diskFailure,
              error: diskFailure || failed || !online,
              local,
            },
          ]"
        >
          <CircleAlert v-if="diskFailure" />
          <HardDrive v-else-if="local" />
          <CloudOff v-else-if="failed || !online" />
          <CloudCheck v-else-if="saved" />
          <CloudUpload v-else />
          <span class="status-label ellipsis">{{ status }}</span>
        </span>
        <button
          v-if="diskFailure"
          class="icon"
          :aria-label="exportLabel"
          :title="exportLabel"
          @click="room.exportCopy()"
        >
          <Download />
        </button>
        <button v-if="failed" class="text" @click="room.provider.sendStateless('retry')">
          {{ tr('重试') }}
        </button>
      </div>
      <div class="doc-controls" v-if="resource.kind === 'doc' && ready && editor">
        <div
          class="doc-mode editor-toggle"
          role="group"
          :aria-label="tr('编辑模式')"
          @keydown="stepTools"
        >
          <button
            :aria-label="editor.raw ? tr('返回正文') : tr('正文模式')"
            :aria-pressed="!editor.raw"
            :title="tr('正文模式')"
            @click="editor.raw && editor.command('toggle')"
          >
            <FileText />{{ tr('正文') }}
          </button>
          <button
            :aria-label="tr('源码模式')"
            :aria-pressed="editor.raw"
            :title="tr('Markdown 源码')"
            @click="!editor.raw && editor.command('toggle')"
          >
            <FileCode />{{ tr('源码') }}
          </button>
        </div>
        <DocumentOutline :load="editor.outline" @jump="editor.jumpToHeading" />
        <button
          v-if="!archived && !editor.historyOpen"
          class="icon doc-shortcut"
          :title="tr('上传到共享文件并引用')"
          :aria-label="tr('上传文档附件')"
          @click="editor.command('upload')"
        >
          <Paperclip />
        </button>
        <button
          class="icon doc-shortcut"
          :title="tr('文档评论')"
          :aria-label="tr('打开文档评论')"
          @click="editor.command('notes')"
        >
          <MessageCircle />
        </button>
        <button
          class="icon doc-shortcut"
          :title="tr('版本历史')"
          :aria-label="tr('打开版本历史')"
          @click="editor.command('history')"
        >
          <History />
        </button>
      </div>
      <div class="doc-options" v-if="resource.kind === 'doc'" @keydown="step">
        <button
          class="icon"
          :title="tr('更多')"
          :aria-label="tr('更多')"
          ref="more"
          :aria-expanded="opened"
          :aria-controls="opened ? popupId : undefined"
          :disabled="!ready || !editor"
          @click="opened = !opened"
        >
          <Ellipsis />
        </button>
        <div
          v-if="opened"
          ref="menu"
          :id="popupId"
          role="group"
          :aria-label="tr('文档操作')"
          data-orbit-popup
          popover="manual"
          class="document-menu"
          @click="opened = false"
        >
          <slot v-if="!archived" name="actions" />
          <hr v-if="!archived" />
          <button v-if="!archived" @click="editor.command('task')"><Link2 />{{ tr('引用任务') }}</button>
          <button v-if="!archived && !editor?.historyOpen" @click="editor.command('upload')">
            <Upload />{{ tr('上传附件') }}
          </button>
          <button v-if="!archived" @click="editor.command('file')">
            <Paperclip />{{ tr('插入共享文件') }}
          </button>
          <button @click="editor.command('notes')"><MessageCircle />{{ tr('文档评论') }}</button>
          <button @click="editor.command('history')"><History />{{ tr('版本历史') }}</button>
          <hr />
          <button v-if="!archived" @click="editor.command('undo')">
            <Undo2 />{{ tr('撤销') }}<kbd aria-hidden="true">Ctrl Z</kbd>
          </button>
          <button v-if="!archived" @click="editor.command('redo')">
            <Redo2 />{{ tr('重做') }}<kbd aria-hidden="true">Ctrl Shift Z</kbd>
          </button>
          <button v-if="editor?.raw" @click="editor.command('toggle')">
            <FileText />{{ tr('切换至正文') }}
          </button>
          <button v-else @click="editor?.command('toggle')">
            <FileCode />{{ tr('Markdown 源码') }}
          </button>
          <button @click="editor.command('download')"><Download />{{ tr('导出 Markdown') }}</button>
          <div v-if="peers.length && online" class="menu-peers">
            <hr />
            <button
              v-for="(p, i) in peers"
              :key="i"
              :aria-label="tr('跳转到 ') + p.user.name"
              @click="editor?.follow(p)"
            >
              <Avatar :id="p.user.id" :name="p.user.name" />
              <span class="ellipsis">{{ tr('跳转到') }} {{ p.user.name }}</span>
            </button>
          </div>
        </div>
      </div>
    </div></Teleport
  >
  <component
    v-if="ready"
    ref="editor"
    :is="resource.kind === 'doc' ? DocumentView : CanvasView"
    :room="room"
    :id="resource.id"
  />
  <div v-else class="connecting muted">{{ status }}</div>
</template>
