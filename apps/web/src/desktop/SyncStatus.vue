<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref, watch } from 'vue'
import {
  CloudCheck,
  CloudOff,
  CloudUpload,
  RefreshCw,
  HardDrive,
  Download,
  Trash2,
  CircleAlert,
} from '@lucide/vue'
import { me } from '../auth/session'
import { attempt, dateTime, confirmAction } from '../shared/feedback'
import Dialog from '../shared/Dialog.vue'
import {
  drafts,
  offline,
  checking,
  lastSync,
  issue,
  inFlight,
  seeding,
  unavailable,
  offlineUploads,
  heldUploads,
  type HeldUpload,
  conflict,
  type Draft,
} from './status'
import { verify } from './sync'
import { recoverUpload } from './session'
import { discardDraft, exportDraft } from './rooms'

const props = defineProps<{ project?: number }>()
const expanded = ref(false)
const host = location.host
const synced = computed(() =>
  props.project ? lastSync.value[props.project] : Math.max(0, ...Object.values(lastSync.value)),
)
const queued = computed(() => drafts.value.length + offlineUploads.value)
const busy = ref(false)
const needsExport = (draft: Draft) =>
  conflict(draft, me.value?.projects.find((p) => p.publicId === draft.projectKey)?.epoch)
const review = computed(() => heldUploads.value.length > 0 || drafts.value.some(needsExport))
const warning = computed(() => !!issue.value || !!unavailable.value || review.value)
const waitingFiles = computed(() => Math.max(0, offlineUploads.value - heldUploads.value.length))
watch(
  () => checking.value || inFlight.value > 0 || seeding.value > 0,
  (value, _, cleanup) => {
    const timer = setTimeout(() => (busy.value = value), value ? 350 : 140)
    cleanup(() => clearTimeout(timer))
  },
)
const state = computed(() =>
  offline.value
    ? tr('离线')
    : warning.value
      ? tr('需处理')
      : busy.value
        ? tr('同步中')
        : queued.value
          ? tr('待同步')
          : tr('已同步'),
)
const icon = computed(() =>
  offline.value
    ? CloudOff
    : warning.value
      ? CircleAlert
      : busy.value
        ? RefreshCw
        : queued.value
          ? CloudUpload
          : CloudCheck,
)
async function removeUpload(item: HeldUpload) {
  if (
    await confirmAction({
      title: tr('移除待上传文件？'),
      subject: item.name,
      description: tr('这份文件尚未上传。移除后无法从 Orbit 恢复，请先另存文件。'),
      action: tr('移除'),
    })
  )
    await attempt(() => recoverUpload(item, true))
}
async function discard(item: Draft) {
  if (
    await confirmAction({
      title: tr('移除本机修改？'),
      subject: item.name,
      description: tr('云端内容保持不变。删除后无法恢复这份离线编辑，建议先导出。'),
      action: tr('移除'),
    })
  )
    await attempt(() => discardDraft(item))
}
</script>
<template>
  <button
    type="button"
    class="desktop-status"
    data-testid="sync-status"
    :class="{ notice: warning || offline, waiting: queued && !offline }"
    :aria-label="tr('同步状态，') + state + (queued ? '，' + queued + tr(' 项待处理') : '')"
    :title="tr('同步状态 · ') + state"
    @click="expanded = true"
  >
    <component :is="icon" :class="{ rotating: busy && !offline && !warning }" />
    <span v-if="offline || queued || warning" class="sync-label"
      >{{ state }}<b v-if="queued"> · {{ queued }}</b></span
    >
  </button>
  <Teleport to="body">
    <Dialog v-if="expanded" :title="tr('同步与离线')" @close="expanded = false">
      <div class="sync-details">
        <div class="row sync-summary">
          <div class="sync-glyph" :class="{ notice: offline || warning }"><component :is="icon" /></div>
          <div class="summary-text">
            <strong role="status">{{
              offline
                ? tr('正在使用本机副本')
                : busy
                  ? tr('正在同步')
                  : queued
                    ? tr('有 ') + queued + tr(' 项等待处理')
                    : warning
                      ? tr('请检查本机副本')
                      : tr('已连接云端')
            }}</strong>
            <small class="ellipsis">{{ host }}</small>
          </div>
          <button class="outline push" type="button" @click="verify()" :disabled="checking">
            <RefreshCw :class="{ rotating: checking }" />{{ offline ? tr('重新连接') : tr('立即同步') }}
          </button>
        </div>
        <p v-if="synced" class="sync-meta">
          <HardDrive />{{ project ? tr('本项目上次同步') : tr('最近一次同步') }} ·
          {{ dateTime(new Date(synced).toISOString()) }}
        </p>
        <p v-if="issue" role="alert" class="sync-warning">{{ issue }}</p>
        <p v-if="unavailable" class="sync-warning">
          {{ unavailable }} {{ tr('份内容暂未缓存，请联网后重试。') }}
        </p>
        <div v-if="review" class="review-note">
          <CircleAlert />
          <p>
            {{
              tr('项目归档状态已变化，相关修改已暂停同步。请先导出或另存文件，确认保留副本后再移除。')
            }}
          </p>
        </div>
        <div v-if="drafts.length" class="pending-list">
          <strong>{{ tr('本机修改') }}</strong>
          <div class="row draft-item" v-for="draft in drafts" :key="draft.key">
            <div class="summary-text">
              <b class="ellipsis">{{ draft.name }}</b>
              <small class="ellipsis"
                >{{ draft.projectName }} · {{ dateTime(new Date(draft.updated).toISOString()) }}</small
              >
              <small v-if="needsExport(draft)" class="sync-warning">{{ tr('仅保存在本机') }}</small>
            </div>
            <button type="button" class="push" @click="attempt(() => exportDraft(draft))">
              <Download />{{ tr('导出') }}
            </button>
            <button
              v-if="needsExport(draft)"
              type="button"
              class="icon"
              :aria-label="tr('移除本机修改')"
              @click="discard(draft)"
            >
              <Trash2 />
            </button>
          </div>
        </div>
        <div v-if="heldUploads.length" class="pending-list">
          <strong>{{ tr('已暂停的上传') }}</strong>
          <div class="row draft-item" v-for="upload in heldUploads" :key="upload.key">
            <div class="summary-text">
              <b class="ellipsis" :title="upload.name">{{ upload.name }}</b>
              <small class="ellipsis">{{ upload.projectName }}</small>
            </div>
            <button type="button" class="push" @click="attempt(() => recoverUpload(upload))">
              <Download />{{ tr('另存文件') }}
            </button>
            <button
              type="button"
              class="icon"
              :aria-label="tr('移除待上传文件')"
              @click="removeUpload(upload)"
            >
              <Trash2 />
            </button>
          </div>
        </div>
        <p v-if="waitingFiles" class="sync-meta">
          <CloudUpload />{{ waitingFiles }} {{ tr('个文件待上传，打开对应项目可继续或处理上传记录。') }}
        </p>
        <div class="sync-hint">
          <strong>{{ tr('离线时能做什么') }}</strong>
          <p>
            {{
              tr(
                '查看已缓存的看板和文件目录，编辑已保存到本机的文档与白板。文件原件可从「共享文件」菜单中保留离线副本。',
              )
            }}
          </p>
          <p>{{ tr('恢复联网后自动核对权限并合并修改。退出账号会清除本机副本。') }}</p>
        </div>
      </div>
    </Dialog>
  </Teleport>
