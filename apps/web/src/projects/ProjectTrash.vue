<script setup lang="ts">
import { tr, dateFormatter } from '../i18n'

import { ref, shallowRef, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { CloudOff, RefreshCw, RotateCcw, Search, CircleCheck } from '@lucide/vue'
import { BinIcon } from '../shared/productIcons'
import type { Identity, TrashedProject } from '@orbit/contracts'
import { me } from '../auth/session'
import { connected } from '../desktop/status'
import { api } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import ProjectName from './ProjectName.vue'
import Dialog from '../shared/Dialog.vue'
import ProjectDecision from './ProjectDecision.vue'

const emit = defineEmits<{ close: [] }>()
const account = me.value!.user.id
const loading = ref(true)
const error = ref('')
const status = ref('')
const query = ref('')
const items = shallowRef<TrashedProject[]>([])
const choice = shallowRef<{ mode: 'restore' | 'purge'; project: TrashedProject }>()
const reloadButton = ref<HTMLButtonElement>()
const list = ref<HTMLElement>()
const matched = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  return term
    ? items.value.filter((p) => p.name.toLocaleLowerCase().includes(term) || '#' + p.id === term)
    : items.value
})
const dateFormat = dateFormatter({
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
let request: AbortController | undefined
async function load() {
  choice.value = undefined
  if (!connected.value) return
  request?.abort()
  request = new AbortController()
  const signal = request.signal
  loading.value = true
  error.value = status.value = ''
  try {
    const inbox = await api<{ items: TrashedProject[] }>('/project-trash', undefined, 'GET', signal)
    if (signal.aborted || me.value?.user.id !== account) return
    items.value = inbox.items
    if (inbox.items.length <= 5) query.value = ''
  } catch (e) {
    if (!signal.aborted) error.value = errorMessage(e)
  } finally {
    if (!signal.aborted) loading.value = false
  }
}
function completed() {
  const { project, mode } = choice.value!
  const index = matched.value.findIndex((p) => p.id === project.id)
  choice.value = undefined
  items.value = items.value.filter((p) => p.id !== project.id)
  if (items.value.length <= 5) query.value = ''
  status.value =
    tr('项目 #') + project.id + (mode === 'restore' ? tr(' 已恢复到我的项目') : tr(' 已永久删除'))
  void nextTick(() => {
    const remaining = list.value?.querySelectorAll<HTMLButtonElement>('.restore-project')
    const adjacent = remaining?.[Math.min(index, remaining.length - 1)]
    ;(adjacent ?? reloadButton.value)?.focus()
  })
  if (mode === 'restore') {
    void api<Identity>('/me')
      .then((next) => {
        if (me.value?.user.id === account && next.user.id === account) me.value = next
      })
      .catch(() => {
        error.value = tr('项目已恢复，暂时无法刷新项目首页。请联网后重新加载。')
      })
  }
}
onMounted(load)
onBeforeUnmount(() => request?.abort())
watch(connected, (online) => {
  if (online) void load()
  else {
    request?.abort()
    items.value = []
    choice.value = undefined
    loading.value = false
  }
})
</script>
<template>
  <Dialog :title="tr('项目回收站')" class="trash-window" @close="!choice && emit('close')">
    <div class="trash-tools">
      <p>{{ tr('仅你拥有的项目会显示在这里。回收站不会自动清空。') }}</p>
      <button
        type="button"
        ref="reloadButton"
        class="icon"
        :disabled="loading || !connected"
        :aria-label="tr('刷新回收站')"
        @click="load"
      >
        <RefreshCw />
      </button>
    </div>
    <div v-if="items.length > 5" class="field trash-search">
      <Search aria-hidden="true" />
      <input
        v-model="query"
        type="search"
        :aria-label="tr('搜索已删除的项目')"
        :placeholder="tr('搜索名称或输入 #编号')"
        autocomplete="off"
        :spellcheck="false"
      />
    </div>
    <div class="trash-content" :aria-busy="loading" ref="list">
      <p class="trash-note" v-if="status" role="status"><CircleCheck />{{ status }}</p>
      <div class="trash-empty" v-if="!connected" role="status">
        <CloudOff />{{ tr('连接云端后可查看项目回收站') }}
      </div>
      <p class="trash-error" v-else-if="error" role="alert">{{ error }}</p>
      <div class="trash-empty" v-else-if="loading" role="status">{{ tr('正在读取回收站…') }}</div>
      <div class="trash-empty" v-else-if="!items.length" role="status">
        <BinIcon aria-hidden="true" /><strong>{{ tr('回收站为空') }}</strong>
        <p>{{ tr('你删除的项目将在这里等待恢复或永久删除。') }}</p>
      </div>
      <div class="trash-empty" v-else-if="!matched.length" role="status">
        {{ tr('没有符合条件的项目')
        }}<button class="text" @click="query = ''">{{ tr('清空搜索') }}</button>
      </div>
      <TransitionGroup v-else tag="div" class="trash-cards" :css="false" move-class="recovery-move">
        <article v-for="p of matched" :key="p.publicId" :aria-label="p.name + tr('，项目 #') + p.id">
          <ProjectName :project="p" :title="p.name">
            <span
              >{{ tr('项目 #') }}{{ p.id }} · {{ p.members }} {{ tr('位成员')
              }}{{ p.archived ? tr(' · 已归档') : '' }}</span
            >
            <time :datetime="p.deletedAt"
              >{{ dateFormat.format(new Date(p.deletedAt)) }} {{ tr('删除') }}</time
            >
          </ProjectName>
          <div class="trash-actions">
            <button class="outline restore-project" @click="choice = { mode: 'restore', project: p }">
              <RotateCcw />{{ tr('恢复项目') }}
            </button>
            <button class="purge-project" @click="choice = { mode: 'purge', project: p }">
              {{ tr('永久删除') }}
            </button>
          </div>
        </article>
      </TransitionGroup>
    </div>
  </Dialog>
  <ProjectDecision
    v-if="choice"
    :target="choice.project"
    :members="choice.project.members"
    :mode="choice.mode"
    @close="choice = undefined"
    @refresh="load"
    @done="completed"
  />
</template>
<style scoped>
.trash-window {
  width: min(740px, calc(100vw - 24px));
  overscroll-behavior: contain;
}
.trash-window :deep(.modal > header) {
  margin-bottom: var(--s1);
}
.trash-tools {
  display: flex;
  align-items: center;
  gap: var(--s3);
  justify-content: space-between;
  color: var(--sub);
  font-size: var(--body);
}
.trash-search {
  margin-top: var(--s3);
}
.trash-content {
  margin-top: var(--s4);
  max-height: max(34dvh, calc(88dvh - 216px));
  padding: 3px;
  margin-inline: -3px;
  overflow: auto;
  container: recovery/inline-size;
  overscroll-behavior: contain;
}
.trash-note,
.trash-error {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-bottom: var(--s3);
  color: var(--green);
  font-size: var(--body);
}
.trash-error {
  color: var(--red);
}
.trash-empty {
  display: grid;
  justify-items: center;
  text-align: center;
  gap: var(--s2);
  padding: var(--s10) var(--s4);
  color: var(--sub);
  font-size: var(--body);
}
.trash-empty strong {
  font-size: var(--reading);
  color: var(--ink);
}
.trash-empty svg {
  width: 32px;
  height: 32px;
  margin-bottom: var(--s2);
}
.trash-cards {
  display: grid;
  gap: var(--s3);
}
.trash-cards article {
  display: grid;
  align-items: center;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--s4);
  --project-mark-size: 40px;
  padding: var(--s4);
  border-radius: var(--r3);
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--lift);
}
.trash-cards article:focus-within {
  border-color: var(--control);
}
.trash-cards :deep(.project-name) {
  font-size: var(--reading);
  font-weight: var(--strong);
}
.trash-cards :deep(.project-meta) {
  display: grid;
  gap: 2px;
  font-size: var(--caption);
  overflow-wrap: anywhere;
}
.trash-cards :deep(.project-number) {
  font-variant-numeric: tabular-nums;
}
.trash-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--s1);
}
.restore-project {
  box-shadow: var(--card-shadow);
}
.purge-project {
  color: var(--red);
}
.purge-project:hover:enabled {
  background: color-mix(in srgb, var(--red) 8%, transparent);
}
.recovery-move {
  transition: transform var(--normal) var(--ease);
}
@container recovery (max-width: 580px) {
  .trash-cards article {
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    padding: var(--s3);
    gap: var(--s3);
    --project-mark-size: 32px;
  }
  .trash-actions {
    grid-column: 1 / -1;
    justify-content: flex-end;
  }
  .trash-actions button {
    padding-inline: var(--s2);
  }
}
@container recovery (max-width: 280px) {
  .restore-project svg {
    display: none;
  }
}
</style>
