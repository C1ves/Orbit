<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { ListTodo, FileQuestion } from '@lucide/vue'
import type { SpaceRef } from '@orbit/contracts'
import { DocumentIcon } from '../shared/productIcons'
import { useLibrary } from '../files/library'
import FileIcon from '../files/FileIcon.vue'
import FileName from '../files/FileName.vue'

const props = defineProps<{ item: SpaceRef }>()
const { entry } = useLibrary()
const file = computed(() =>
  props.item.kind === 'file' && props.item.name ? entry(props.item.id) : undefined,
)
const type = {
  get doc() {
    return tr('文档')
  },
  get task() {
    return tr('任务')
  },
  get file() {
    return tr('文件')
  },
}
</script>

<template>
  <span class="reference-label" :class="item.kind" :title="item.name || undefined">
    <template v-if="!item.name">
      <FileQuestion /><span class="ellipsis">{{ type[item.kind] }}{{ tr('不可用') }}</span>
    </template>
    <template v-else-if="item.kind === 'file'">
      <FileIcon :kind="file?.kind ?? 'other'" :name="item.name" /><FileName :name="item.name" />
    </template>
    <template v-else>
      <ListTodo v-if="item.kind === 'task'" /><DocumentIcon v-else />
      <small v-if="item.num">#{{ item.num }}</small>
      <span class="ellipsis">{{ item.name }}</span>
    </template>
  </span>
</template>

<style scoped>
.reference-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  font-size: var(--caption);
}
.reference-label > svg {
  width: 17px;
  height: 17px;
  flex: none;
}
.reference-label.doc .product-icon {
  color: var(--green);
  --wash: 8%;
  --shade-ink: 20%;
}
.reference-label .lucide-list-todo {
  color: var(--accent);
}
.reference-label small {
  color: var(--sub);
  font-size: var(--tiny);
  font-variant-numeric: tabular-nums;
}
</style>
