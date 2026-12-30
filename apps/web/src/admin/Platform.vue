<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { ArrowLeft, RefreshCw, CalendarDays, Menu } from '@lucide/vue'
import {
  OverviewIcon,
  PeopleIcon,
  ProjectsIcon,
  AgentIcon,
  PulseIcon,
  SettingsIcon,
  HistoryIcon,
  ShieldIcon,
  CardsIcon,
  TableIcon,
} from '../shared/productIcons'
import SingleSelect from '../shared/SingleSelect.vue'
import DisplayOptions from '../shared/DisplayOptions.vue'
import ThemeToggle from '../shared/ThemeToggle.vue'
import { openSecurity } from '../auth/reauth'
import { provideAdmin, ranges, periods } from './useAdmin'
import './platform.css'
import './operations.css'

const {
  surface,
  section,
  range,
  period,
  visit,
  router,
  pending,
  update,
  reload,
  hasRecords,
  recordView,
  selectView,
} = provideAdmin()
const layouts = [
  {
    value: 'cards',
    get label() {
      return tr('卡片')
    },
    icon: CardsIcon,
  },
  {
    value: 'table',
    get label() {
      return tr('表格')
    },
    icon: TableIcon,
  },
] as const
const tabs = [
  {
    value: 'overview',
    get label() {
      return tr('平台概览')
    },
    icon: OverviewIcon,
  },
  {
    value: 'users',
    get label() {
      return tr('用户管理')
    },
    icon: PeopleIcon,
  },
  {
    value: 'projects',
    get label() {
      return tr('项目管理')
    },
    icon: ProjectsIcon,
  },
  {
    value: 'agents',
    get label() {
      return tr('Agent 授权')
    },
    icon: AgentIcon,
  },
  {
    value: 'calls',
    get label() {
      return tr('Pi 用量')
    },
    icon: PulseIcon,
  },
  {
    value: 'settings',
    get label() {
      return tr('安全策略')
    },
    icon: SettingsIcon,
  },
  {
    value: 'audit',
    get label() {
      return tr('操作审计')
    },
    icon: HistoryIcon,
  },
]
const title = computed(() => tabs.find((item) => item.value === section.value)?.label)
function changeTime(value: string) {
  update(section.value === 'calls' ? { period: value } : { range: value, day: undefined })
}
</script>
<template>
  <div class="admin">
    <aside>
      <div class="brand">
        <img src="/orbit.svg" alt="" />Orbit <small>{{ tr('平台管理') }}</small>
      </div>
      <nav :aria-label="tr('平台管理')">
        <button
          v-for="tab in tabs"
          :key="tab.value"
          :aria-current="tab.value === section ? 'page' : undefined"
          @click="visit(tab.value)"
        >
          <component :is="tab.icon" />{{ tab.label }}
        </button>
      </nav>
      <SingleSelect
        class="admin-navigation"
        variant="plain"
        :label="tr('管理分区')"
        :min-width="208"
        :options="tabs"
        :model-value="section"
        @update:model-value="visit"
      >
        <template #prefix><Menu />{{ tr('平台管理') }}</template>
      </SingleSelect>
      <div class="admin-exit">
        <button
          class="back"
          @click="router.push('/')"
          :aria-label="tr('返回工作区')"
          :title="tr('返回工作区')"
        >
          <ArrowLeft /><span>{{ tr('返回工作区') }}</span>
        </button>
        <button
          class="account-security"
          :aria-label="tr('账号安全')"
          :title="tr('账号安全')"
          @click="openSecurity"
        >
          <ShieldIcon /><span>{{ tr('账号安全') }}</span>
        </button>
        <DisplayOptions />
        <ThemeToggle />
      </div>
    </aside>
    <div class="admin-page">
      <main ref="surface" :data-section="section">
        <div class="wrap">
          <header class="row">
            <h1>{{ title }}</h1>
            <div
              v-if="hasRecords"
              class="segments record-switch"
              role="group"
              :aria-label="tr('记录视图')"
              :data-view="recordView"
            >
              <button
                v-for="choice in layouts"
                :key="choice.value"
                :aria-pressed="choice.value === recordView"
                :aria-label="choice.label + tr('视图')"
                :title="choice.label + tr('视图')"
                @click="selectView(choice.value)"
              >
                <component :is="choice.icon" /><span>{{ choice.label }}</span>
              </button>
            </div>
            <div class="row push">
              <SingleSelect
                v-if="section !== 'settings'"
                :label="tr('统计时间')"
                :options="section === 'calls' ? periods : ranges"
                :model-value="section === 'calls' ? period : range"
                variant="plain"
                align="end"
                :min-width="184"
                @update:model-value="changeTime"
              >
                <template #prefix><CalendarDays /></template>
              </SingleSelect>
              <button
                class="icon"
                :aria-label="tr('刷新')"
                :title="tr('刷新')"
                :disabled="pending > 0"
                @click="reload"
              >
                <RefreshCw :class="{ spinner: pending > 0 }" />
              </button>
            </div>
          </header>
          <RouterView :key="section" />
        </div>
      </main>
    </div>
  </div>
</template>
