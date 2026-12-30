<script setup lang="ts">
import { tr, locale } from '../i18n'

import { ref, computed } from 'vue'
import { canPreview } from '@orbit/contracts'
import { ChevronRight, Search, ArrowLeft } from '@lucide/vue'
import Dialog from '../shared/Dialog.vue'
import FileIcon from './FileIcon.vue'
import { useLibrary, size } from './library'
const { active, entry, picker, settle } = useLibrary()
const options = picker.value!
const folder = ref<number | null>(null),
  q = ref('')
const current = computed(() => entry(folder.value))
const filtered = computed(() =>
  active.value
    .filter(
      (e) =>
        !options.exclude?.includes(e.id) &&
        (q.value.trim()
          ? e.name.toLowerCase().includes(q.value.trim().toLowerCase())
          : e.parent === folder.value) &&
        (e.kind === 'folder' ||
          (options.mode !== 'folder' &&
            (options.mode !== 'image' || (e.kind === 'image' && canPreview(e.kind, e.mime))))),
    )
    .sort(
      (a, b) =>
        Number(b.kind === 'folder') - Number(a.kind === 'folder') ||
        a.name.localeCompare(b.name, locale.value, { numeric: true }),
    ),
)
function go(id: number | null) {
  folder.value = id
  q.value = ''
}
function selectFolder() {
  if (folder.value && !current.value) return
  settle(
    current.value || { id: 0, kind: 'folder', name: tr('全部共享文件'), version: null, number: null },
  )
}
</script>
<template>
  <Dialog class="file-picker" :title="options.title" @close="settle()">
    <label class="pick-search"
      ><Search /><input
        v-model="q"
        type="search"
        :aria-label="tr('搜索共享文件')"
        :placeholder="options.mode === 'folder' ? tr('搜索文件夹') : tr('搜索共享文件')"
    /></label>
    <div class="row pick-path">
      <button
        class="icon"
        v-if="folder || q"
        :aria-label="tr('返回上一级')"
        @click="go(q ? folder : current?.parent || null)"
      >
        <ArrowLeft />
      </button>
      <strong class="ellipsis">{{ q ? tr('搜索结果') : current?.name || tr('共享文件') }}</strong>
    </div>
    <div class="pick-content">
      <button
        type="button"
        v-for="e in filtered"
        :key="e.id"
        @click="e.kind === 'folder' ? go(e.id) : settle(e)"
      >
        <FileIcon :kind="e.kind" :name="e.name" /><span
          >{{ e.name }}<small v-if="q && e.parent">{{ entry(e.parent)?.name }}</small></span
        >
        <ChevronRight v-if="e.kind === 'folder'" class="push" /><small v-else class="push"
          >v{{ e.number }} · {{ size(e.bytes) }}</small
        >
      </button>
      <p v-if="!filtered.length">
        {{
          q
            ? tr('没有匹配结果')
            : options.mode === 'folder'
              ? tr('没有子文件夹')
              : options.mode === 'image'
                ? tr('没有可选图片')
                : tr('文件夹为空')
        }}
      </p>
    </div>
    <footer v-if="options.mode === 'folder' || options.mode === 'access'">
      <button @click="settle()">{{ tr('取消') }}</button>
      <button class="primary" :disabled="!!q || !!current?.trashed" @click="selectFolder">
        {{
          options.mode === 'folder'
            ? tr('移动到这里')
            : folder
              ? tr('选用此文件夹')
              : tr('选用全部共享文件')
        }}
      </button>
    </footer>
  </Dialog>
</template>
<style scoped>
.pick-search {
  position: relative;
  display: block;
  margin: 0;
}
.pick-search svg {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--sub);
}
.pick-search input {
  padding-left: 40px;
  width: 100%;
  margin: 0;
}
.pick-path {
  min-height: 48px;
  gap: 4px;
}
.pick-path strong {
  font-size: var(--body);
  font-weight: var(--medium);
}
.pick-content {
  overflow: auto;
  min-height: 64px;
  max-height: min(380px, 46dvh);
  scrollbar-width: thin;
}
.pick-content button {
  display: flex;
  width: 100%;
  min-height: 46px;
  gap: 12px;
  padding: 8px;
  white-space: normal;
  text-align: left;
  justify-content: flex-start;
}
.pick-content button span {
  overflow-wrap: anywhere;
  min-width: 0;
}
.pick-content small {
  font-weight: 400;
  white-space: nowrap;
  color: var(--sub);
  display: block;
  font-size: var(--caption);
}
.pick-content p {
  padding: 48px 8px;
  text-align: center;
  color: var(--sub);
}
</style>
