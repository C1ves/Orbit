<script setup lang="ts">
import { tr, locale } from '../i18n'

import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Folder, ChevronRight } from '@lucide/vue'
import { LibraryIcon } from '../shared/productIcons'
import { useLibrary } from './library'
import type { FileEntry } from '@orbit/contracts'
const emit = defineEmits<{ go: [path: string] }>()
const { pref, folders, path, folderPath, entry, uploads } = useLibrary()
const route = useRoute()
const saved = pref + ':expanded'
const open = ref(new Set<number>(JSON.parse(localStorage.getItem(saved) || '[]')))
const current = computed(() => (route.name === 'files' ? Number(route.params.folder) || 0 : -1))
const children = computed(() => {
  const map = new Map<number, FileEntry[]>()
  for (const row of [...folders.value].sort((a, b) =>
    a.name.localeCompare(b.name, locale.value, { numeric: true }),
  )) {
    const branch = map.get(row.parent || 0) || []
    branch.push(row)
    map.set(row.parent || 0, branch)
  }
  return map
})
const branches = computed(() => {
  const nodes: { item: FileEntry; depth: number }[] = []
  function visit(parent: number, depth: number) {
    for (const item of children.value.get(parent) || []) {
      nodes.push({ item, depth })
      if (open.value.has(item.id)) visit(item.id, depth + 1)
    }
  }
  if (open.value.has(0)) visit(0, 1)
  return nodes
})
watch(
  [current, () => entry(current.value)?.parent],
  ([id]) => {
    if (id > 0) {
      open.value.add(0)
      for (const f of path(entry(id)?.parent ?? null)) open.value.add(f.id)
    }
  },
  { immediate: true },
)
watch(open, (v) => localStorage.setItem(saved, JSON.stringify([...v])), { deep: true })
function expand(id: number) {
  if (open.value.has(id)) open.value.delete(id)
  else open.value.add(id)
}
function drop(e: DragEvent, id: number) {
  const data = e.dataTransfer?.files
  if (data?.length) uploads.add(data, { parent: id || null })
}
</script>
<template>
  <div class="file-tree">
    <div class="tree-row" @dragover.prevent @drop.prevent="drop($event, 0)">
      <button
        :aria-label="tr('共享文件')"
        :class="{ chosen: current === 0 }"
        :aria-current="current === 0 ? 'page' : undefined"
        @click="emit('go', folderPath())"
      >
        <LibraryIcon />{{ tr('共享文件') }}
      </button>
      <button
        v-if="folders.length"
        class="icon branch-control"
        :aria-expanded="open.has(0)"
        :aria-label="open.has(0) ? tr('收起共享文件夹') : tr('展开共享文件夹')"
        @click="expand(0)"
      >
        <ChevronRight />
      </button>
    </div>
    <div v-if="branches.length" class="tree-children">
      <div
        v-for="{ item, depth } in branches"
        :key="item.id"
        class="tree-row"
        :style="{ '--offset': Math.min(depth, 4) * 12 + 'px' }"
        @dragover.prevent
        @drop.prevent="drop($event, item.id)"
      >
        <button
          :class="{ chosen: current === item.id }"
          :aria-current="current === item.id ? 'page' : undefined"
          :title="item.name"
          @click="emit('go', folderPath(item.id))"
        >
          <Folder /><span class="ellipsis">{{ item.name }}</span>
        </button>
        <button
          class="icon branch-control"
          v-if="children.has(item.id)"
          :aria-expanded="open.has(item.id)"
          :aria-label="(open.has(item.id) ? tr('收起') : tr('展开')) + item.name"
          @click="expand(item.id)"
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.file-tree,
.tree-children {
  min-width: 0;
}
.tree-row {
  position: relative;
  display: flex;
  align-items: center;
}
.file-tree .tree-row button:first-child {
  width: 100%;
  padding-left: calc(var(--s3) + var(--offset, 0px));
  padding-right: var(--s10);
  min-width: 0;
}
.tree-children {
  max-height: 28dvh;
  overflow: auto;
  scrollbar-width: thin;
}
.tree-children .tree-row button:first-child {
  font-size: var(--body);
  font-weight: 400;
  gap: var(--s2);
}
.tree-children svg {
  width: 16px;
}
.file-tree .tree-row button.branch-control {
  width: 32px;
  min-height: 32px;
  position: absolute;
  right: 4px;
  justify-content: center;
  padding: 0;
  color: var(--sub);
}
.branch-control[aria-expanded='true'] svg {
  transform: rotate(90deg);
}
@media (max-width: 759px), (pointer: coarse) {
  .file-tree .tree-row button.branch-control {
    min-height: 40px;
    width: 40px;
    right: 0;
  }
}
</style>
