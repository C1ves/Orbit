<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import type { PlatformCalls, PlatformUsage } from '@orbit/contracts'
import UsageChart from '../shared/UsageChart.vue'
import { useResource } from './useResource'
import { params, useAdmin } from './useAdmin'
import { count, duration, moment } from './format'
import PageControls from './PageControls.vue'
import LoadState from './LoadState.vue'
import OpsFilters from './OpsFilters.vue'

const { period, selected, page, visit, field, update } = useAdmin()
const query = computed(() =>
  params({ period: period.value, ...selected(['project', 'type', 'result']) }),
)
const details = computed(() =>
  field('sliceFrom') && field('sliceTo')
    ? params({
        period: 'custom',
        ...selected(['project', 'type', 'result']),
        from: field('sliceFrom'),
        to: field('sliceTo'),
      })
    : query.value,
)
const totals = useResource<PlatformUsage>(() => '/admin/overview?' + query.value)
const { data, error, loading, reload } = useResource<PlatformCalls>(
  () => '/admin/calls?' + details.value + '&page=' + page.value,
)
</script>
<template>
  <OpsFilters />
  <UsageChart
    v-if="totals.data.value"
    class="ops-card pi-summary"
    :stats="totals.data.value"
    :hourly="period === '24h'"
    :from="field('sliceFrom')"
    :to="field('sliceTo')"
    @select="(sliceFrom, sliceTo) => update({ sliceFrom, sliceTo })"
  />
  <LoadState v-else :loading="totals.loading.value" :error="totals.error.value" @retry="totals.reload" />
  <LoadState
    :loading="loading && !data"
    :error="error"
    :empty="data?.total === 0"
    :message="tr('该时段暂无调用')"
    @retry="reload"
  />
  <table class="ops-table usage-table" v-if="data?.rows.length">
    <thead>
      <tr>
        <th scope="col">{{ tr('项目') }}</th>
        <th scope="col">{{ tr('调用 / 测试') }}</th>
        <th scope="col">{{ tr('成功 / 失败') }}</th>
        <th scope="col">{{ tr('平均耗时') }}</th>
        <th scope="col">{{ tr('Token 用量') }}</th>
        <th scope="col">{{ tr('搜索次数') }}</th>
        <th scope="col">{{ tr('最近调用') }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="item of data.rows" :key="item.project ?? 'legacy'">
        <td class="record-name">
          <button v-if="item.project" @click="visit('projects', {}, item.project)">
            {{ tr('项目 #') }}{{ item.project }}
          </button>
          <strong v-else>{{ tr('未归属历史') }}</strong>
        </td>
        <td :data-label="tr('调用 / 测试')">{{ count(item.count) }} / {{ count(item.tests) }}</td>
        <td :data-label="tr('成功 / 失败')">{{ count(item.success) }} / {{ count(item.errors) }}</td>
        <td :data-label="tr('平均耗时')">{{ duration(item.duration) }}</td>
        <td :data-label="tr('Token 用量')">{{ count(item.tokens) }}</td>
        <td :data-label="tr('搜索次数')">{{ count(item.searches) }}</td>
        <td :data-label="tr('最近调用')">{{ moment(item.last) }}</td>
      </tr>
    </tbody>
  </table>
  <PageControls v-if="data" :total="data.total" :size="20" />
</template>
