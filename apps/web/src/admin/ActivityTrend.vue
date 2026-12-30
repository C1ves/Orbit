<script setup lang="ts">
import { tr, locale } from '../i18n'

import { computed, ref, watch } from 'vue'
import type { OpsOverview } from '@orbit/contracts'
import SingleSelect from '../shared/SingleSelect.vue'
import { bytes, count } from './format'
import { useAdmin } from './useAdmin'

type Entry = OpsOverview['trend'][number]
const props = defineProps<{ overview: OpsOverview }>()
const { visit, field, update } = useAdmin()
const options = [
  {
    value: 'projects',
    get label() {
      return tr('活跃项目')
    },
  },
  {
    value: 'users',
    get label() {
      return tr('活跃用户')
    },
  },
  {
    value: 'bytes',
    get label() {
      return tr('存储占用')
    },
  },
] as const
const metric = computed<'projects' | 'users' | 'bytes'>({
  get() {
    const value = field('trend')
    return value === 'users' || value === 'bytes' ? value : 'projects'
  },
  set(value) {
    update({ trend: value === 'projects' ? undefined : value })
  },
})
const chart = ref<HTMLElement>()
const first = ref(0)
const last = ref(props.overview.trend.length - 1)
function labels() {
  const el = chart.value
  if (!el || !el.children.length) return
  const step = el.scrollWidth / el.children.length
  first.value = Math.max(0, Math.round(el.scrollLeft / step))
  last.value = Math.min(el.children.length - 1, Math.round((el.scrollLeft + el.clientWidth) / step) - 1)
}
watch(
  chart,
  (el, _, cleanup) => {
    if (!el) return
    const observer = new ResizeObserver(() => {
      el.scrollLeft = el.scrollWidth
      labels()
    })
    observer.observe(el)
    cleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)
const focus = ref<number>()
const point = computed(
  () => focus.value ?? props.overview.trend.findLastIndex((r) => r[metric.value] != null),
)
const selected = computed(() => props.overview.trend[point.value])
watch(
  [metric, () => props.overview.trend],
  () => {
    focus.value = undefined
    if (chart.value) chart.value.scrollLeft = chart.value.scrollWidth
  },
  { flush: 'post' },
)
const hasPoints = computed(() => props.overview.trend.some((row) => row[metric.value] != null))
// Count ticks use whole numbers. Keep byte ticks on powers of two so the
// labels still line up when the unit changes to KB, MB or GB.
const ticks = computed(() => {
  const high = Math.max(1, ...props.overview.trend.map((row) => row[metric.value] ?? 0))
  const gap = Math.max(1, high / 4)
  const base = 10 ** Math.floor(Math.log10(gap))
  const step =
    metric.value === 'bytes'
      ? 2 ** Math.ceil(Math.log2(gap))
      : base * ([1, 2, 5, 10].find((n) => n * base >= gap) ?? 10)
  return Array.from({ length: Math.ceil(high / step) + 1 }, (_, i) => i * step)
})
const max = computed(() => ticks.value[ticks.value.length - 1])
const label = computed(() => options.find((item) => item.value === metric.value)?.label)
const yLabel = (value: number) => {
  if (metric.value === 'bytes') return bytes(value)
  if (locale.value === 'en')
    return value >= 1000
      ? new Intl.NumberFormat('en', { notation: 'compact' }).format(value)
      : count(value)
  return value >= 1e4 ? count(value / 1e4) + tr('万') : count(value)
}
const show = (row: Entry) =>
  row[metric.value] == null
    ? tr('未采集')
    : metric.value === 'bytes'
      ? bytes(row.bytes)
      : count(row[metric.value])
function open(entry: Entry) {
  if (metric.value === 'bytes') visit('projects', { sort: 'bytes' })
  else visit(metric.value, { day: entry.day })
}
function move(e: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  const targets = Array.from(
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:enabled'),
  )
  const pos = targets.indexOf(e.target as HTMLButtonElement)
  const next =
    e.key === 'Home' ? 0 : e.key === 'End' ? targets.length - 1 : pos + (e.key === 'ArrowLeft' ? -1 : 1)
  if (targets[next]) {
    e.preventDefault()
    targets[next].focus()
  }
}
</script>
<template>
  <section class="ops-card ops-trend">
    <div class="panel-title">
      <h2>{{ tr('变化趋势') }}</h2>
      <SingleSelect
        :label="tr('趋势指标')"
        variant="plain"
        :min-width="180"
        align="end"
        :options="options"
        v-model="metric"
      />
    </div>
    <template v-if="hasPoints">
      <div v-if="selected" class="trend-value" aria-live="off">
        <strong>{{ show(selected) }}</strong><span>{{ label }}</span>
        <time :datetime="selected.day">{{ selected.day }}</time>
      </div>
      <div class="trend-plot">
        <div class="trend-ticks" aria-hidden="true">
          <span v-for="tick in ticks" :key="tick">{{ yLabel(tick) }}</span>
        </div>
        <div class="trend-grid" aria-hidden="true">
          <i v-for="tick in ticks" :key="tick" />
        </div>
        <div
          class="trend-bars"
          ref="chart"
          @scroll="labels"
          @keydown="move"
          @mouseleave="focus = undefined"
          @focusout="focus = undefined"
        >
          <button
            v-for="(entry, index) in overview.trend"
            :key="entry.day"
            :tabindex="point === index ? 0 : -1"
            :disabled="entry[metric] === null"
            :aria-label="entry.day + ' ' + show(entry)"
            :class="{ pointed: point === index }"
            :title="entry.day + ' · ' + label + ' ' + show(entry)"
            @mouseenter="focus = index"
            @focus="focus = index"
            @click="open(entry)"
          >
            <span
              v-if="entry[metric] !== null"
              :style="{ height: (100 * (entry[metric] || 0)) / max + '%' }"
            />
          </button>
        </div>
        <div class="trend-labels" aria-hidden="true">
          <span>{{ overview.trend[first]?.day.slice(5) }}</span>
          <span v-if="last - first > 3">{{
            overview.trend[Math.floor((first + last) / 2)]?.day.slice(5)
          }}</span>
          <span v-if="overview.trend.length > 1">{{ overview.trend[last]?.day.slice(5) }}</span>
        </div>
      </div>
    </template>
    <p v-else class="admin-placeholder">{{ tr('这段时间尚未采集数据') }}</p>
    <div v-if="metric === 'bytes'" class="trend-sources">
      <span>{{ tr('当前版本') }} {{ bytes(overview.storage.current) }}</span>
      <span>{{ tr('历史版本') }} {{ bytes(overview.storage.history) }}</span>
      <span>{{ tr('回收站') }} {{ bytes(overview.storage.trash) }}</span>
    </div>
    <div v-else class="trend-sources">
      <span>{{ tr('协作来源') }}</span>
      <span>{{ tr('网页') }} {{ count(overview.collaboration.web) }}</span>
      <span>Pi {{ count(overview.collaboration.pi) }}</span>
      <span>Agent {{ count(overview.collaboration.agent) }}</span>
      <span v-if="overview.collaboration.legacy"
        >{{ tr('历史') }} {{ count(overview.collaboration.legacy) }}</span
      >
    </div>
  </section>
</template>
