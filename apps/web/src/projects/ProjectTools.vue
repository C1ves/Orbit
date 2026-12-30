<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { roles } from '../labels'

import {
  ChevronsUpDown,
  ChevronDown,
  Check,
  LayoutGrid,
  Plus,
  TicketPlus,
  Search,
  Settings2,
} from '@lucide/vue'
import { me } from '../auth/session'
import { useActionPopup } from '../shared/actionPopup'
import { board } from './data'
import ProjectName, { duplicateProjectNames } from './ProjectName.vue'
const props = defineProps<{ placement?: 'launcher' | 'picker'; disabled?: boolean; label?: string }>()
const menu = defineModel<boolean>('menu', { required: true })
const shortcut = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
const { trigger, panel, key, id } = useActionPopup(menu, 'bottom', { minWidth: 332, maxHeight: 520 })
const projects = computed(() =>
  [...(me.value?.projects ?? [])].sort(
    (a, b) => Number(b.id === board.value?.project.id) - Number(a.id === board.value?.project.id),
  ),
)
const duplicates = computed(() => duplicateProjectNames(projects.value))
const current = computed(() => {
  const p = board.value!.project
  return duplicates.value.has(p.name) ? { ...p, name: p.name + ' · #' + p.id } : p
})
const emit = defineEmits<{
  go: [path: string]
  select: [id: number]
  open: [action: 'create' | 'join']
  search: []
}>()
function switchProject(id: number) {
  if (props.disabled) return
  if (props.placement === 'picker' && id === board.value!.project.id) {
    menu.value = false
    return
  }
  emit('select', id)
}
</script>
<template>
  <div v-if="placement !== 'launcher'" class="project-select" @keydown="key">
    <button
      class="picker"
      :aria-label="label ? label + '，' + current.name : current.name"
      :disabled="disabled"
      ref="trigger"
      :aria-controls="menu ? id : undefined"
      :title="label || tr('切换项目')"
      :aria-expanded="menu"
      @click.stop="menu = !menu"
    >
      <ProjectName compact :project="current" /><ChevronDown
        v-if="placement === 'picker'"
      /><ChevronsUpDown v-else class="push" />
    </button>
    <div
      v-if="menu"
      ref="panel"
      :id="id"
      class="popover actions-card project-switcher"
      popover="manual"
      data-orbit-popup
      role="group"
      :aria-label="tr('切换项目')"
    >
      <div class="project-choices">
        <ProjectName
          v-for="p in projects"
          :key="p.publicId"
          action
          class="project-choice"
          :project="p"
          :duplicate="duplicates.has(p.name)"
          :aria-label="duplicates.has(p.name) ? p.name + tr('，项目 #') + p.id : p.name"
          :aria-current="p.id === board!.project.id ? 'true' : undefined"
          @click="switchProject(p.id)"
        >
          <span>{{ roles[p.role] }}</span>
          <span v-if="p.archived">{{ tr('已归档 · 只读') }}</span>
          <span v-if="p.id === board!.project.id" class="selected-project"
            ><Check />{{ tr('当前项目') }}</span
          >
        </ProjectName>
      </div>
      <div class="project-commands">
        <button @click="emit('go', '/' + board!.project.id + '/settings')">
          <Settings2 />{{ tr('项目设置') }}
        </button>
        <button @click="emit('go', '/?tab=projects')"><LayoutGrid />{{ tr('我的项目') }}</button>
        <button @click="$emit('open', 'create')"><Plus />{{ tr('创建项目') }}</button
        ><button @click="$emit('open', 'join')"><TicketPlus />{{ tr('加入项目') }}</button>
      </div>
    </div>
  </div>
  <button
    v-if="placement !== 'picker'"
    class="launcher"
    :aria-label="tr('搜索与命令')"
    aria-keyshortcuts="Control+K Meta+K"
    :title="tr('搜索与命令 (Ctrl / ⌘ K)')"
    @click="emit('search')"
  >
    <Search />{{ tr('搜索与命令') }}
    <kbd class="push" aria-hidden="true">{{ shortcut }}</kbd>
  </button>
</template>

<style scoped>
.project-switcher {
  width: 22rem;
}
.project-switcher:popover-open {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
}
.project-choices {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--s1);
  min-height: var(--s16);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.project-choices .project-line {
  border-radius: var(--r2);
  border: 1px solid transparent;
  background: var(--frame);
}
.project-choices .project-line:has([aria-current]) {
  background: var(--soft);
  border-color: color-mix(in srgb, var(--accent) 20%, transparent);
}
.project-choices :deep(.project-choice) {
  padding: var(--s3);
  gap: var(--s3);
}
.project-choices :deep(.name-toggle) {
  margin-right: var(--s1);
}
.project-choices .show-name {
  align-items: flex-start;
}
.project-choices .show-name :deep(.project-choice) {
  align-items: flex-start;
}
.project-choices .show-name :deep(.name-toggle) {
  margin-top: var(--s2);
}
.selected-project {
  display: inline-flex;
  align-items: center;
  color: var(--accent);
  gap: var(--s1);
}
.selected-project svg.lucide {
  width: 14px;
  height: 14px;
}
.project-commands {
  display: grid;
  flex: none;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s1);
  padding-top: var(--s2);
  border-top: 1px solid var(--line);
}
.project-commands button {
  padding-inline: var(--s2);
  gap: var(--s2);
  margin: 0;
  font-size: var(--caption);
  color: var(--muted-ink);
}
</style>
