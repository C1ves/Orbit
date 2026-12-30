<script setup lang="ts">
import { tr, dateFormatter } from '../../i18n'

import { ref, onMounted } from 'vue'
import { project, who } from '../data'
import { api } from '../../shared/api'
import { errorMessage } from '../../shared/feedback'
import StorageSummary from '../../shared/StorageSummary.vue'
import type { OpsStorage, UploadLimits } from '@orbit/contracts'
import UploadLimit from './UploadLimit.vue'
import { onProjectEvent } from '../useProject'
type Row = { id: number; action: string; created: string; actor: number; entity: string; target: number }
type Page = OpsStorage & UploadLimits & { events: Row[]; next: number | null }
const timestamp = dateFormatter({
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const data = ref<Page>(),
  busy = ref(false),
  error = ref('')
let sequence = 0
async function load(more = false) {
  const ticket = ++sequence
  busy.value = true
  error.value = ''
  try {
    const page = await api<Page>(
      project.value + '/activity' + (more && data.value?.next ? '?before=' + data.value.next : ''),
    )
    if (ticket !== sequence) return
    const previous = data.value
    if (!previous) data.value = page
    else if (more) data.value = { ...page, events: [...previous.events, ...page.events] }
    else {
      const older = previous.events.filter((item) => item.id < (page.events.at(-1)?.id ?? 0))
      data.value = {
        ...page,
        events: [...page.events, ...older],
        next: older.length ? previous.next : page.next,
      }
    }
  } catch (e) {
    if (ticket === sequence) error.value = errorMessage(e)
  } finally {
    if (ticket === sequence) busy.value = false
  }
}
onMounted(() => load())
onProjectEvent('files-changed', () => void load())
</script>
<template>
  <template v-if="data">
    <StorageSummary :stats="data" :quota="data.quota">
      <div class="row file-count">
        <span class="muted">{{ data.files }} {{ tr('个文件') }}</span>
        <UploadLimit v-if="data.defaultUploadMiB" :limits="data" @reload="load()" />
      </div>
    </StorageSummary>
    <h3>{{ tr('管理记录') }}</h3>
    <div v-if="data.events.length" class="activity-list">
      <div class="activity" v-for="item in data.events" :key="item.id">
        <span
          >{{ tr(item.action)
          }}<template v-if="item.entity === 'membership'"> · {{ who(item.target) }}</template></span
        >
        <span class="muted">{{
          item.actor && who(item.actor) !== tr('未分配') ? who(item.actor) : tr('平台')
        }}</span>
        <time class="muted" :datetime="item.created">{{
          timestamp.format(new Date(item.created))
        }}</time>
      </div>
    </div>
    <p v-else class="muted">{{ tr('暂无管理记录') }}</p>
  </template>
  <p v-if="error" class="error">{{ error }}</p>
  <button v-if="data?.next || error || busy" :disabled="busy" @click="load(!!data?.next)">
    {{ busy ? tr('正在读取…') : error ? tr('重试') : tr('更多记录') }}
  </button>
</template>
<style scoped>
.file-count {
  flex-wrap: wrap;
}
.activity-list {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) max-content;
  column-gap: var(--s4);
  font-size: var(--body);
  overflow-wrap: anywhere;
}
.activity {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: baseline;
  padding-block: var(--s3);
}
.activity time {
  font-variant-numeric: tabular-nums;
}
@container (max-width:580px) {
  .activity-list {
    grid-template-columns: minmax(0, 1fr) max-content;
    column-gap: var(--s3);
  }
  .activity {
    row-gap: var(--s1);
  }
  .activity > :first-child {
    grid-column: 1 / -1;
  }
  .activity .muted {
    font-size: var(--caption);
  }
}
@container (max-width:16rem) {
  .activity-list {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
