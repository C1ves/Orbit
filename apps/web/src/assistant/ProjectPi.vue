<script setup lang="ts">
import { tr } from '../i18n'

import { computed, toRef } from 'vue'
import { RefreshCw } from '@lucide/vue'
import Models from '../admin/Models.vue'
import Settings from '../admin/Settings.vue'
import ConfirmAction from '../admin/ConfirmAction.vue'
import ProjectCalls from './ProjectCalls.vue'
import { provideProjectPi } from './useProjectPi'
const props = defineProps<{ project: number; embedded?: boolean }>()
const {
  data,
  tab,
  show,
  enableOpen,
  enable,
  canEnable,
  current,
  destinations,
  models,
  settings,
  blocker,
  error,
  retry,
  refreshing,
  reload,
} = provideProjectPi(toRef(props, 'project'))
const tabs = {
  get models() {
    return tr('模型')
  },
  get settings() {
    return tr('使用设置')
  },
  get calls() {
    return tr('调用记录')
  },
}
const hasSearch = computed(() =>
  models.value.some(
    (m) =>
      m.features?.webSearch &&
      data.value!.availableModels.includes(m.id) &&
      (settings.value.selectable || settings.value.defaultModel === m.id),
  ),
)
</script>
<template>
  <div class="project-pi" :key="project">
    <div class="row pi-menus">
      <div class="segments" role="group" :aria-label="tr('Pi 配置')">
        <button v-for="(name, id) in tabs" :key="id" :aria-pressed="tab === id" @click="show(id)">
          {{ name }}
        </button>
      </div>
      <button class="icon push" :aria-label="tr('刷新 Pi 设置')" :disabled="refreshing" @click="reload">
        <RefreshCw />
      </button>
    </div>
    <div v-if="error" class="admin-alert" role="alert">
      {{ error }}<button v-if="retry" @click="retry()">{{ tr('重试') }}</button>
    </div>
    <p v-if="blocker && tab !== 'calls'" class="muted" role="status">{{ blocker }}</p>
    <template v-if="data">
      <Models v-if="tab === 'models'" />
      <Settings v-else-if="tab === 'settings'" />
      <ProjectCalls v-else />
      <ConfirmAction
        v-if="enableOpen && canEnable"
        :title="tr('开启本项目 Pi？')"
        :action="tr('确认开启')"
        @close="enableOpen = false"
        @confirm="enable"
      >
        {{ tr('默认使用') }} {{ current?.name }}{{ tr('。成员提交的消息和授权资料将发送至') }}
        {{ destinations }}。
        <span v-if="hasSearch">{{
          tr('搜索词发往 api.deepseek.com，成功返回结果的搜索按次独立计费。')
        }}</span>
      </ConfirmAction>
    </template>
    <p v-else-if="refreshing" class="muted" role="status">{{ tr('正在读取配置…') }}</p>
  </div>
</template>
<style>
.project-pi .pi-menus {
  margin-bottom: var(--s5);
  gap: var(--s2);
}
.project-pi .panel-title h2 {
  font-size: var(--reading);
  font-weight: var(--strong);
  margin: 0;
}
.project-pi .admin-panel {
  background: var(--surface);
}
@container (max-width:480px) {
  .project-pi .pi-menus .segments {
    flex: 1;
  }
  .project-pi .pi-menus .segments button {
    padding-inline: var(--s2);
    flex: auto;
  }
  .project-pi .pi-menus .icon {
    padding-inline: var(--s1);
    min-width: 32px;
  }
  .project-pi .admin-panel {
    padding-inline: var(--s3);
  }
}
.project-pi .admin-empty {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: var(--s5);
  padding: var(--s8) var(--s4);
  min-height: min(38dvh, 280px);
  color: var(--sub);
}
.project-pi .admin-empty h2 {
  color: var(--ink);
}
.project-pi .admin-alert {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s3);
  align-items: center;
  padding: var(--s2) var(--s3);
  border-radius: var(--r2);
  color: var(--red);
  background: color-mix(in srgb, var(--red) 6%, transparent);
  margin-bottom: var(--s4);
  overflow-wrap: anywhere;
}
.project-pi .admin-alert button {
  margin-left: auto;
}
.project-pi .admin-panel {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--r3);
  box-shadow: var(--card-shadow);
  padding: var(--s4) var(--s5);
}
.project-pi .panel-title {
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.project-pi .model-state {
  display: inline-flex;
  align-items: center;
  gap: var(--s2);
  white-space: nowrap;
  font-weight: var(--medium);
}
.project-pi .model-state {
  color: var(--sub);
}
.project-pi .model-state::before {
  content: '';
  display: block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
}
.project-pi .model-state:is([data-status='测试通过'], [data-status='Test passed']) {
  color: var(--green);
}
.project-pi .model-state:is([data-status='测试失败'], [data-status='Test failed']) {
  color: var(--red);
}
.project-pi .model-state:is([data-status='仅对话'], [data-status='Chat only']) {
  color: var(--ink);
}
.project-pi .switch-track {
  flex: none;
  display: flex;
  width: 40px;
  height: 24px;
  padding: 3px;
  border-radius: var(--pill);
  background: color-mix(in srgb, var(--sub) 55%, transparent);
  transition: background var(--fast);
}
.project-pi .switch-track::after {
  content: '';
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 1px 3px #18203a35;
  transition: transform var(--normal) var(--ease);
}
.project-pi [role='switch'][aria-checked='true'] .switch-track {
  background: var(--primary);
}
.project-pi [role='switch'][aria-checked='true'] .switch-track::after {
  transform: translateX(16px);
}
</style>
