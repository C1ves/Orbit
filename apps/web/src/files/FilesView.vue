<script setup lang="ts">
import { tr } from '../i18n'

import { archived } from '../projects/data'
import { computed, nextTick } from 'vue'
import {
  Search,
  Upload,
  FolderPlus,
  List,
  FolderInput,
  ChevronLeft,
  ChevronRight,
  X,
  Check,
  RotateCcw,
  ArchiveRestore,
  ArrowUpDown,
  Filter,
  CloudUpload,
  CheckCheck,
  CircleCheck,
  Cloud,
  HardDriveDownload,
} from '@lucide/vue'
import { canPreview, type FileEntry } from '@orbit/contracts'
import { useToolbar } from '../projects/panels'
import { who } from '../projects/data'
import { dateTime, attempt } from '../shared/feedback'
import { BinIcon, CardsIcon, HistoryIcon, LibraryIcon } from '../shared/productIcons'
import Dialog from '../shared/Dialog.vue'
import SingleSelect from '../shared/SingleSelect.vue'
import PersonMark from '../shared/PersonMark.vue'
import FileCover from './FileCover.vue'
import FileIcon from './FileIcon.vue'
import FileName from './FileName.vue'
import FileMenu from './FileMenu.vue'
import FolderArt from './FolderArt.vue'
import { size } from './library'
import { useBrowser } from './useBrowser'
import './files.css'
const toolbar = useToolbar()
const {
  lib,
  view,
  order,
  name,
  selecting,
  folder,
  trash,
  recent,
  type,
  scroll,
  filters,
  filtered,
  selected,
  allMine,
  trail,
  isPlain,
  clear,
  go,
  open,
  toggle,
  editor,
  saving,
  formError,
  edit,
  submit,
  move,
  target,
  dropping,
  dragStart,
  dragOver,
  leave,
  drop,
  keydown,
  saveScroll,
  subtitle,
} = useBrowser()
const { ready, error, refresh, entry, manage, uploads, organize, content, preview, library } = lib
const missing = computed(() => folder.value && (!entry(folder.value) || entry(folder.value)?.trashed))
const options = [
  {
    get label() {
      return tr('最近更新')
    },
    value: 'recent',
  },
  {
    get label() {
      return tr('名称')
    },
    value: 'name',
  },
  {
    get label() {
      return tr('文件大小')
    },
    value: 'size',
  },
]
const sections = [
  {
    get label() {
      return tr('全部文件')
    },
    path: '',
    icon: LibraryIcon,
  },
  {
    get label() {
      return tr('最近使用')
    },
    path: 'recent',
    icon: HistoryIcon,
  },
  {
    get label() {
      return tr('回收站')
    },
    path: 'trash',
    icon: BinIcon,
  },
]
const section = computed(() => (trash.value ? 2 : recent.value ? 1 : 0))
const searching = computed(() => !!name.value.trim() || type.value !== 'all')
const summary = computed(() => {
  if (!ready.value || error.value || missing.value) return ''
  if (searching.value) return tr('找到 ') + filtered.value.length + tr(' 项')
  const folders = filtered.value.filter((e) => e.kind === 'folder').length
  const files = filtered.value.length - folders
  if (!folders || !files) return filtered.value.length + (folders ? tr(' 个文件夹') : tr(' 个文件'))
  return folders + tr(' 个文件夹 · ') + files + tr(' 个文件')
})
const limit = computed(() => tr('支持所有文件类型，单个文件最大 ') + size(library.value.maxBytes))
const destination = computed(() => entry(target.value || folder.value)?.name || tr('共享文件'))

