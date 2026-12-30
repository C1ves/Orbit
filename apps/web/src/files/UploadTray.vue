<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import {
  X,
  ChevronDown,
  Check,
  RotateCcw,
  LoaderCircle,
  CircleAlert,
  CloudUpload,
  HardDriveDownload,
  CircleCheck,
} from '@lucide/vue'
import { size, useLibrary } from './library'
import { offline, localWrites } from '../desktop/status'
import { attempt } from '../shared/feedback'
import FileName from './FileName.vue'
const { uploads, preview, local } = useLibrary()
const copies = computed(() => local?.transfers.value ?? [])
const errors = computed(() => copies.value.some((job) => !!job.error))
const { jobs, input, folded } = uploads
const count = computed(
  () => jobs.value.filter((j) => j.state === 'waiting' || j.state === 'sending').length,
)
// Up to three files can transfer at once. Each keeps its own real percentage.
const sending = computed(() => jobs.value.filter((job) => job.state === 'sending'))
const trouble = computed(() => jobs.value.some((j) => ['exists', 'failed', 'review'].includes(j.state)))
const complete = computed(() => jobs.value.length > 0 && jobs.value.every((j) => j.state === 'done'))
const title = computed(() => {
  if (offline.value && count.value)
    return (localWrites.value ? tr('正在保存到本机 · ') : tr('待联网上传 · ')) + count.value + tr(' 项')
  if (count.value)
    return (sending.value.length ? tr('正在上传 ') : tr('等待上传 ')) + count.value + tr(' 项')
  if (trouble.value) return tr('需处理的上传')
  if (errors.value) return tr('离线下载需要重试')
  if (copies.value.length)
    return (
      (offline.value ? tr('待续传 · ') : tr('正在保存离线副本 · ')) + copies.value.length + tr(' 项')
    )
  return complete.value ? tr('已上传 ') + jobs.value.length + tr(' 项') : tr('上传记录')
})
function dismiss() {
  for (const j of jobs.value) if (!['waiting', 'sending'].includes(j.state)) uploads.remove(j)
}
</script>
<template>
  <input ref="input" type="file" hidden :aria-label="tr('上传共享文件')" @change="uploads.picked" />
  <section
    v-if="jobs.length || copies.length"
    class="file-transfers"
    :aria-label="copies.length ? tr('文件传输') : tr('上传进度')"
    @click.stop
  >
    <header class="row">
      <button :aria-expanded="!folded" @click="folded = !folded">
        <LoaderCircle v-if="count && !offline" class="spinner" />
        <CircleAlert v-else-if="trouble || errors" class="alert" />
        <HardDriveDownload v-else-if="copies.length" class="copy-icon" />
        <CircleCheck v-else-if="complete" class="success" />
        <CloudUpload v-else />
        <span role="status">{{ title }}</span>
        <ChevronDown class="collapse" />
      </button>
      <button
        v-if="!count && jobs.length"
        class="icon push"
        :aria-label="tr('关闭上传记录')"
        @click="dismiss"
      >
        <X />
      </button>
    </header>
    <div v-if="folded && !offline && sending.length" class="transfer-bars">
      <progress
        v-for="job in sending"
        :key="job.key"
        :aria-label="tr('上传进度 · ') + job.file.name"
        :value="job.progress"
        max="100"
      />
    </div>
    <div class="transfer-drawer" :inert="folded">
      <div class="transfer-list">
        <article v-for="{ row, progress, error, bytes } in copies" :key="row.publicId" class="copy">
          <div class="row">
            <HardDriveDownload class="copy-icon" />
            <FileName :name="row.name" />
            <small class="push" :title="size(bytes) + ' / ' + size(row.bytes)">
              {{ error ? tr('暂停') : offline ? tr('待续传 · ') + progress + '%' : progress + '%' }}
            </small>
            <button
              type="button"
              class="icon"
              :aria-label="tr('取消离线下载 · ') + row.name"
              @click="attempt(() => local!.toggle(row))"
            >
              <X />
            </button>
          </div>
          <progress
            :aria-label="tr('离线下载进度 · ') + row.name"
            :value="progress"
            :class="{ paused: error || offline }"
            max="100"
          />
          <div class="row transfer-actions" v-if="error">
            <span class="error">{{ error }}</span>
            <button class="text" :disabled="offline" @click="local!.retry(row)">
              <RotateCcw />{{ tr('重试') }}
            </button>
          </div>
        </article>
        <article v-for="j in jobs" :key="j.key">
          <div class="row">
            <FileName :name="j.file.name" />
            <small v-if="j.state === 'sending'" class="push">{{ j.progress }}%</small>
            <small v-else-if="j.state === 'waiting'" class="push">{{
              offline ? tr('待联网') : tr('等待上传')
            }}</small>
            <small v-else-if="j.state === 'cancelled'" class="push">{{ tr('已取消') }}</small>
            <small v-else class="push">{{ size(j.file.size) }}</small>
            <span v-if="j.state === 'done'" class="ok" role="img" :aria-label="tr('已上传')"
              ><Check
            /></span>
            <button
              v-if="['waiting', 'sending'].includes(j.state)"
              class="icon"
              :aria-label="tr('取消上传')"
              @click="uploads.cancel(j)"
            >
              <X />
            </button>
            <button v-else class="icon" :aria-label="tr('移除上传记录')" @click="uploads.remove(j)">
              <X />
            </button>
          </div>
          <progress
            v-if="j.state === 'sending'"
            :aria-label="tr('上传进度 · ') + j.file.name"
            :value="j.progress"
            max="100"
          />
          <div class="row transfer-actions" v-if="j.state === 'exists'">
            <span>{{ tr('已重名') }}</span><button
              v-if="uploads.updatable(j)"
              @click="uploads.retry(j, 'update')"
            >
              {{ tr('更新版本') }}</button
            ><button class="primary" @click="uploads.retry(j, 'keep')">{{ tr('保留两份') }}</button>
          </div>
          <div class="row transfer-actions" v-else-if="j.state === 'review'">
            <span>{{ tr('已有新版本，已保留两份') }}</span>
            <button
              class="text"
              @click="
                () => {
                  preview({ file: j.result!.id, version: j.result!.version })
                  uploads.remove(j)
                }
              "
            >
              {{ tr('核对版本') }}
            </button>
          </div>
          <div class="row transfer-actions" v-else-if="j.state === 'failed' || j.state === 'cancelled'">
            <span class="error" v-if="j.error">{{ j.error }}</span><button
              class="text"
              @click="uploads.retry(j)"
            >
              <RotateCcw />{{ tr('重试') }}
            </button>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>
