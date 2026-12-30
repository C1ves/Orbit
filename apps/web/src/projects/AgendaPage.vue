<script setup lang="ts">
import { tr, locale } from '../i18n'

import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronRight, CheckCheck, RotateCw, CloudOff, Search, X } from '@lucide/vue'
import { states } from '../labels'

import { today } from '../shared/feedback'
import ProjectMark from '../shared/ProjectMark.vue'
import ProjectName, { projectLabel } from './ProjectName.vue'
import { messagesOnline } from '../messages/inbox'
import { useAgenda } from './agenda'

const props = defineProps<{ duplicates: Set<string> }>()
const router = useRouter()
const current = ref(today())
const { available, tasks, total, busy, failed, refresh, status, search, searching } = useAgenda()
const filters = {
  get all() {
    return tr('全部')
  },
  get todo() {
    return states.todo
  },
  get doing() {
    return states.doing
  },
}
const filtered = computed(() => !!search.value.trim() || status.value !== 'all')
const searchField = ref<HTMLInputElement>()
function clearTaskSearch(reset = false) {
  search.value = ''
  if (reset) status.value = 'all'
  searchField.value?.focus()
}

const sourceName = (item: { project: number; name: string }) =>
  projectLabel(item.name, item.project, props.duplicates.has(item.name))
function openTask(task: { project: number; id: number }) {
  void router.push({ path: '/' + task.project + '/board', query: { task: String(task.id) } })
}

function dueLabel(due: string) {
  const delta = Math.round((Date.parse(current.value) - Date.parse(due)) / 86400000)
  if (delta === 0) return tr('今天')
  if (delta > 0) return delta === 1 ? tr('逾期 1 天') : tr('逾期 {0} 天', delta)
  if (delta === -1) return tr('明天截止')
  return due.slice(0, 4) === current.value.slice(0, 4)
    ? new Date(due).toLocaleDateString(locale.value, { timeZone: 'UTC', month: 'short', day: 'numeric' })
    : due
}
let timer: number | undefined
onMounted(() => {
  timer = window.setInterval(() => {
    current.value = today()
  }, 60000)
})
onBeforeUnmount(() => window.clearInterval(timer))

function group(due: string | null) {
  if (!due) return tr('未设截止日期')
  return due < current.value ? tr('已逾期') : due === current.value ? tr('今天截止') : tr('接下来')
}
</script>
<template>
  <section class="full-agenda" :aria-label="tr('待办任务')">
    <h1>
      {{ tr('待办任务') }} <span v-if="total && !searching">{{ total }}</span>
    </h1>
    <div v-if="available" class="agenda-tools">
      <div class="segments" role="group" :aria-label="tr('待办状态')">
        <button
          v-for="(label, value) in filters"
          :key="value"
          :aria-pressed="status === value"
          @click="status = value"
        >
          {{ label }}
        </button>
      </div>
      <label class="project-search">
        <Search />
        <input
          type="search"
          v-model="search"
          :aria-label="tr('搜索待办')"
          maxlength="120"
          ref="searchField"
          :placeholder="tr('搜索任务、项目或 #编号')"
          autocomplete="off"
          @keydown.esc="!$event.isComposing && clearTaskSearch()"
        />
        <button
          v-if="search"
          class="icon"
          :aria-label="tr('清空搜索')"
          @click.prevent="clearTaskSearch()"
        >
          <X />
        </button>
      </label>
    </div>

    <div class="agenda-list" :aria-busy="busy || searching">
      <p v-if="!messagesOnline" class="status"><CloudOff />{{ tr('联网后同步你的待办') }}</p>
      <p v-else-if="searching" class="status" role="status">{{ tr('正在查找…') }}</p>
      <p v-else-if="failed" class="status">
        {{ tr('待办同步中断')
        }}<button class="outline" :disabled="busy" @click="refresh()">
          <RotateCw :class="{ spinner: busy }" />{{ tr('重试') }}
        </button>
      </p>
      <p v-else-if="filtered && !tasks.length && !busy" class="status" role="status">
        {{ tr('没有符合条件的待办')
        }}<button class="text" @click="clearTaskSearch(true)">{{ tr('清除筛选') }}</button>
      </p>
      <p v-else-if="!tasks.length" class="status">
        <CheckCheck v-if="!busy" />{{ busy ? tr('正在同步…') : tr('当前没有待办') }}
      </p>
      <template v-else>
        <template v-for="(task, index) in tasks" :key="task.id">
          <h2 v-if="index === 0 || group(tasks[index - 1].due) !== group(task.due)">
            {{ group(task.due) }}
          </h2>
          <button :data-task="task.id" class="agenda-task" @click="openTask(task)">
            <span
              class="agenda-state"
              :class="{ doing: task.state === 'doing' }"
              :aria-label="states[task.state]"
            ></span>
            <span class="agenda-content">
              <bdi>{{ task.title }}</bdi>
              <span class="agenda-meta">
                <ProjectMark :project="task" />
                <ProjectName
                  compact
                  :project="{ id: task.project, name: task.name, publicId: task.publicId }"
                  :duplicate="duplicates.has(task.name)"
                  :title="sourceName(task)"
                />
                <span>{{ duplicates.has(task.name) ? tr('任务 ') : '' }}#{{ task.num }}</span>
                <span>{{ states[task.state] }}</span>
              </span>
            </span>
            <time
              v-if="task.due"
              :datetime="task.due"
              :title="task.due"
              :class="{ late: task.due < current }"
              >{{ dueLabel(task.due) }}</time
            >
            <ChevronRight />
          </button>
        </template>
      </template>
      <button
        class="text"
        v-if="!searching && tasks.length < total"
        :disabled="busy"
        @click="refresh(true)"
      >
        {{ tr('加载更多') }}
      </button>
    </div>
  </section>
</template>
<style scoped src="./agenda.css"></style>
