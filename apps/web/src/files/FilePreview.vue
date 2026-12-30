<script setup lang="ts">
import { tr } from '../i18n'

import { randomUUID } from '../shared/browser'
import { computed, defineAsyncComponent, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Download,
  X,
  Link2,
  ZoomIn,
  ZoomOut,
  Scan,
  FolderOpen,
  FileWarning,
  Check,
  ArrowUpRight,
  RotateCcw,
} from '@lucide/vue'
import { canPreview, type FileRevision, type FilePlace } from '@orbit/contracts'
import { task, who } from '../projects/data'
import { openTask, ask } from '../projects/panels'
import { useChat } from '../assistant/chat'
import { attempt, say, dateTime, errorMessage, confirmAction, toast } from '../shared/feedback'
import { HistoryIcon, SparkIcon } from '../shared/productIcons'
import { useLibrary, size } from './library'
import { offline } from '../desktop/status'
import FileIcon from './FileIcon.vue'
import FileName from './FileName.vue'
import FileCover from './FileCover.vue'
import './preview.css'
const PdfViewer = defineAsyncComponent(() => import('./PdfViewer.vue'))
const ReadFile = defineAsyncComponent(() => import('./ReadFile.vue'))
const props = defineProps<{ place: FilePlace }>()
const lib = useLibrary()
const { entry, ready, error, library, versions, download, closePreview, copyLink, preview, manage } = lib
const router = useRouter(),
  route = useRoute()
const { busy, config, catalog } = useChat()
const modal = ref<HTMLDialogElement>(),
  media = ref<HTMLMediaElement>()
const row = computed(() => entry(props.place.file))
const available = computed(() => row.value?.version && !row.value.trashed)
const details = ref(!!route.query.info)
const history = ref<FileRevision[]>([]),
  historyError = ref(''),
  saving = ref(false)
const current = computed(() => props.place.version || row.value?.version || undefined)
const stamp = computed(() => history.value.find((v) => v.id === current.value))
// A later revision can be safe to preview even when the original was download-only, and vice versa.
const edition = computed(() => (current.value === row.value?.version ? row.value : stamp.value))
const number = computed(() => edition.value?.number)
const previewable = computed(() => row.value && canPreview(row.value.kind, edition.value?.mime))
const url = computed(() => lib.content(props.place.file, current.value))
const missingCopy = computed(
  () => !!(offline.value && row.value && !lib.local?.prepared(row.value, current.value)),
)
const linked = computed(() =>
  library.value.links
    .filter((l) => l.file === row.value?.id)
    .map((l) => task(l.task))
    .filter((t) => !!t),
)
const location = computed(() =>
  [tr('共享文件'), ...lib.path(row.value?.parent ?? null).map((e) => e.name)].join(' / '),
)
const page = ref(props.place.page || 1),
  failed = ref(false),
  zoom = ref(1)