<style scoped>
.file-transfers {
  --tray-width: min(372px, calc(100vw - 40px));
  position: fixed;
  bottom: calc(var(--s5) + env(safe-area-inset-bottom));
  right: var(--s5);
  z-index: 45;
  background: var(--surface);
  border-radius: var(--r3);
  border: 1px solid var(--line);
  box-shadow: var(--shadow-popover);
  width: var(--tray-width);
  max-width: var(--tray-width);
  overflow: clip;
  padding: 8px;
  font-size: var(--body);
}
.file-transfers:has([aria-expanded='false']) {
  width: auto;
}
.file-transfers:has([aria-expanded='true']) header {
  margin-bottom: 4px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--line);
}
header > button:first-child {
  flex: 1;
  min-width: 0;
  white-space: normal;
  text-align: left;
  justify-content: flex-start;
  font-weight: var(--strong);
}
.collapse {
  color: var(--sub);
  transition: transform var(--normal) var(--ease);
}
[aria-expanded='false'] .collapse {
  transform: rotate(-180deg);
}
.alert {
  color: var(--red);
}
.spinner,
.copy-icon {
  color: var(--accent);
}
.copy .copy-icon {
  flex: none;
  width: 16px;
}
.transfer-bars {
  position: absolute;
  display: flex;
  gap: 4px;
  inset: auto 18px 5px;
}
.transfer-bars progress {
  flex: 1;
  min-width: 0;
  margin: 0;
  height: 3px;
}
.transfer-drawer {
  display: grid;
  grid-template-rows: 1fr;
  contain: inline-size;
}
.transfer-drawer[inert] {
  grid-template-rows: 0fr;
  visibility: hidden;
}
.transfer-list {
  min-height: 0;
  width: calc(var(--tray-width) - 18px);
  max-height: min(45dvh, 420px);
  overflow: auto;
  scrollbar-width: thin;
}
article {
  position: relative;
  padding: 4px 4px 4px 12px;
  border-radius: var(--r2);
}
article:has(.transfer-actions) {
  background: var(--board);
  padding-bottom: var(--s2);
  margin-block: 4px;
}
article .row {
  gap: 8px;
}
article .file-name {
  flex: 1;
}
article .push {
  flex: none;
  color: var(--sub);
  font-variant-numeric: tabular-nums;
}
progress {
  display: block;
  height: 4px;
  margin-block: 3px 9px;
  width: calc(100% - 12px);
  appearance: none;
  border: none;
  border-radius: 4px;
  overflow: hidden;
  background: var(--active);
  accent-color: var(--accent);
}
article:not(.copy) > progress {
  position: absolute;
  left: 12px;
  bottom: 1px;
  margin: 0;
  width: calc(100% - 24px);
  height: 3px;
}
progress::-webkit-progress-bar {
  background: var(--active);
}
progress::-webkit-progress-value {
  border-radius: 4px;
  background: var(--accent);
}
progress.paused::-webkit-progress-value {
  background: var(--muted-ink);
}
@media (prefers-reduced-motion: no-preference) {
  progress::-webkit-progress-value {
    transition: width 100ms linear;
  }
}
:root[data-motion='reduce'] progress::-webkit-progress-value {
  transition: none;
}
article .ok {
  flex: none;
  display: grid;
  place-items: center;
  color: var(--green);
  background: color-mix(in srgb, var(--green) 11%, var(--surface));
  width: 20px;
  height: 20px;
  border-radius: 50%;
}
.ok svg {
  width: 14px;
  height: 14px;
  stroke-width: 2.2;
}
.transfer-actions {
  padding-right: var(--s2);
  font-size: var(--caption);
  color: var(--muted-ink);
  flex-wrap: wrap;
}
.transfer-actions button:first-of-type {
  margin-left: auto;
}
.transfer-actions button {
  padding: 4px 8px;
}
.transfer-actions .error {
  font-size: var(--body);
  margin: 0;
  flex: 1;
  overflow-wrap: anywhere;
}
@media (prefers-reduced-motion: no-preference) {
  .file-transfers {
    animation: transfer-arrive var(--normal) var(--ease);
    transform-origin: bottom right;
    interpolate-size: allow-keywords;
    transition: width var(--normal) var(--ease);
  }
  .transfer-drawer {
    transition:
      grid-template-rows var(--normal) var(--ease),
      visibility var(--normal);
  }
  .transfer-actions {
    animation: appear var(--normal) var(--ease);
  }
  article .ok :deep(path) {
    stroke-dasharray: 22;
    animation: upload-check var(--settle) var(--ease);
  }
  @keyframes transfer-arrive {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.99);
    }
  }
  @keyframes upload-check {
    from {
      stroke-dashoffset: 22;
    }
  }
}
@media (max-width: 600px) {
  .file-transfers {
    right: 12px;
    --tray-width: calc(100vw - 24px);
    bottom: calc(12px + env(safe-area-inset-bottom));
  }
}
</style>
