<script setup lang="ts">
import { tr } from '../i18n'

import { computed, defineAsyncComponent, ref, toRef, watch } from 'vue'
import { roles } from '../labels'
import { type Project } from '@orbit/contracts'
import {
  Plus,
  Ticket,
  ArrowUpRight,
  Search,
  SearchX,
  X,
  CloudOff,
  HardDrive,
  CloudDownload,
  RefreshCw,
} from '@lucide/vue'
import { DocumentIcon, LibraryIcon, BinIcon } from '../shared/productIcons'
import { me, user } from '../auth/session'
import { desktop, offline, cachedProjects, preparingProjects } from '../desktop/status'
import { projectScope } from '../desktop/db'
import ProjectActions from './ProjectActions.vue'
import ProjectName from './ProjectName.vue'
import OrbitArt from '../shared/OrbitArt.vue'

const props = defineProps<{
  projects: Project[]
  duplicates: Set<string>
  last: number
}>()
defineEmits<{ open: [mode: 'create' | 'join']; visit: [id: number] }>()
const projects = toRef(props, 'projects')
const ProjectTrash = defineAsyncComponent(() => import('./ProjectTrash.vue'))
const ProjectCopy =
  import.meta.env.MODE === 'desktop'
    ? defineAsyncComponent(() => import('../desktop/ProjectCopy.vue'))
    : undefined
const selectedCopy = ref<number>()
const copyProject = computed(() => me.value?.projects.find((p) => p.id === selectedCopy.value))
const cached = (p: Project) => cachedProjects.has(projectScope(user.value.id, p))
const preparing = (p: Project) => preparingProjects.has(projectScope(user.value.id, p))
const copyLabel = (p: Project) =>
  preparing(p)
    ? tr('准备中')
    : cached(p)
      ? tr('本机副本')
      : offline.value
        ? tr('需联网')
        : tr('离线使用')