// The same file can be at a different scroll offset in each layout.
async function changeView(layout: typeof view.value) {
  if (view.value === layout) return
  const pane = scroll.value
  if (!pane || !pane.scrollTop) {
    view.value = layout
    return
  }
  const top = () =>
    pane.getBoundingClientRect().top +
    (pane.querySelector<HTMLElement>('.library-list-header')?.offsetHeight || 0)
  const start = top()
  const atEnd = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1
  const anchor = Array.from(pane.querySelectorAll<HTMLElement>('.file-item')).find(
    (item) => item.getBoundingClientRect().bottom > start + 32,
  )
  view.value = layout
  await nextTick()
  if (view.value !== layout || !anchor?.isConnected || pane !== scroll.value) return
  if (atEnd) pane.scrollTop = pane.scrollHeight
  else pane.scrollTop += anchor.getBoundingClientRect().top - top()
  saveScroll()
}
function thumbnail(e: FileEntry) {
  if (!e.trashed && e.kind === 'image' && e.version && canPreview(e.kind, e.mime))
    return content(e.id, e.version, 'thumb')
}
function menuHistory(file: number) {
  void preview({ file }, true)
}
</script>
<template>
  <main
    class="files-browser"
    :class="{ 'drop-active': dropping }"
    @keydown="keydown"
    @dragover="dragOver($event, null)"
    @dragend="leave"
    @dragleave="!($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node) && leave()"
    @drop.prevent="drop($event)"
  >
    <Teleport v-if="toolbar" :to="toolbar">
      <div class="files-heading row">
        <h1>{{ tr('共享文件') }}</h1>
        <div class="push row" v-if="!trash && !missing && !archived">
          <button
            class="outline new-folder"
            :aria-label="tr('新建文件夹')"
            :title="tr('新建文件夹')"
            @click="edit()"
          >
            <FolderPlus /><span>{{ tr('新建文件夹') }}</span>
          </button>
          <button
            class="primary"
            :aria-label="tr('上传文件')"
            :title="tr('单个文件最大 ') + size(library.maxBytes)"
            @click="uploads.choose({ parent: folder })"
          >
            <Upload /><span>{{ tr('上传文件') }}</span>
          </button>
        </div>
      </div>
    </Teleport>
    <div class="file-tools">
      <div
        class="file-shortcuts"
        role="group"
        :aria-label="tr('文件位置')"
        :style="{ '--section': section }"
      >
        <button
          v-for="(s, index) in sections"
          :key="s.path"
          :aria-pressed="section === index"
          @click="go(s.path)"
        >
          <component :is="s.icon" />{{ s.label }}
        </button>
      </div>
      <label class="library-query"
        ><Search /><input
          v-model="name"
          type="search"
          :placeholder="tr('搜索文件')"
          :aria-label="tr('搜索文件')"
          @keydown.esc.stop="name = ''"
      /></label>
    </div>
    <div v-if="selecting.length" class="library-options selected-files row">
      <button class="icon" :aria-label="tr('取消选择')" @click="selecting = []"><X /></button>
      <b role="status">{{ tr('已选') }} {{ selected.length }} {{ tr('项') }}</b>
      <button
        class="icon"
        :title="tr('全选')"
        :aria-label="tr('全选')"
        @click="selecting = filtered.map((e) => e.id)"
      >
        <CheckCheck />
      </button>
      <span class="push"></span>
      <template v-if="trash">
        <button
          :disabled="!allMine"
          @click="attempt(() => organize('restore', selected))"
          :aria-label="tr('恢复所选')"
        >
          <ArchiveRestore /><span>{{ tr('恢复') }}</span>
        </button>
        <button
          class="danger"
          :disabled="!allMine"
          @click="attempt(() => organize('purge', selected))"
          :aria-label="tr('永久删除所选')"
        >
          <BinIcon /><span>{{ tr('永久删除') }}</span>
        </button>
      </template>
      <template v-else>
        <button :disabled="!allMine" :aria-label="tr('移动所选')" @click="move(selected)">
          <FolderInput /><span>{{ tr('移动') }}</span>
        </button>
        <button
          :disabled="!allMine"
          :aria-label="tr('移至回收站')"
          @click="attempt(() => organize('trash', selected))"
        >
          <BinIcon /><span>{{ tr('移至回收站') }}</span>
        </button>
      </template>
    </div>
    <div v-else-if="folder || filtered.length || searching" class="library-options row">
      <nav v-if="folder && !name.trim()" class="crumbs" :aria-label="tr('文件路径')" :key="folder">
        <button
          class="icon parent-folder"
          :aria-label="tr('返回上一级')"
          @click="go(entry(folder)?.parent)"
        >
          <ChevronLeft />
        </button>
        <button
          @click="
            () => {
              clear()
              go()
            }
          "
        >
          {{ tr('共享文件') }}
        </button>
        <template v-for="e in trail" :key="e.id"
          ><ChevronRight /><button
            :title="e.name"
            :class="{ over: target === e.id }"
            @vue:mounted="
              e.id === folder &&
              ($event.el as HTMLElement)?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
            "
            @click="
              () => {
                clear()
                go(e.id)
              }
            "
            :aria-current="e.id === folder ? 'page' : undefined"
            @drop.stop.prevent="drop($event, e.id)"
            @dragover.stop="dragOver($event, e.id)"
          >
            {{ e.name }}
          </button></template
        >
      </nav>
      <span
        v-if="filtered.length || searching"
        class="file-total"
        role="status"
        :class="{ 'in-folder': folder && !name.trim() }"
      >
        <span>{{ summary }}</span>
        <span v-if="summary"
          >{{ searching ? tr('找到 ') : tr('共 ') }}{{ filtered.length }} {{ tr('项') }}</span
        >
      </span>
      <div v-if="filtered.length || searching" class="library-controls row push">
        <SingleSelect
          :label="tr('文件类型')"
          :class="{ chosen: type !== 'all' }"
          :title="tr('按类型筛选')"
          :model-value="type"
          :options="[{ value: 'all', label: tr('全部类型') }, ...filters]"
          variant="plain"
          align="end"
          @update:model-value="type = $event as typeof type"
        >
          <template #prefix><Filter /></template>
        </SingleSelect>
        <SingleSelect
          :label="tr('文件排序')"
          :title="tr('排序方式')"
          :model-value="order"
          :options="options"
          variant="plain"
          align="end"
          @update:model-value="order = $event as typeof order"
        >
          <template #prefix><ArrowUpDown /></template>
        </SingleSelect>
        <div
          class="segments"
          role="group"
          :aria-label="tr('文件布局')"
          :class="{ 'list-active': view === 'list' }"
        >
          <button
            :aria-label="tr('网格视图')"
            :title="tr('网格视图')"
            :aria-pressed="view === 'grid'"
            @click="changeView('grid')"
          >
            <CardsIcon />
          </button>
          <button
            :aria-label="tr('列表视图')"
            :title="tr('列表视图')"
            :aria-pressed="view === 'list'"
            @click="changeView('list')"
          >
            <List />
          </button>
        </div>
      </div>
    </div>
    <div class="file-scroll" ref="scroll" @scroll="saveScroll">
      <div v-if="error" class="library-empty">
        <p role="alert">{{ error }}</p>
        <button @click="attempt(refresh)"><RotateCcw />{{ tr('重试') }}</button>
      </div>
      <div v-else-if="!ready" class="library-empty" role="status">{{ tr('正在载入…') }}</div>
      <div v-else-if="missing" class="library-empty">
        <LibraryIcon />
        <h2>{{ tr('文件夹已移除') }}</h2>
        <button @click="go()">{{ tr('返回共享文件') }}</button>
      </div>
      <div v-else-if="!filtered.length" class="library-empty">
        <FolderArt v-if="isPlain" />
        <component v-else :is="searching ? Search : trash ? BinIcon : HistoryIcon" aria-hidden="true" />
        <h2>
          {{
            searching
              ? tr('没有匹配的文件')
              : trash
                ? tr('回收站为空')
                : recent
                  ? tr('暂无最近使用的文件')
                  : folder
                    ? tr('文件夹为空')
                    : tr('还没有共享文件')
          }}
        </h2>
        <p v-if="isPlain && !archived">{{ limit }}</p>
        <button v-if="searching" class="text" @click="clear">{{ tr('清除筛选') }}</button>
        <button
          v-else-if="isPlain && !archived"
          class="outline choose-file"
          @click="uploads.choose({ parent: folder })"
        >
          <CloudUpload />{{ tr('选择文件或拖到这里') }}
        </button>
      </div>
      <div v-else :class="['file-entries', 'is-' + view]" :aria-label="tr('文件列表')">
        <div v-if="view === 'list'" class="library-list-header">
          <span>{{ tr('名称') }}</span><span>{{ tr('上传者') }}</span
          ><span>{{ tr('大小') }}</span
          ><span>{{ trash ? tr('移除时间') : tr('更新时间') }}</span
          ><span>{{ tr('版本') }}</span>
        </div>
        <article
          v-for="e in filtered"
          :key="e.id"
          class="file-item"
          :data-file-id="e.id"
          :class="{
            selected: selecting.includes(e.id),
            folder: e.kind === 'folder',
            over: target === e.id,
          }"
          :draggable="manage(e) && !trash"
          @dragstart="dragStart($event, e)"
          @dragover.stop="dragOver($event, e.kind === 'folder' ? e.id : null)"
          @drop.stop.prevent="drop($event, e.kind === 'folder' ? e.id : undefined)"
          @contextmenu.prevent="
            ($event.currentTarget as HTMLElement)
              .querySelector<HTMLButtonElement>('.file-menu>button')
              ?.click()
          "
        >
          <button
            class="library-check"
            :aria-label="tr('选择 · ') + e.name"
            :aria-pressed="selecting.includes(e.id)"
            @click.stop="toggle(e, $event.shiftKey)"
          >
            <span><Check v-if="selecting.includes(e.id)" /></span>
          </button>
          <button
            class="file-main"
            :title="e.name"
            :aria-description="lib.local?.status(e) || undefined"
            :aria-label="
              (trash ? tr('选中') : e.kind === 'folder' ? tr('打开文件夹') : tr('预览')) + ' · ' + e.name
            "
            @click="
              $event.shiftKey || $event.ctrlKey || $event.metaKey || selecting.length
                ? toggle(e, $event.shiftKey)
                : open(e)
            "
            @keydown.space.stop.prevent="toggle(e)"
          >
            <span class="file-art">
              <FileCover
                v-if="view === 'grid' && e.kind !== 'folder'"
                :kind="e.kind"
                :name="e.name"
                :thumbnail="thumbnail(e)"
              />
              <FileIcon v-else :kind="e.kind" :name="e.name" />
            </span>
            <span class="file-caption">
              <strong>
                <FileName v-if="view === 'list' && e.kind !== 'folder'" :name="e.name" />
                <template v-else>{{ e.name }}</template>
              </strong>
              <span v-if="e.conflict" class="conflict">{{ tr('有待核对版本') }}</span>
              <span v-else-if="e.kind !== 'folder' || name || recent" class="file-sub">
                <span class="ellipsis">{{ subtitle(e) }}</span>
                <span v-if="e.number" class="file-size"> · v{{ e.number }} · {{ size(e.bytes) }}</span>
              </span>
              <span
                v-if="lib.local?.status(e)"
                class="file-local"
                :class="{ 'file-on-disk': lib.local.prepared(e) }"
              >
                <CircleCheck v-if="lib.local.prepared(e)" />
                <HardDriveDownload v-else-if="lib.local.pins.has(e.id)" />
                <Cloud v-else />
                {{ lib.local.status(e) }}
              </span>
            </span>
            <span class="file-cell owner">
              <PersonMark v-if="view === 'list'" :id="e.author || e.owner" />
              <span class="ellipsis">{{ who(e.author || e.owner) }}</span>
            </span>
            <span class="file-cell">{{ size(e.bytes) }}</span>
            <span class="file-cell">{{ dateTime(e.trashed || e.updated) }}</span>
            <span class="file-cell">{{ e.number ? 'v' + e.number : '—' }}</span>
          </button>
          <FileMenu
            :row="e"
            @rename="edit(e)"
            @open="open(e)"
            @move="move([e])"
            @history="menuHistory(e.id)"
          />
        </article>
      </div>
    </div>
    <div
      v-if="dropping"
      class="drop-overlay"
      :class="{ 'show-folders': filtered.length || folder }"
      role="status"
    >
      <FolderArt />
      <h2>
        <CloudUpload /><span>{{ tr('松开后上传到') }}</span
        ><bdi>{{ destination }}</bdi>
      </h2>
      <p>{{ limit }}</p>
    </div>
    <Dialog
      v-if="editor"
      :title="editor.entry ? tr('重命名') : tr('新建文件夹')"
      @close="editor = undefined"
    >
      <form @submit.prevent="submit">
        <label
          >{{ !editor.entry || editor.entry.kind === 'folder' ? tr('文件夹名称') : tr('文件名称')
          }}<input
            v-model="editor.value"
            autofocus
            required
            maxlength="180"
            @focus="($event.target as HTMLInputElement).select()"
        /></label>
        <p v-if="formError" class="error" role="alert">{{ formError }}</p>
        <footer>
          <button type="button" @click="editor = undefined">{{ tr('取消') }}</button><button
            class="primary"
            :disabled="!editor.value.trim() || saving"
          >
            {{ editor.entry ? tr('保存') : tr('创建') }}
          </button>
        </footer>
      </form>
    </Dialog>
  </main>
</template>
