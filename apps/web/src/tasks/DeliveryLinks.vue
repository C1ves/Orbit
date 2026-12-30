<script setup lang="ts">
import { tr } from '../i18n'

import type { Detail } from '@orbit/contracts'
import { FileText, Paperclip } from '@lucide/vue'
import { useRouter } from 'vue-router'
import { board, resource } from '../projects/data'
import { useLibrary } from '../files/library'
type Snapshot = NonNullable<Detail['events'][number]['artifacts']>[number]
defineProps<{ items: Snapshot[] }>()
const { entry, preview } = useLibrary(),
  router = useRouter()
function open(item: Snapshot) {
  if (item.document)
    return router.push({
      name: 'doc',
      params: { p: board.value!.project.id, resource: item.document },
      query: { version: item.versionId },
    })
  if (item.file) return preview({ file: item.file, version: item.versionId, page: item.page })
}
</script>
<template>
  <div class="edition-links">
    <button
      v-for="item in items"
      :key="(item.file ? 'f' : 'd') + item.versionId"
      @click="open(item)"
      :disabled="!!item.file && !entry(item.file)"
    >
      <template v-if="item.file"
        ><Paperclip /><span class="ellipsis">{{ entry(item.file)?.name || tr('文件已删除') }}</span> v{{
          item.number
        }}
        <span v-if="item.page">{{ tr('第 {0} 页', item.page) }}</span></template
      >
      <template v-else-if="item.document"
        ><FileText /><span class="ellipsis">{{ resource(item.document)?.name }}</span>
        {{ tr('· 提交版') }}</template
      >
    </button>
  </div>
</template>
<style scoped>
.edition-links {
  display: grid;
  justify-items: start;
  gap: 4px;
  padding-block: 4px;
}
.edition-links button {
  min-width: 0;
  max-width: 100%;
  font-size: var(--body);
  background: var(--canvas);
  color: var(--muted-ink);
  font-weight: var(--medium);
  padding-inline: 10px;
}
.edition-links svg {
  width: 16px;
  height: 16px;
}
</style>
