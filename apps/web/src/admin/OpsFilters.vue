<script setup lang="ts">
import { tr } from '../i18n'

import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ListFilter, Search, X } from '@lucide/vue'
import SingleSelect from '../shared/SingleSelect.vue'
import { useAdmin } from './useAdmin'

const { section, field, update } = useAdmin()
const open = ref(false)
const search = ref(field('q'))
const composing = ref(false)
let timer: number | undefined
watch(
  () => field('q'),
  (v) => {
    search.value = v
  },
)
function changeQuery() {
  window.clearTimeout(timer)
  if (!composing.value) timer = window.setTimeout(() => update({ q: search.value.trim() }), 220)
}
onBeforeUnmount(() => window.clearTimeout(timer))
const placeholder = computed(
  () =>
    ({
      projects: tr('搜索项目、所有者或 ID'),
      users: tr('搜索用户名或 ID'),
      agents: tr('搜索授权名、委托人或项目'),
      audit: tr('搜索操作或请求 ID'),
    })[section.value] || tr('搜索'),
)
type Choice = { name: string; label: string; options: { value: string; label: string }[] }
function choose(name: string, label: string, items: Record<string, string>): Choice {
  return {
    name,
    label,
    options: Object.entries(items)
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => Number(!b.value) - Number(!a.value)),
  }
}
const results = () =>
  choose('result', tr('结果筛选'), {
    get ''() {
      return tr('全部结果')
    },
    get ok() {
      return tr('成功')
    },
    get error() {
      return tr('失败')
    },
  })
const controls = computed<Choice[]>(() => {
  if (section.value === 'projects')
    return [
      choose('status', tr('归档状态'), {
        '': tr('全部项目'),
        open: tr('未归档'),
        archived: tr('已归档'),
        active: tr('区间活跃'),
      }),
      choose('sort', tr('项目排序'), {
        activity: tr('最近活跃'),
        bytes: tr('存储占用'),
        created: tr('创建时间'),
      }),
    ]
  if (section.value === 'users')
    return [
      choose('role', tr('平台角色'), {
        '': tr('全部角色'),
        admin: tr('平台管理员'),
        member: tr('普通用户'),
        registered: tr('注册用户'),
        reserved: tr('系统预留'),
      }),
      choose('status', tr('账号状态'), {
        '': tr('全部状态'),
        active: tr('正常'),
        disabled: tr('已停用'),
        pending: tr('待初始化'),
      }),
      choose('online', tr('在线情况'), { '': tr('全部在线状态'), '1': tr('在线'), '0': tr('离线') }),
    ]
  if (section.value === 'agents')
    return [
      choose('status', tr('授权状态'), {
        '': tr('全部授权'),
        active: tr('有效'),
        expired: tr('已到期'),
        revoked: tr('已撤销'),
      }),
      choose('failed', tr('请求异常'), { '': tr('全部请求'), '1': tr('有失败请求') }),
    ]
  if (section.value === 'calls')
    return [
      results(),
      choose('type', tr('调用类型'), { '': tr('全部类型'), test: tr('模型测试'), live: tr('项目调用') }),
    ]
  return [results()]
})
const idFilters = computed(
  () =>
    ({
      projects: [{ key: 'owner', label: tr('所有者 ID') }],
      agents: [
        { key: 'agent', label: tr('授权 ID') },
        { key: 'uid', label: tr('委托人 ID') },
        { key: 'project', label: tr('项目 ID') },
      ],
      calls: [{ key: 'project', label: tr('项目 ID') }],
      audit: [
        { key: 'uid', label: tr('用户 ID') },
        { key: 'project', label: tr('项目 ID') },
      ],
    })[section.value] || [],
)
const special = computed(() => {
  const day = field('day'),
    activity = field('activity'),
    metric = field('metric')
  const names: Record<string, string> = {
    tasks: tr('有任务'),
    done: tr('有已完成任务'),
    docs: tr('有文档'),
    canvases: tr('有白板'),
    files: tr('有文件'),
  }
  return [
    { key: 'day', label: day ? day + tr(' 活跃') : '' },
    { key: 'activity', label: activity === 'today' ? tr('今日活跃') : activity ? tr('区间活跃') : '' },
    { key: 'metric', label: names[metric] || '' },
  ].filter((t) => t.label)
})
const labels = computed(() =>
  [
    ...controls.value.map((c) => ({
      key: c.name,
      label: c.options.find((o) => o.value === field(c.name) && o.value !== '')?.label,
    })),
    ...idFilters.value.map((i) => ({
      key: i.key,
      label: field(i.key) ? i.label + ' ' + field(i.key) : '',
    })),
  ].filter((t) => !!t.label),
)
function setId(key: string, event: Event) {
  const el = event.target as HTMLInputElement
  el.value = el.value
    .replace(/[^0-9]/g, '')
    .replace(/^0+/, '')
    .slice(0, 10)
  update({ [key]: el.value })
}
function reset() {
  const reset: Record<string, undefined> = {}
  for (const item of [...special.value, ...labels.value]) reset[item.key] = undefined
  if (section.value !== 'calls') reset.q = undefined
  update(reset)
}
</script>
<template>
  <section class="ops-filterbar" :aria-label="tr('筛选记录')">
    <div class="field ops-search" v-if="section !== 'calls'">
      <Search />
      <input
        :aria-label="placeholder"
        :placeholder="placeholder"
        v-model="search"
        maxlength="160"
        @compositionstart="composing = true"
        @compositionend="
          () => {
            composing = false
            changeQuery()
          }
        "
        @input="changeQuery"
        @keydown.enter.prevent="changeQuery"
      />
      <button
        class="icon"
        type="button"
        v-if="search"
        :aria-label="tr('清除搜索')"
        @click="
          () => {
            search = ''
            changeQuery()
          }
        "
      >
        <X />
      </button>
    </div>
    <button
      class="filter-toggle outline"
      v-if="section !== 'calls'"
      :aria-expanded="open"
      @click="open = !open"
    >
      <ListFilter />{{ tr('筛选') }}{{ labels.length ? ' ' + labels.length : '' }}
    </button>
    <div class="ops-filter-options" :class="{ expanded: open || section === 'calls' }">
      <SingleSelect
        v-for="option in controls"
        :key="option.name"
        :label="option.label"
        :model-value="field(option.name) || (option.name === 'sort' ? 'activity' : '')"
        :options="option.options"
        :min-width="176"
        variant="plain"
        @update:model-value="update({ [option.name]: $event })"
      />
      <input
        v-for="item in idFilters"
        class="ops-filter-id"
        :key="item.key"
        inputmode="numeric"
        :value="field(item.key)"
        :aria-label="item.label"
        :placeholder="item.label"
        @input="setId(item.key, $event)"
      />
      <button type="button" class="text" v-if="labels.length + special.length > 1" @click="reset">
        {{ tr('重置') }}
      </button>
    </div>
    <div class="ops-filter-labels" v-if="special.length || (labels.length && !open)">
      <button v-for="item in special" :key="item.key" @click="update({ [item.key]: undefined })">
        {{ item.label }}<X />
      </button>
      <template v-if="!open && section !== 'calls'">
        <button
          v-for="item in labels"
          :key="item.key"
          class="filter-mobile"
          @click="update({ [item.key]: undefined })"
        >
          {{ item.label }}<X />
        </button>
      </template>
    </div>
  </section>
</template>
