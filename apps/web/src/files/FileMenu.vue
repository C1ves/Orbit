<script setup lang="ts">
import { tr } from '../i18n'

import { ref } from 'vue'
import {
  Ellipsis,
  FolderInput,
  FileUp,
  Pencil,
  Trash2,
  RotateCcw,
  History,
  Link2,
  Download,
  FolderOpen,
  HardDriveDownload,
  HardDrive,
} from '@lucide/vue'
import type { FileEntry } from '@orbit/contracts'
import { attempt } from '../shared/feedback'
import { useActionPopup } from '../shared/actionPopup'
import { useLibrary } from './library'
const { row } = defineProps<{ row: FileEntry }>()
const emit = defineEmits<{ rename: []; move: []; open: []; history: [] }>()
const { organize, copyLink, download, uploads, manage, local } = useLibrary()
import { offline } from '../desktop/status'
const opened = ref(false)
const { trigger, panel, key, id } = useActionPopup(opened, 'bottom', { align: 'end', minWidth: 176 })
</script>
<template>
  <div class="file-menu" @keydown="key" @click.stop>
    <button
      class="icon"
      :aria-label="tr('更多操作 · ') + row.name"
      :title="tr('更多操作')"
      ref="trigger"
      :aria-expanded="opened"
      :aria-controls="opened ? id : undefined"
      @click="opened = !opened"
    >
      <Ellipsis />
    </button>
    <div
      v-if="opened"
      :id="id"
      ref="panel"
      popover="manual"
      data-orbit-popup
      class="popover actions-card"
      role="group"
      :aria-label="tr('文件操作')"
      @click="opened = false"
    >
      <template v-if="row.trashed">
        <button :disabled="!manage(row)" @click="attempt(() => organize('restore', [row]))">
          <RotateCcw />{{ tr('恢复') }}
        </button>
        <button class="danger" :disabled="!manage(row)" @click="attempt(() => organize('purge', [row]))">
          <Trash2 />{{ tr('永久删除') }}
        </button>
      </template>
      <template v-else>
        <button v-if="row.kind === 'folder'" @click="emit('open')">
          <FolderOpen />{{ tr('打开文件夹') }}
        </button>
        <template v-else>
          <button @click="emit('history')"><History />{{ tr('版本与详情') }}</button>
          <button @click="attempt(() => copyLink({ file: row.id }))">
            <Link2 />{{ tr('复制文件链接') }}
          </button>
          <button :disabled="offline && !local?.prepared(row)" @click="download(row.id, row.version)">
            <Download />{{ tr('下载') }}
          </button>
          <button v-if="local?.errors.has(row.id)" :disabled="offline" @click="local.retry(row)">
            <RotateCcw />{{ tr('重试离线下载') }}
          </button>
          <button
            v-if="local"
            :disabled="local.loading.value || (offline && !local.pins.has(row.id))"
            @click="attempt(() => local!.toggle(row))"
          >
            <template v-if="local.pins.has(row.id)"><HardDrive />{{ tr('移除离线副本') }}</template>
            <template v-else><HardDriveDownload />{{ tr('保留离线副本') }}</template>
          </button>
          <button v-if="manage(row)" @click="uploads.choose({ target: row.id, base: row.version! })">
            <FileUp />{{ tr('上传新版本') }}
          </button>
        </template>
        <template v-if="manage(row)">
          <div class="action-gap"></div>
          <button @click="emit('rename')"><Pencil />{{ tr('重命名') }}</button>
          <button @click="emit('move')"><FolderInput />{{ tr('移动到') }}</button>
          <button class="danger" @click="attempt(() => organize('trash', [row]))">
            <Trash2 />{{ tr('移至回收站') }}
          </button>
        </template>
      </template>
    </div>
  </div>
</template>
<style scoped>
.file-menu .danger {
  color: var(--red);
}
</style>
