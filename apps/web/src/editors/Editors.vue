<script setup lang="ts">
import { tr } from '../i18n'

import { archived } from '../projects/data'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Pencil, FileText, Shapes } from '@lucide/vue'
import SingleSelect from '../shared/SingleSelect.vue'
import { user } from '../auth/session'
import { say } from '../shared/feedback'
import { board, refresh } from '../projects/data'
import { errorMessage } from '../shared/feedback'
import ResourceDialog from './ResourceDialog.vue'
import RoomView from './RoomView.vue'
import type { Resource } from '@orbit/contracts'
import './editors.css'
const props = defineProps<{ kind: Resource['kind'] }>()
const route = useRoute(),
  router = useRouter()
const list = computed(() => board.value!.resources.filter((r) => r.kind === props.kind))
const options = computed(() => list.value.map((r) => ({ value: r.id, label: r.name })))
const storage = 'orbit-editor:' + user.value.id + ':' + board.value!.project.id + ':' + props.kind
const current = computed(
  () =>
    list.value.find((r) => r.id === Number(route.params.resource || localStorage.getItem(storage))) ||
    list.value[0],
)
// A link can arrive before the new resource's project event. Never join an
// unrelated fallback room while the requested resource is still resolving.
const waitingForResource = computed(
  () => !!route.params.resource && Number(route.params.resource) !== current.value?.id,
)
const loadError = ref('')
const retryLookup = ref(0)
watch(
  () => [route.params.resource, retryLookup.value] as const,
  async ([requested]) => {
    loadError.value = ''
    if (route.name !== props.kind || !current.value) return
    if (requested && Number(requested) !== current.value.id) {
      try {
        await refresh()
      } catch (e) {
        loadError.value = errorMessage(e)
        return
      }
      if (route.name !== props.kind || route.params.resource !== requested || !current.value) return
    }
    if (route.params.resource && Number(route.params.resource) !== current.value.id)
      say(tr('资源不存在，已打开可用内容'))
    if (Number(route.params.resource) !== current.value.id)
      void router.replace({
        path: '/' + board.value!.project.id + '/' + props.kind + '/' + current.value.id,
        query: route.query,
      })
    localStorage.setItem(storage, String(current.value.id))
  },
  { immediate: true },
)
const mode = ref<'' | 'rename' | 'create'>('')
function go(id: number) {
  return router.push('/' + board.value!.project.id + '/' + props.kind + '/' + id)
}
</script>
<template>
  <div class="studio">
    <div v-if="waitingForResource" class="connecting" role="status">
      <span v-if="loadError" class="error"
        >{{ loadError }}<button @click="retryLookup++">{{ tr('重试') }}</button></span
      ><span v-else>{{ tr('正在打开…') }}</span>
    </div>
    <RoomView v-else-if="current" :resource="current" :key="current.id">
      <SingleSelect
        class="filter resource-picker"
        :label="tr('切换资源')"
        :title="current.name"
        :model-value="current.id"
        :options="options"
        variant="plain"
        :min-width="264"
        searchable
        @update:model-value="go(Number($event))"
      >
        <template #prefix>
          <component :is="kind === 'doc' ? FileText : Shapes" class="resource-kind" :class="kind" />
        </template>
      </SingleSelect>
      <template #actions v-if="!archived">
        <button
          :class="{ icon: kind !== 'doc' }"
          :title="tr('重命名')"
          :aria-label="tr('重命名')"
          @click="mode = 'rename'"
        >
          <Pencil /><span v-if="kind === 'doc'">{{ tr('重命名') }}</span>
        </button>
        <button
          :class="{ icon: kind !== 'doc' }"
          :title="kind === 'doc' ? tr('新建文档') : tr('新建白板')"
          :aria-label="kind === 'doc' ? tr('新建文档') : tr('新建白板')"
          @click="mode = 'create'"
        >
          <Plus /><span v-if="kind === 'doc'">{{ tr('新建文档') }}</span>
        </button></template
      >
    </RoomView>
    <ResourceDialog
      v-if="mode"
      :kind="kind"
      :original="mode === 'rename' ? current : undefined"
      @created="go"
      @close="mode = ''"
    />
  </div>
</template>
