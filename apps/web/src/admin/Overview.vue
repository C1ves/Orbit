<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref } from 'vue'
import { ArrowUpRight, CheckCheck, ChevronDown, CircleCheck, CircleAlert } from '@lucide/vue'
import { PeopleIcon, ProjectsIcon, StorageIcon } from '../shared/productIcons'
import type { OpsOverview, PlatformPi, PlatformUsage } from '@orbit/contracts'
import { useAdmin, type Filters } from './useAdmin'
import { useResource } from './useResource'
import { operationName } from './operations'
import { bytes, count, ratio, duration, moment } from './format'
import { rangeLabel, clock } from './time'
import LoadState from './LoadState.vue'
import ActivityTrend from './ActivityTrend.vue'
import UsageRing from '../shared/UsageRing.vue'
import './overview.css'

const { range, visit } = useAdmin()
const { data, error, loading, reload } = useResource<OpsOverview>(
  () => '/admin/ops/overview?range=' + range.value,
)
const pi = useResource<PlatformPi>(() => '/admin')
const usage = useResource<PlatformUsage>(() => '/admin/overview?period=24h')
function link(label: string, value: number | string, filters: Filters = {}) {
  return { label, value: typeof value === 'number' ? count(value) : value, filters }
}
const cards = computed(() => {
  if (!data.value) return []
  const { users, projects, collaboration: c, storage: s } = data.value
  return [
    {
      label: tr('用户'),
      name: 'users',
      icon: PeopleIcon,
      main: link(tr('注册用户'), users.registered, { role: 'registered' }),
      rows: [
        link(tr('今日活跃'), users.today, { activity: 'today' }),
        link(tr('当前在线'), users.online, { online: '1' }),
        link(tr('系统预留'), users.reserved, { role: 'reserved' }),
      ],
    },
    {
      label: tr('项目'),
      name: 'projects',
      icon: ProjectsIcon,
      main: link(tr('项目总数'), projects.total),
      rows: [
        link(tr('活跃项目'), projects.active, { status: 'active' }),
        link(tr('已归档'), projects.archived, { status: 'archived' }),
        link(tr('未归档'), projects.total - projects.archived, { status: 'open' }),
      ],
    },
    {
      label: tr('协作'),
      name: 'projects',
      icon: CheckCheck,
      main: link(tr('任务总数'), c.tasks, { metric: 'tasks' }),
      rows: [
        link(tr('已完成'), count(c.done) + ' · ' + ratio(c.done, c.tasks), { metric: 'done' }),
        link(tr('文档'), c.docs, { metric: 'docs' }),
        link(tr('白板'), c.canvases, { metric: 'canvases' }),
      ],
    },
    {
      label: tr('存储'),
      name: 'projects',
      icon: StorageIcon,
      main: link(tr('已用空间'), bytes(s.bytes), { sort: 'bytes' }),
      rows: [
        link(tr('文件'), s.files, { metric: 'files' }),
        link(tr('当前版本'), bytes(s.current), { sort: 'bytes' }),
        link(tr('历史与回收'), bytes(s.history + s.trash), { sort: 'bytes' }),
      ],
    },
  ]
})
const expanded = ref(false)
const piState = computed(() =>
  pi.data.value?.forced
    ? tr('部署者已停用')
    : pi.data.value?.mode !== 'live'
      ? tr('已关闭')
      : !pi.data.value.keyReady
        ? tr('缺少主密钥')
        : tr('允许使用'),
)
</script>
<template>
  <LoadState :error="error" :loading="loading && !data" @retry="reload" />
  <template v-if="data">
    <div class="metrics" :class="{ expanded }" id="platform-metrics">
      <section class="ops-card" v-for="card in cards" :key="card.label">
        <button
          class="metric-head"
          :aria-label="card.main.label + ' ' + card.main.value"
          @click="visit(card.name, card.main.filters)"
        >
          <span><component :is="card.icon" />{{ card.main.label }}<ArrowUpRight class="push" /></span>
          <strong
            >{{ card.main.value }}
            <UsageRing
              v-if="card.label === tr('存储')"
              :values="[data.storage.current, data.storage.history, data.storage.trash]"
            />
          </strong>
        </button>
        <div class="metric-links">
          <button v-for="item in card.rows" :key="item.label" @click="visit(card.name, item.filters)">
            <span>{{ item.label }}</span><b>{{ item.value }}</b>
          </button>
        </div>
      </section>
    </div>
    <div class="stats-controls">
      <button
        type="button"
        aria-controls="platform-metrics"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? tr('收起明细') : tr('更多指标') }}<ChevronDown />
      </button>
      <p v-if="data.storage.pendingObjects" class="ops-cleanup" role="status">
        {{ count(data.storage.pendingObjects) }} {{ tr('个文件对象待清理，')
        }}{{
          data.storage.pendingBytes == null
            ? tr('实际占用待核')
            : tr('暂占 ') + bytes(data.storage.pendingBytes)
        }}。
      </p>
    </div>
    <div class="overview-body">
      <ActivityTrend :overview="data" />
      <section class="ops-card ops-agents">
        <div class="panel-title">
          <h2>{{ tr('外部 API') }}</h2>
          <button @click="visit('agents')">
            {{ count(data.agents.active) }} {{ tr('份有效授权') }}<ArrowUpRight />
          </button>
        </div>
        <div class="agent-meters">
          <button @click="visit('agents')">
            <span>{{ tr('请求') }}</span><strong>{{ count(data.agents.requests) }}</strong>
          </button>
          <button @click="visit('agents', { failed: '1' })">
            <span>{{ tr('失败率') }}</span><strong :class="{ error: data.agents.failed > 0 }">{{
              ratio(data.agents.failed, data.agents.requests)
            }}</strong>
          </button>
          <button @click="visit('agents')">
            <span>{{ tr('平均耗时') }}</span><strong>{{ duration(data.agents.duration) }}</strong>
          </button>
        </div>
        <div class="panel-title">
          <h2><CircleAlert v-if="data.agents.failed" class="exception-icon" />{{ tr('近期异常') }}</h2>
          <button v-if="data.agents.failed" @click="visit('agents', { failed: '1' })">
            {{ tr('查看全部') }}<ArrowUpRight />
          </button>
        </div>
        <button
          v-for="event in data.agents.errors.slice(0, 3)"
          class="agent-error"
          :key="event.requestId"
          @click="visit('agents', { failed: '1' }, event.agent ?? undefined)"
        >
          <span class="error status-code">{{ event.status }}</span>
          <span class="ellipsis" :title="event.operation">{{ operationName(event.operation) }}</span>
          <span class="push">{{ moment(event.created) }}</span>
        </button>
        <p class="muted no-exceptions" v-if="!data.agents.errors.length">
          <CircleCheck />{{ tr('暂无异常') }}
        </p>
      </section>
    </div>
  </template>
  <section class="ops-card overview-pi">
    <div class="panel-title">
      <h2>{{ tr('Pi 服务') }}</h2>
      <button @click="visit('settings')">{{ tr('安全策略') }}<ArrowUpRight /></button>
    </div>
    <div class="overview-state">
      <button v-if="pi.data.value" @click="visit('settings')">
        <span class="ops-status" :class="{ success: piState === tr('允许使用') }">{{ piState }}</span>
        <strong>{{ count(pi.data.value.enabledProjects) }} {{ tr('个项目已启用') }}</strong>
      </button>
      <LoadState v-else :loading="pi.loading.value" :error="pi.error.value" @retry="pi.reload" />
      <template v-if="usage.data.value">
        <button @click="visit('calls', { period: '24h' })">
          <span>{{ tr('近 24 小时调用') }}</span><strong>{{ count(usage.data.value.count) }}</strong>
        </button>
        <button @click="visit('calls', { period: '24h', result: 'error' })">
          <span>{{ tr('调用异常') }}</span><strong :class="{ error: usage.data.value.errors }">{{
            count(usage.data.value.errors)
          }}</strong>
        </button>
        <button @click="visit('calls', { period: '24h' })">
          <span>{{ tr('联网搜索') }}</span><strong>{{ count(usage.data.value.searches) }}</strong>
        </button>
      </template>
      <LoadState
        v-else
        :loading="usage.loading.value"
        :error="usage.error.value"
        @retry="usage.reload"
      />
    </div>
  </section>
  <p class="ops-asof" v-if="data">
    <span
      >{{ rangeLabel(data.from, data.to) }} ·
      {{ data.timezone === 'Asia/Shanghai' ? tr('北京时间') : data.timezone }}</span
    >
    <span>{{ clock(data.at) }} {{ tr('更新') }}</span>
  </p>
</template>