</template>
<style scoped>
.desktop-status {
  color: var(--muted-ink);
  min-width: var(--tool-size);
  gap: 6px;
  padding: 0 8px;
  font-size: var(--caption);
  font-variant-numeric: tabular-nums;
}
.desktop-status svg {
  width: 18px;
  height: 18px;
}
.desktop-status.notice,
.sync-glyph.notice {
  color: var(--ink);
  background: var(--active);
}
.desktop-status.waiting,
.sync-glyph {
  color: var(--accent);
  background: var(--soft);
}
.sync-details {
  display: grid;
  gap: 16px;
  margin-top: 16px;
}
.sync-summary {
  gap: 12px;
  flex-wrap: wrap;
}
.sync-summary .outline {
  font-size: var(--caption);
  white-space: nowrap;
}
.sync-glyph {
  display: grid;
  place-items: center;
  height: 44px;
  width: 44px;
  border-radius: var(--r3);
}
.sync-glyph svg {
  width: 24px;
  height: 24px;
}
.summary-text {
  min-width: 0;
  display: grid;
  gap: 3px;
  flex: 1;
}
.sync-details small,
.sync-meta,
.sync-hint p {
  color: var(--muted-ink);
  font-size: var(--caption);
}
.sync-meta {
  display: flex;
  gap: 7px;
  align-items: center;
  margin: 0;
}
.sync-warning,
.sync-details small.sync-warning {
  color: var(--red);
  margin: 0;
}
.review-note {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 14px;
  background: var(--soft);
  border-radius: var(--r2);
  color: var(--ink);
  font-size: var(--caption);
}
.review-note p {
  margin: 0;
  line-height: 1.65;
}
.review-note svg {
  flex: none;
  color: var(--accent);
  margin-top: 2px;
}
.sync-hint {
  background: var(--canvas);
  border-radius: var(--r2);
  padding: 14px 16px;
}
.sync-hint p {
  margin: 5px 0 0;
  line-height: 1.7;
}
.pending-list {
  border-top: 1px solid var(--line);
  padding-top: 14px;
}
.draft-item {
  gap: 6px;
  margin-top: 12px;
}
.draft-item .push {
  color: var(--accent);
  font-size: var(--caption);
  padding-inline: 8px;
}
.draft-item button {
  flex: none;
}
.draft-item b {
  font-weight: var(--medium);
}
.rotating {
  animation: sync-rotate 1.2s linear infinite;
}
@keyframes sync-rotate {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .rotating {
    animation: none;
  }
}
@media (max-width: 960px) {
  .sync-label {
    display: none;
  }
}
</style>