const showTrash = ref(false)
const search = ref<HTMLInputElement>()
const query = ref('')
const status = ref<'all' | 'active' | 'archived'>('all')
const multiple = computed(() => projects.value.length > 1)
const canFilter = computed(
  () => projects.value.some((p) => !!p.archived) && projects.value.some((p) => !p.archived),
)
const canSearch = computed(() => projects.value.length >= 4 || props.duplicates.size > 0)
const matches = computed(() => {
  const term = query.value.trim().toLowerCase()
  return term
    ? projects.value.filter((p) => p.name.toLowerCase().includes(term) || '#' + p.id === term)
    : projects.value
})
const filters = computed(() => {
  const total = matches.value.length
  const archived = matches.value.filter((p) => p.archived).length
  return [
    { value: 'all', label: tr('全部'), count: total },
    { value: 'active', label: tr('活跃'), count: total - archived },
    { value: 'archived', label: tr('已归档'), count: archived },
  ] as const
})
const visible = computed(() =>
  status.value === 'all'
    ? matches.value
    : matches.value.filter((p) => !!p.archived === (status.value === 'archived')),
)
function clearSearch(clearStatus = false) {
  if (clearStatus) status.value = 'all'
  query.value = ''
  search.value?.focus()
}
watch([canSearch, canFilter], ([searchable, filterable]) => {
  if (!filterable) status.value = 'all'
  if (!searchable) query.value = ''
})
</script>
<template>
  <section
    class="catalog-block"
    :aria-label="tr('项目目录')"
    :class="{
      empty: !projects.length,
      solo: projects.length === 1,
      pair: projects.length === 2,
      multiple: canFilter || canSearch,
    }"
  >
    <OrbitArt v-if="!projects.length" compact />
    <div class="home-top">
      <div class="home-heading">
        <h1>{{ tr('我的项目') }}</h1>
        <span class="projects-total" v-if="multiple && !canFilter">{{ projects.length }}</span>
        <p v-if="!projects.length && !offline" class="muted">
          {{ tr('为团队创建共享空间，或用邀请码加入已有项目。') }}
        </p>
      </div>
      <div v-if="canFilter || canSearch" class="project-tools">
        <div
          v-if="canFilter"
          class="project-filters segments"
          role="group"
          :aria-label="tr('项目状态')"
          :style="{ '--filter-index': filters.findIndex((f) => f.value === status) }"
        >
          <button
            v-for="filter in filters"
            :key="filter.value"
            :aria-pressed="filter.value === status"
            @click="status = filter.value"
          >
            {{ filter.label }}<span>{{ filter.count }}</span>
          </button>
        </div>
        <div class="project-search" v-if="canSearch">
          <Search aria-hidden="true" />
          <input
            ref="search"
            v-model="query"
            type="search"
            :placeholder="tr('搜索名称或输入 #编号')"
            :aria-label="tr('搜索项目')"
            autocomplete="off"
            :spellcheck="false"
            @keydown.esc="!$event.isComposing && clearSearch()"
          />
          <button
            v-if="query"
            class="icon"
            :aria-label="tr('清空搜索')"
            :title="tr('清空搜索')"
            @click="clearSearch()"
          >
            <X />
          </button>
        </div>
      </div>
      <div class="home-actions">
        <button
          class="primary"
          :aria-label="tr('创建项目')"
          :disabled="offline"
          @click="$emit('open', 'create')"
        >
          <Plus /><span>{{ tr('创建项目') }}</span>
        </button>
        <button
          class="outline"
          :aria-label="tr('加入项目')"
          :disabled="offline"
          @click="$emit('open', 'join')"
        >
          <Ticket /><span>{{ tr('加入项目') }}</span>
        </button>
        <button
          type="button"
          class="project-trash"
          :title="tr('项目回收站')"
          :aria-label="tr('项目回收站')"
          :disabled="offline"
          @click="showTrash = true"
        >
          <BinIcon /><span>{{ tr('项目回收站') }}</span>
        </button>
      </div>
    </div>
    <p v-if="offline" class="home-offline" role="status">
      <CloudOff />{{ tr('已离线。可打开已有本机副本的项目，创建、加入和访问回收站需联网。') }}
    </p>
    <div v-if="projects.length" class="project-catalog">
      <TransitionGroup
        v-if="visible.length"
        tag="section"
        class="projects"
        :css="false"
        move-class="project-list-move"
        :class="{ four: projects.length === 4 }"
        :aria-label="tr('项目列表')"
      >
        <article
          v-for="p in visible"
          :key="p.publicId"
          class="project-card"
          :class="{ resumed: p.id === last, archived: p.archived }"
        >
          <ProjectName
            action
            cover
            class="entry"
            :project="p"
            :disabled="offline && !cached(p)"
            :duplicate="duplicates.has(p.name)"
            @click="$emit('visit', p.id)"
          >
            <span>{{ roles[p.role] }}</span>
            <span v-if="p.archived">{{ tr('已归档 · 只读') }}</span>
            <span v-if="p.id === last" class="last-opened">{{ tr('上次打开') }}</span>
            <span v-if="offline && !cached(p)" class="project-open">{{ tr('未缓存') }}</span>
            <template #after>
              <span v-if="p.total && p.done !== undefined" class="completion">
                <progress
                  :aria-label="tr('任务进度')"
                  :class="{ finished: p.done === p.total }"
                  :value="p.done"
                  :max="p.total"
                />
                <span class="completion-stats">{{ tr('已完成 ') + p.done + ' / ' + p.total }}</span>
              </span>
              <span v-else-if="p.materials" class="materials">
                <span v-if="p.materials.docs"
                  ><DocumentIcon />{{ p.materials.docs }} {{ tr('篇文档') }}</span
                >
                <span v-if="p.materials.files"
                  ><LibraryIcon />{{ p.materials.files }} {{ tr('个文件') }}</span
                >
              </span>
              <ArrowUpRight v-if="!offline || cached(p)" class="project-arrow" aria-hidden="true" />
            </template>
          </ProjectName>
          <div class="project-corner">
            <button
              v-if="desktop"
              class="project-cache"
              :title="copyLabel(p)"
              :aria-description="copyLabel(p)"
              :aria-label="tr('管理本机副本，项目 #') + p.id"
              aria-haspopup="dialog"
              @click="selectedCopy = p.id"
            >
              <RefreshCw v-if="preparing(p)" class="spinner" />
              <HardDrive v-else-if="cached(p)" />
              <CloudDownload v-else />
              <span>{{ copyLabel(p) }}</span>
            </button>
            <ProjectActions v-if="!offline || cached(p)" :project="p" />
          </div>
        </article>
      </TransitionGroup>
      <div v-else-if="multiple" class="project-no-results">
        <SearchX aria-hidden="true" />
        <p role="status">{{ tr('没有符合条件的项目') }}</p>
        <button class="text" @click="clearSearch(true)">{{ tr('清除筛选') }}</button>
      </div>
    </div>
  </section>

  <ProjectTrash v-if="showTrash" @close="showTrash = false" />
  <ProjectCopy v-if="desktop && copyProject" :project="copyProject" @close="selectedCopy = undefined" />
</template>
<style src="./home.css"></style>
