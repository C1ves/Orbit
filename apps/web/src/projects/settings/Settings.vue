<script setup lang="ts">
import { tr } from '../../i18n'

import { computed, watch, defineAsyncComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  SettingsIcon,
  PeopleIcon,
  SparkIcon,
  AgentIcon,
  StorageIcon,
  ArchiveIcon,
} from '../../shared/productIcons'
import { board, owner, archived } from '../data'
import SingleSelect from '../../shared/SingleSelect.vue'
import General from './General.vue'
import Lifecycle from './Lifecycle.vue'
import Activity from './Activity.vue'
import Members from '../Members.vue'
import ProjectName from '../ProjectName.vue'
const AgentAccess = defineAsyncComponent(() => import('../agents/AgentAccess.vue'))
const ProjectPi = defineAsyncComponent(() => import('../../assistant/ProjectPi.vue'))
const route = useRoute(),
  router = useRouter()
const p = computed(() => board.value!.project)
const base = computed(() => '/' + p.value.id + '/settings/')
const groups = computed(() => [
  { value: 'general', label: tr('基本信息'), icon: SettingsIcon, component: General },
  {
    value: 'members',
    label: p.value.manage ? tr('成员与邀请') : tr('项目成员'),
    icon: PeopleIcon,
    component: Members,
  },
  ...(p.value.manage
    ? [{ value: 'pi', label: tr('Pi 助手'), icon: SparkIcon, component: ProjectPi }]
    : []),
  { value: 'agents', label: tr('Agent 接入'), icon: AgentIcon, component: AgentAccess },
  ...(p.value.manage
    ? [{ value: 'activity', label: tr('存储与日志'), icon: StorageIcon, component: Activity }]
    : []),
  {
    value: 'lifecycle',
    label: owner.value ? tr('项目管理') : board.value!.transfer ? tr('项目交接与退出') : tr('退出项目'),
    icon: ArchiveIcon,
    component: Lifecycle,
  },
])
const current = computed(
  () => groups.value.find((g) => g.value === route.params.section) ?? groups.value[0],
)
watch(
  [() => route.params.section, () => p.value.manage],
  () => {
    if (
      route.name === 'project-settings' &&
      route.params.section &&
      current.value.value !== route.params.section
    )
      void router.replace(base.value + 'general')
  },
  { immediate: true },
)
</script>
<template>
  <main class="setup scrolling">
    <div class="setup-inner">
      <aside class="setup-side">
        <div class="setup-project">
          <div class="setup-title" :title="p.name">
            <ProjectName :project="p" :key="p.publicId" />
          </div>
          <span v-if="archived" class="muted">{{ tr('已归档 · 只读') }}</span>
        </div>
        <nav :aria-label="tr('项目设置分区')">
          <button
            v-for="g in groups"
            :key="g.value"
            :aria-current="current.value === g.value ? 'page' : undefined"
            @click="router.push(base + g.value)"
          >
            <component :is="g.icon" />{{ g.label
            }}<i v-if="g.value === 'lifecycle' && board!.transfer" class="handover-dot"></i>
          </button>
        </nav>
        <SingleSelect
          class="settings-jump"
          :label="tr('选择设置分区')"
          :options="groups"
          :model-value="current.value"
          @update:model-value="router.push(base + $event)"
        />
      </aside>
      <section class="setup-section" :class="'section-' + current.value" :key="current.value">
        <h2>{{ current.label }}</h2>
        <component
          :is="current.component"
          v-bind="['pi', 'agents'].includes(current.value) ? { project: p.id } : {}"
        />
      </section>
    </div>
  </main>
</template>
<style scoped>
.setup {
  padding: var(--s2) var(--gutter) var(--s10);
  container: setup/inline-size;
}
.setup-inner {
  max-width: 1360px;
  display: grid;
  grid-template-columns: clamp(168px, 16cqi, 208px) minmax(0, 1fr);
  gap: clamp(32px, 4cqi, 64px);
}
.setup-side {
  align-self: start;
  position: sticky;
  top: 0;
  min-width: 0;
}
.setup-title {
  --project-mark-size: 28px;
  font-size: var(--reading);
  line-height: 28px;
  letter-spacing: -0.015em;
  font-weight: var(--strong);
  overflow-wrap: anywhere;
}
.setup-title :deep(.project-name) {
  font-weight: var(--strong);
}
.setup-title :deep(.name-toggle) {
  min-height: 28px;
  width: 28px;
}
.setup-title :deep(.project-link) {
  gap: var(--s2);
}
.setup-project > span {
  display: block;
  margin-top: var(--s1);
  font-size: var(--body);
}
.setup-section {
  min-width: 0;
  container: section/inline-size;
}
.setup-section > h2 {
  margin: 0 0 var(--s4);
  line-height: 28px;
  font-size: var(--title);
  font-weight: var(--strong);
}
.setup-side nav {
  display: grid;
  gap: 4px;
  margin-top: var(--s4);
  /* Hang the hit area in the gutter so the icon follows the title's left edge. */
  margin-inline-start: calc(0px - var(--s3));
}
.setup-side button {
  justify-content: start;
  padding-inline: var(--s3);
  border: 0;
  min-height: 40px;
  gap: 12px;
  border-radius: var(--r2);
  color: var(--muted-ink);
}
.setup-side button[aria-current] {
  background: var(--choice-track);
  color: var(--ink);
  font-weight: var(--strong);
}
.setup-side :deep(.settings-jump) {
  display: none;
}
@container setup (max-width:790px) {
  .setup-inner {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--s5);
  }
  .setup-side {
    position: static;
    display: flex;
    justify-content: space-between;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
  }
  .setup-project {
    flex: 1 1 208px;
    min-width: 0;
  }
  .setup-title {
    padding: 0;
    font-size: var(--reading);
  }
  .setup-side nav,
  .setup-section > h2 {
    display: none;
  }
  .setup-side :deep(.settings-jump) {
    display: flex;
    width: auto;
    min-width: 136px;
  }
}
@container setup (max-width:380px) {
  .setup-side {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .setup-side :deep(.settings-jump) {
    width: 100%;
  }
}
@media (max-width: 759px) {
  .setup {
    padding: 12px 16px 40px;
  }
}
</style>
