<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { skills } from '../labels'
import { type Skill, type Metrics, type Activity } from '@orbit/contracts'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { useProjectPi } from './useProjectPi'
import UsageChart from '../shared/UsageChart.vue'
import SingleSelect from '../shared/SingleSelect.vue'
import { dateTime } from '../admin/time'
const { modelOptions, modelName, route, request, filter } = useProjectPi()
const { result, waiting, failure, retryRequest } = request<{ total: number; rows: Activity[] }>('calls')
const {
  result: totals,
  failure: summaryError,
  retryRequest: retrySummary,
} = request<Metrics>('overview')
const page = computed(() => Number(route.query.page) || 1)
const periods = [
  {
    value: '24h',
    get label() {
      return tr('最近 24 小时')
    },
  },
  {
    value: '7d',
    get label() {
      return tr('最近 7 天')
    },
  },
]
const types = [
  {
    value: '',
    get label() {
      return tr('全部类别')
    },
  },
  {
    value: 'test',
    get label() {
      return tr('模型测试')
    },
  },
  {
    value: 'live',
    get label() {
      return tr('成员调用')
    },
  },
]
const states = [
  {
    value: '',
    get label() {
      return tr('全部状态')
    },
  },
  {
    value: 'ok',
    get label() {
      return tr('成功')
    },
  },
  {
    value: 'error',
    get label() {
      return tr('失败')
    },
  },
  {
    value: 'active',
    get label() {
      return tr('执行中')
    },
  },
  {
    value: 'cancel',
    get label() {
      return tr('已取消')
    },
  },
]
const choices = computed(() => [
  { key: 'period', label: tr('时间范围'), options: periods },
  { key: 'model', label: tr('筛选模型'), options: modelOptions.value },
  { key: 'type', label: tr('调用类别'), options: types },
  { key: 'result', label: tr('调用状态'), options: states },
])
function kind(s: string) {
  return s === 'test' ? tr('模型测试') : skills[s as Skill] || tr('自由对话')
}
function latency(ms: number | null) {
  return ms === null ? '—' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'
}
function retry() {
  retryRequest()
  retrySummary()
}
</script>
<template>
  <div class="call-filter">
    <SingleSelect
      v-for="c of choices"
      :key="c.key"
      :options="c.options"
      :label="c.label"
      :model-value="String(route.query[c.key] || c.options[0].value)"
      @update:model-value="filter({ [c.key]: $event || undefined })"
    />
  </div>
  <div v-if="failure || summaryError" class="admin-alert" role="alert">
    {{ failure || summaryError }}
    <button @click="retry">{{ tr('重试') }}</button>
  </div>
  <UsageChart
    v-if="totals"
    class="call-summary"
    :stats="totals"
    :hourly="route.query.period !== '7d'"
    :from="String(route.query.sliceFrom || '')"
    :to="String(route.query.sliceTo || '')"
    @select="(sliceFrom, sliceTo) => filter({ sliceFrom, sliceTo })"
  />
  <div v-if="result?.rows.length" class="calls" :aria-busy="waiting">
    <div class="heading">
      <span
        v-for="k in [tr('时间'), tr('模型'), tr('类别'), 'Token', tr('搜索'), tr('耗时'), tr('状态')]"
        :key="k"
        >{{ k }}</span
      >
    </div>
    <article v-for="r in result.rows" :key="r.id">
      <time :datetime="r.created">{{ dateTime(r.created) }}</time>
      <b>{{ modelName(r.model) }}</b>
      <span>{{ kind(r.skill) }}</span>
      <span><i>Token </i>{{ r.tokens?.toLocaleString() ?? '—' }}</span>
      <span
        ><i>{{ tr('搜索') }} </i>{{ r.searches }}</span
      >
      <span
        ><i>{{ tr('耗时') }} </i>{{ latency(r.duration) }}</span
      >
      <span :class="{ error: ![tr('成功'), tr('执行中'), tr('生成已取消')].includes(tr(r.result)) }">{{
        tr(r.result)
      }}</span>
    </article>
  </div>
  <p v-else-if="!failure" class="admin-empty">{{ waiting ? tr('正在读取…') : tr('暂无调用记录') }}</p>
  <div v-if="result && (page > 1 || result.total > 20)" class="row pager">
    <span>{{ tr('共') }} {{ result.total }} {{ tr('条') }}</span>
    <button
      class="push"
      :aria-label="tr('上一页')"
      :disabled="page === 1 || waiting"
      @click="filter({ page: page - 1 })"
    >
      <ChevronLeft />
    </button>
    {{ page }}
    <button
      :aria-label="tr('下一页')"
      :disabled="page * 20 >= result.total || waiting"
      @click="filter({ page: page + 1 })"
    >
      <ChevronRight />
    </button>
  </div>
</template>
<style scoped>
.call-filter {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--s3);
}
.call-summary {
  margin: var(--s5) 0;
  background: var(--canvas);
  border-radius: var(--r3);
  padding: var(--s5);
}
article,
.heading {
  display: grid;
  grid-template-columns: 98px minmax(100px, 1.2fr) minmax(68px, 1fr) 68px 40px 62px minmax(80px, 1fr);
  gap: var(--s3);
  padding: var(--s3) var(--s2);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  align-items: baseline;
}
article b {
  font-weight: var(--medium);
}
article i {
  display: none;
}
.heading,
.pager {
  color: var(--sub);
}
article {
  border-top: 1px solid var(--line);
}
.pager {
  gap: var(--s2);
  margin-top: var(--s3);
}
@container (max-width:740px) {
  .heading {
    display: none;
  }
  article {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--s2);
    padding: var(--s4) 0;
  }
  article b {
    grid-area: 1/1/2/3;
  }
  article time {
    grid-area: 2/1/3/3;
    color: var(--sub);
  }
  article span:last-child {
    grid-area: 1/3/2/4;
    text-align: right;
  }
  article span:first-of-type {
    text-align: right;
  }
  article i {
    display: inline;
    color: var(--sub);
    font-style: normal;
  }
  .call-filter {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--s2);
  }
}
@container (max-width:450px) {
  .call-summary {
    padding: var(--s3);
  }
  article {
    grid-template-columns: 1fr 1fr;
  }
  article b,
  article time {
    grid-column: 1;
  }
  article span:last-child {
    grid-column: 2;
  }
  article span:nth-of-type(3) {
    text-align: right;
  }
}
</style>
