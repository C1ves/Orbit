<script setup lang="ts">
import { tr } from '../i18n'

import { opsReasons, type OpsPage, type OpsAudit } from '@orbit/contracts'
import OpsFilters from './OpsFilters.vue'
import PageControls from './PageControls.vue'
import LoadState from './LoadState.vue'
import { params, useAdmin } from './useAdmin'
import { useResource } from './useResource'
import { timestamp } from './format'

const { page, range, selected } = useAdmin()
const { data, error, loading, reload } = useResource<OpsPage<OpsAudit>>(
  () =>
    '/admin/audit?' +
    params({ range: range.value, page: page.value, ...selected(['q', 'uid', 'project', 'result']) }),
)
const source: Record<string, string> = {
  get web() {
    return tr('网页')
  },
  get cli() {
    return tr('部署终端')
  },
  get bootstrap() {
    return tr('初始化')
  },
  get api() {
    return tr('外部 API')
  },
  agent: 'Agent',
  get system() {
    return tr('系统')
  },
}
const entity: Record<string, string> = {
  get user() {
    return tr('用户')
  },
  get agent() {
    return tr('授权')
  },
  get model() {
    return tr('模型')
  },
  get 'pi-model'() {
    return tr('项目模型')
  },
  get 'pi-settings'() {
    return tr('Pi 策略')
  },
  get project() {
    return tr('项目')
  },
  get settings() {
    return tr('策略')
  },
  get grant() {
    return tr('授权')
  },
  get connection() {
    return tr('模型连接')
  },
  get policy() {
    return tr('策略')
  },
  get session() {
    return tr('会话')
  },
}
function target(row: OpsAudit) {
  if (!row.entity) return '—'
  const name = entity[row.entity] || row.entity
  const project = row.details?.project
  const prefix =
    typeof project === 'number' && row.entity !== 'project' ? tr('项目 #') + project + ' · ' : ''
  return prefix + (row.target ? name + ' #' + row.target : name)
}
</script>

<template>
  <OpsFilters />
  <LoadState
    :loading="loading && !data"
    :error="error"
    :empty="data?.rows.length === 0"
    @retry="reload"
  />
  <table class="ops-table audit-table" v-if="data?.rows.length">
    <thead>
      <tr>
        <th scope="col">{{ tr('操作') }}</th>
        <th scope="col">{{ tr('操作人') }}</th>
        <th scope="col">{{ tr('对象') }}</th>
        <th scope="col">{{ tr('结果') }}</th>
        <th scope="col">{{ tr('原因') }}</th>
        <th scope="col">{{ tr('时间') }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="entry of data.rows" :key="entry.id">
        <td class="audit-action">
          <strong>{{ tr(entry.action) }}</strong>
          <details v-if="entry.requestId">
            <summary>{{ tr('请求 ID') }}</summary>
            <code>{{ entry.requestId }}</code>
          </details>
        </td>
        <td :data-label="tr('操作人')">
          {{ entry.actor ? tr('用户 #') + entry.actor : source[entry.source || ''] || tr('未记录') }}
        </td>
        <td :data-label="tr('对象')">{{ target(entry) }}</td>
        <td :data-label="tr('结果')" :class="{ error: tr(entry.result) !== tr('成功') }">
          {{ tr(entry.result) }}
        </td>
        <td :data-label="tr('原因')">
          {{
            entry.reason && opsReasons.some((r) => r === entry.reason)
              ? tr(entry.reason)
              : entry.reason || '—'
          }}
        </td>
        <td :data-label="tr('时间')">{{ timestamp(entry.created) }}</td>
      </tr>
    </tbody>
  </table>
  <PageControls v-if="data" :total="data.total" :size="data.size" />
</template>
