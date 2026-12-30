<script setup lang="ts">
import { tr } from '../i18n'

import { computed, watch } from 'vue'
import { ChevronRight } from '@lucide/vue'
import type { OpsUser, OpsProject, OpsAgent, OpsPage } from '@orbit/contracts'
import { params, useAdmin, type Group } from './useAdmin'
import { useResource } from './useResource'
import { moment, bytes, count, ratio, duration } from './format'
import PageControls from './PageControls.vue'
import LoadState from './LoadState.vue'
import OpsFilters from './OpsFilters.vue'
import OpsDetail from './OpsDetail.vue'
import RecordMark from './RecordMark.vue'
import ProjectName from '../projects/ProjectName.vue'
import RecordCards from './RecordCards.vue'
import { userStatus, grantStatus, recordName } from './operations'

const { inspect, section, route, range, page, selected, recordView, surface } = useAdmin()
const group = section.value as Group
const paths = {
  users: ['q', 'role', 'status', 'online', 'activity', 'day'],
  projects: ['q', 'owner', 'status', 'sort', 'metric', 'day'],
  agents: ['q', 'project', 'uid', 'agent', 'status', 'failed'],
}
const columns = {
  users: ['用户', '平台角色', '状态', '注册时间', '最近登录', '创建 / 参与'],
  projects: ['项目', '所有者', '成员', '任务 / 完成率', '文档 / 白板', '文件 / 占用', '最近活跃'],
  agents: ['Agent 授权', '委托人', '项目', '状态', '请求 / 失败率', '平均耗时', '最近使用'],
}
const { data, error, loading, reload } = useResource<OpsPage<OpsUser | OpsProject | OpsAgent>>(() =>
  section.value === group
    ? '/admin/ops/' +
      group +
      '?' +
      params({ range: range.value, page: page.value, ...selected(paths[group]) })
    : undefined,
)
const id = computed(() => Number(route.params.id))
watch(
  id,
  (current, prior) => {
    if (current || !prior || section.value !== group) return
    const trigger = surface.value?.querySelector<HTMLButtonElement>(
      '[data-record-id="' + prior + '"] :is(.directory-trigger,.record-name button)',
    )
    trigger?.focus({ preventScroll: true })
    trigger?.closest('article,tr')?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)
</script>
<template>
  <OpsFilters />
  <LoadState
    :empty="data?.rows.length === 0"
    :loading="loading && !data"
    :error="error"
    @retry="reload"
  />
  <RecordCards v-if="data?.rows.length && recordView === 'cards'" :group="group" :items="data.rows" />
  <table class="ops-table ops-interactive" :class="'table-' + group" v-else-if="data?.rows.length">
    <thead>
      <tr>
        <th v-for="label in columns[group]" :key="label" scope="col">{{ tr(label) }}</th>
        <th scope="col" :aria-label="tr('详情')" />
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="item in data.rows"
        :key="item.id"
        :data-record-id="item.id"
        @click="inspect(item.id)"
        :class="{ selected: id === item.id }"
      >
        <td class="record-name">
          <button
            :aria-label="tr('查看{0}', recordName(item))"
            @click.stop="inspect(item.id)"
            aria-haspopup="dialog"
          >
            <RecordMark :item="item" />
            <span class="record-label">
              <ProjectName v-if="'owner' in item" :project="item" compact />
              <b v-else>{{ recordName(item) }}</b>
              <small
                >#{{ item.id
                }}<template v-if="'archived' in item && item.archived"> {{ tr('· 已归档') }}</template
                ><template v-if="'reserved' in item && item.reserved">
                  {{ tr('· 系统预留') }}</template
                ></small
              >
            </span>
          </button>
        </td>
        <template v-if="'admin' in item">
          <td :data-label="tr('平台角色')">{{ item.admin ? tr('平台管理员') : tr('普通用户') }}</td>
          <td :data-label="tr('账号状态')">
            <span :class="['ops-status', item.disabled ? 'error' : item.online ? 'success' : 'muted']">{{
              userStatus(item)
            }}</span>
          </td>
          <td :data-label="tr('注册时间')">{{ moment(item.registered) }}</td>
          <td :data-label="tr('最近登录')">{{ moment(item.lastLogin) }}</td>
          <td :data-label="tr('创建 / 参与')">{{ count(item.created) }} / {{ count(item.joined) }}</td>
        </template>
        <template v-else-if="'owner' in item">
          <td :data-label="tr('所有者')">{{ item.ownerName }}</td>
          <td :data-label="tr('成员')">{{ count(item.members) }}</td>
          <td :data-label="tr('任务 / 完成率')">
            {{ count(item.tasks) }} / {{ ratio(item.done, item.tasks) }}
          </td>
          <td :data-label="tr('文档 / 白板')">{{ count(item.docs) }} / {{ count(item.canvases) }}</td>
          <td :data-label="tr('文件 / 占用')">{{ count(item.files) }} / {{ bytes(item.bytes) }}</td>
          <td :data-label="tr('最近活跃')">{{ moment(item.lastActivity) }}</td>
        </template>
        <template v-else>
          <td :data-label="tr('委托人')">{{ item.userName }}</td>
          <td :data-label="tr('项目')">{{ item.projectName }}</td>
          <td :data-label="tr('授权状态')">
            <span class="ops-status" :class="item.status === 'active' ? 'success' : 'muted'">{{
              grantStatus[item.status]
            }}</span>
          </td>
          <td :data-label="tr('请求 / 失败率')">
            {{ count(item.requests) }} / {{ ratio(item.failed, item.requests) }}
          </td>
          <td :data-label="tr('平均耗时')">{{ duration(item.duration) }}</td>
          <td :data-label="tr('最近使用')">{{ moment(item.lastUsed) }}</td>
        </template>
        <td class="record-arrow" aria-hidden="true"><ChevronRight /></td>
      </tr>
    </tbody>
  </table>
  <PageControls v-if="data" :total="data.total" :size="data.size" />
  <OpsDetail
    v-if="id"
    :group="group"
    :id="id"
    :ids="data?.rows.map((row) => row.id) || []"
    @updated="reload"
  />
</template>