const pinned = computed<FilePlace>(() => ({
  ...props.place,
  version: current.value,
  page: previewable.value && row.value?.kind === 'pdf' ? page.value : undefined,
}))
const valid = computed(() => available.value && (current.value === row.value?.version || !!stamp.value))
function release() {
  const player = media.value
  if (player) {
    player.pause()
    player.removeAttribute('src')
    player.load()
  }
}
watch(
  current,
  () => {
    release()
    failed.value = false
    zoom.value = 1
    page.value = props.place.page || 1
  },
  { flush: 'sync' },
)
watch(url, () => {
  failed.value = false
})
let seq = 0
async function load() {
  const id = ++seq
  if (!available.value) {
    history.value = []
    return
  }
  historyError.value = ''
  try {
    const data = await versions(props.place.file)
    if (seq === id) history.value = data
  } catch (e) {
    if (seq === id) historyError.value = errorMessage(e)
  }
}
watch(() => [available.value, row.value?.updated, row.value?.conflict].join(':'), load, {
  immediate: true,
})
onMounted(() => {
  modal.value!.showModal()
  if (!config.value) void catalog()
})
onBeforeUnmount(() => {
  seq++
  release()
  modal.value?.close()
})
function gotoVersion(v?: number) {
  void preview({ file: props.place.file, version: v }, details.value)
  if (matchMedia('(max-width: 800px)').matches) details.value = false
}
async function question() {
  const target = pinned.value
  await router.replace(lib.withoutPreview())
  lib.pendingQuestion.value = target
  if (route.name !== 'pi' && !route.query.pi) ask()
}
async function showTask(id: number) {
  await router.replace(lib.withoutPreview())
  openTask(id)
}
async function restore(v: FileRevision, keepCurrent = false) {
  const file = row.value
  if (!file || saving.value) return
  if (
    !keepCurrent &&
    !(await confirmAction({
      title: v.conflict ? tr('采用此版本？') : tr('恢复历史版本？'),
      subject: file.name + ' · v' + v.number,
      tone: 'primary',
      description: tr('将发布为新版本。当前 v') + file.number + tr(' 和所有历史版本都会保留。'),
      action: v.conflict ? tr('采用') : tr('恢复'),
    }))
  )
    return
  saving.value = true
  try {
    await lib.change(lib.base + '/' + file.id + '/versions', {
      key: randomUUID(),
      version: v.id,
      base: file.version,
      keepCurrent,
    })
    await load()
    gotoVersion()
    say(keepCurrent ? tr('已保留当前版本') : tr('已发布新版本'))
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <dialog
    ref="modal"
    class="file-preview"
    :aria-label="tr('文件预览')"
    @cancel.prevent="closePreview"
    @click.self="closePreview"
  >
    <div class="preview-layout">
      <header class="row">
        <FileIcon v-if="row" :kind="row.kind" :name="row.name" />
        <h2 :aria-label="row?.name"><FileName :name="row?.name || tr('文件预览')" /></h2>
        <button
          v-if="available && number"
          class="revision-button"
          :title="tr('查看版本记录')"
          :aria-expanded="details"
          @click="details = !details"
        >
          <span :key="number">v{{ number }}</span>
        </button>
        <div class="row push preview-actions" v-if="available && row">
          <button
            class="ask-file"
            v-if="valid && previewable && config && !config.reason && config.models.some((m) => m.tools)"
            :disabled="busy"
            :aria-label="tr('问 Pi')"
            :title="tr('问 Pi')"
            @click="question"
          >
            <SparkIcon /><span>{{ tr('问 Pi') }}</span>
          </button>
          <button
            v-if="valid"
            class="icon"
            :aria-label="tr('复制文件链接')"
            :title="place.version ? tr('复制版本链接') : tr('复制文件链接')"
            @click="attempt(() => copyLink({ ...pinned, version: place.version }))"
          >
            <Link2 />
          </button>
          <button
            v-if="valid"
            class="icon"
            :aria-label="tr('下载此版本')"
            :disabled="missingCopy"
            :title="tr('下载此版本')"
            @click="download(row.id, current)"
          >
            <Download />
          </button>
          <button
            class="icon"
            :title="tr('版本与详情')"
            :aria-label="tr('版本与详情')"
            :aria-expanded="details"
            @click="details = !details"
          >
            <HistoryIcon />
          </button>
        </div>
        <button
          class="icon"
          :class="{ push: !available }"
          autofocus
          :aria-label="tr('关闭预览')"
          :title="tr('关闭预览')"
          @click="closePreview"
        >
          <X />
        </button>
      </header>
      <div class="preview-stage">
        <section class="preview-page">
          <div v-if="!ready || !row || !available || !valid" class="preview-status">
            <FileWarning v-if="ready || error" />
            <strong>{{
              error ||
              (!ready
                ? tr('正在打开…')
                : !row
                  ? tr('文件已删除或不可访问')
                  : row.trashed
                    ? tr('文件已移至回收站')
                    : historyError || (!history.length ? tr('正在读取版本…') : tr('此版本不可用')))
            }}</strong>
            <button class="outline" v-if="row?.trashed" @click="router.push(lib.folderPath('trash'))">
              {{ tr('查看回收站') }}
            </button>
            <button
              class="outline"
              v-else-if="error || historyError"
              @click="
                attempt(async () => {
                  await lib.refresh()
                  await load()
                })
              "
            >
              {{ tr('重试') }}
            </button>
          </div>
          <template v-else>
            <div v-if="current !== row.version || stamp?.conflict" class="old-version row" role="status">
              <span>{{
                stamp?.conflict ? tr('此版本与其他提交冲突') : tr('正在查看历史版本 v') + number
              }}</span>
              <button @click="gotoVersion()">{{ tr('查看当前 v') }}{{ row.number }}</button>
            </div>
            <div
              v-if="missingCopy || !previewable || failed"
              class="preview-status download-only"
              :key="current"
            >
              <FileCover :kind="row.kind" :name="row.name" />
              <h3 :title="row.name">{{ row.name }}</h3>
              <span>v{{ number }} · {{ size(edition?.bytes ?? null) }}</span>
              <p>
                {{
                  missingCopy
                    ? tr('此版本仅保存在云端，请联网后查看')
                    : failed
                      ? tr('无法预览此文件')
                      : tr('此类型不支持在线预览')
                }}
              </p>
              <button v-if="!missingCopy" class="primary" @click="download(row.id, current)">
                <Download />{{ tr('下载原件') }}
              </button>
            </div>
            <div v-else-if="offline && !url" class="preview-status">{{ tr('正在打开本机副本…') }}</div>
            <template v-else-if="row.kind === 'image'">
              <div class="preview-viewport" tabindex="0">
                <img
                  :key="url"
                  :src="url"
                  :alt="row.name"
                  :style="{
                    maxWidth: zoom * 100 + '%',
                    maxHeight: zoom * 100 + '%',
                    width: zoom > 1 ? zoom * 100 + '%' : undefined,
                  }"
                  @error="failed = true"
                />
              </div>
              <div class="preview-controls">
                <button
                  class="icon"
                  :aria-label="tr('缩小')"
                  :disabled="zoom <= 0.5"
                  @click="zoom -= 0.5"
                >
                  <ZoomOut />
                </button>
                <button @click="zoom = 1" :title="tr('适应窗口')" :aria-label="tr('适应窗口')">
                  <Scan />{{ zoom === 1 ? tr('适应窗口') : zoom * 100 + '%' }}
                </button>
                <button class="icon" :aria-label="tr('放大')" :disabled="zoom >= 5" @click="zoom += 0.5">
                  <ZoomIn />
                </button>
              </div>
            </template>
            <PdfViewer
              v-else-if="row.kind === 'pdf'"
              :key="url"
              :url="url"
              :page="place.page"
              @page="page = $event"
              @failed="failed = true"
            />
            <ReadFile
              v-else-if="row.kind === 'markdown' || row.kind === 'text'"
              :key="url"
              :url="url"
              :line="place.line"
              :markdown="row.kind === 'markdown'"
              @failed="failed = true"
            />
            <div v-else-if="row.kind === 'audio' || row.kind === 'video'" class="preview-viewport">
              <component
                :is="row.kind"
                ref="media"
                :key="url"
                :src="url"
                controls
                playsinline
                preload="metadata"
                @error="failed = true"
              />
            </div>
          </template>
        </section>
        <aside class="preview-details" :aria-label="tr('文件详情')" v-if="details && row && available">
          <div class="row">
            <h3>{{ tr('文件详情') }}</h3>
            <button class="icon push" :aria-label="tr('收起文件详情')" @click="details = false">
              <X />
            </button>
          </div>
          <h4>{{ row.name }}</h4>
          <dl>
            <dt>{{ tr('上传者') }}</dt>
            <dd>{{ who(row.owner) }}</dd>
            <dt>{{ tr('位置') }}</dt>
            <dd>
              <button class="location-button" @click="router.push(lib.folderPath(row.parent))">
                <FolderOpen />{{ location }}
              </button>
            </dd>
            <dt>{{ tr('当前版本') }}</dt>
            <dd>v{{ row.number }} · {{ size(row.bytes) }}</dd>
            <dt>{{ tr('修改时间') }}</dt>
            <dd>{{ dateTime(row.updated) }}</dd>
          </dl>
          <template v-if="linked.length">
            <h3>{{ tr('关联任务') }}</h3>
            <button class="task-link" v-for="t in linked" :key="t.id" @click="showTask(t.id)">
              <span>#{{ t.num }} {{ t.title }}</span
              ><ArrowUpRight class="push" />
            </button>
          </template>
          <h3>{{ tr('版本记录') }}</h3>
          <p v-if="historyError" class="error">
            {{ historyError }}<button @click="load">{{ tr('重试') }}</button>
          </p>
          <article v-for="v in history" :key="v.id" :class="{ viewing: v.id === current }">
            <div class="row">
              <button
                class="version-open"
                :aria-label="tr('查看 v') + v.number"
                :aria-pressed="v.id === current"
                @click="gotoVersion(v.id)"
              >
                <span
                  >v{{ v.number }} <b v-if="v.id === row.version">{{ tr('当前') }}</b><b
                    v-else-if="v.conflict"
                    class="conflict"
                    >{{ tr('待核对') }}</b
                  >
                  <span v-if="v.restoredFrom"
                    >{{ tr('恢复自 v')
                    }}{{ history.find((item) => item.id === v.restoredFrom)?.number }}</span
                  >
                </span>
                <span
                  >{{ who(v.author) }}{{ v.agentName ? ' · ' + v.agentName : '' }} ·
                  {{ dateTime(v.created) }} · {{ size(v.bytes) }}</span
                >
              </button>
              <button
                class="icon"
                :aria-label="tr('复制 v') + v.number + tr(' 链接')"
                :title="tr('复制此版本链接')"
                @click="attempt(() => copyLink({ file: place.file, version: v.id }))"
              >
                <Link2 />
              </button>
            </div>
            <div class="row version-actions" v-if="v.id !== row.version && manage(row)">
              <button
                @click="attempt(() => restore(v))"
                :disabled="saving"
                :aria-label="(v.conflict ? tr('采用 v') : tr('恢复 v')) + v.number"
              >
                <RotateCcw />{{ v.conflict ? tr('采用此版') : tr('恢复此版') }}
              </button>
              <button v-if="v.conflict" @click="attempt(() => restore(v, true))" :disabled="saving">
                <Check />{{ tr('保留当前') }}
              </button>
            </div>
          </article>
        </aside>
      </div>
      <div v-if="toast" class="file-notice" role="status">{{ toast }}</div>
    </div>
  </dialog>
</template>
