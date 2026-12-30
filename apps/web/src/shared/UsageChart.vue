<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref, watch } from 'vue'
import type { PlatformUsage } from '@orbit/contracts'
import { X } from '@lucide/vue'
import { count, duration } from '../admin/format'
import { clock, rangeLabel, shortDate, dateTime } from '../admin/time'
import UsageRing from './UsageRing.vue'

const props = defineProps<{ stats: PlatformUsage; hourly: boolean; from: string; to: string }>()
const emit = defineEmits<{ select: [from?: string, to?: string] }>()
const kinds = ['成功', '失败', '已取消', '执行中']
const amounts = computed(() => {
  const s = props.stats
  return [s.success, s.errors, s.finished - s.success - s.errors, s.count - s.finished]
})
const active = ref<number>(),
  hover = ref<number>(),
  focused = ref<number>()
const metrics = {
  get count() {
    return tr('调用次数')
  },
  tokens: 'Token',
  get searches() {
    return tr('联网搜索')
  },
}
const metric = ref<keyof typeof metrics>('count')
type Bucket = PlatformUsage['trend'][number]
const points = computed(() => {
  // Two-hour columns leave room for touch without a second horizontal scroller.
  const series: Bucket[] = []
  for (const item of props.stats.trend) {
    const last = series.at(-1)
    if (last && props.hourly && Number(clock(item.at).slice(0, 2)) % 2 === 1 && last.to === item.from) {
      last.to = item.to
      last.count += item.count
      last.errors += item.errors
      last.searches += item.searches
      if (item.tokens != null) last.tokens = (last.tokens ?? 0) + item.tokens
    } else series.push({ ...item })
  }
  return series
})
const max = computed(() => Math.max(1, ...points.value.map((p) => p[metric.value] ?? 0)))
const selected = computed(() =>
  points.value.findIndex(
    (p) =>
      p.from === props.from ||
      (Date.parse(p.from) <= Date.parse(props.from) && Date.parse(p.to) > Date.parse(props.from)),
  ),
)
const cursor = computed(() => points.value[hover.value ?? focused.value ?? selected.value])
const total = computed(() => props.stats[metric.value])
function label(item: Bucket) {
  const text = metrics[metric.value] + ' ' + count(item[metric.value])
  return rangeLabel(item.from, item.to, props.hourly) + '，' + text
}
function axis(item: Bucket) {
  return props.hourly ? clock(item.at) : shortDate(item.at)
}
const start = computed(() => points.value.at(0)?.from)
const end = computed(() => points.value.at(-1)?.to)
function range(atStart: boolean) {
  const value = atStart ? start.value : end.value
  return !value
    ? ''
    : props.hourly
      ? dateTime(value)
      : shortDate(atStart ? value : Date.parse(value) - 1)
}
function choose(index: number) {
  if (selected.value === index) emit('select')
  else {
    const { from, to } = points.value[index]
    emit('select', from, to)
  }
}
function navigate(e: KeyboardEvent, i: number) {
  const last = points.value.length - 1
  const next = (
    { ArrowLeft: Math.max(0, i - 1), ArrowRight: Math.min(last, i + 1), Home: 0, End: last } as Record<
      string,
      number
    >
  )[e.key]
  if (typeof next !== 'number') return
  e.preventDefault()
  const buttons = (e.currentTarget as HTMLButtonElement).parentElement!.querySelectorAll('button')
  buttons[next]?.focus({ preventScroll: true })
}
watch(
  () => props.stats,
  () => {
    hover.value = focused.value = undefined
  },
)
</script>
<template>
  <section class="usage" v-if="stats.count || (from && to)" :aria-label="tr('Pi 用量统计')">
    <div class="plots" v-if="stats.count">
      <div class="outcomes" role="group" :aria-label="tr('调用次数 ') + count(stats.count)">
        <UsageRing :values="amounts" :active="active">
          <strong :class="{ large: stats.count > 99999 }">{{ count(stats.count) }}</strong><span>{{
            tr('总调用')
          }}</span>
        </UsageRing>
        <ul @mouseleave="active = undefined">
          <li v-for="(name, i) of kinds" :key="name" @mouseenter="active = i">
            <i :style="{ backgroundColor: 'var(--chart-' + i + ')' }"></i>
            <span>{{ tr(name) }}</span><b>{{ count(amounts[i]) }}</b>
          </li>
        </ul>
      </div>
      <div class="timeline">
        <div class="metric-picker" role="group" :aria-label="tr('趋势指标')">
          <button
            type="button"
            v-for="(name, key) in metrics"
            :key="key"
            :aria-pressed="metric === key"
            @click="metric = key"
          >
            {{ name }}
          </button>
        </div>
        <div class="readout" aria-live="polite">
          <span>{{
            cursor
              ? rangeLabel(cursor.from, cursor.to, hourly)
              : hourly
                ? tr('近 24 小时')
                : tr('近 7 天')
          }}</span>
          <strong
            >{{ count(cursor ? cursor[metric] : total)
            }}{{ metric === 'tokens' ? ' Token' : tr(' 次') }}</strong
          >
        </div>
        <div
          class="bars"
          :aria-label="metrics[metric] + tr('趋势')"
          role="group"
          @mouseleave="hover = undefined"
          @focusout="focused = undefined"
        >
          <button
            v-for="(item, i) of points"
            :key="item.at"
            type="button"
            :aria-label="label(item)"
            :aria-pressed="selected === i"
            :tabindex="i === (focused ?? (selected >= 0 ? selected : points.length - 1)) ? 0 : -1"
            :class="{ selected: selected === i, ghost: selected >= 0 && selected !== i }"
            @click="choose(i)"
            @mouseenter="hover = i"
            @focus="focused = i"
            @keydown="navigate($event, i)"
          >
            <span v-if="item[metric]" :style="{ height: ((item[metric] || 0) / max) * 100 + '%' }"></span
            ><i v-else></i>
          </button>
        </div>
        <div class="axis" v-if="points.length" aria-hidden="true">
          <span>{{ range(true) }}</span>
          <span v-if="points.length > 2">{{ axis(points[Math.floor(points.length / 2)]) }}</span>
          <span v-if="points.length > 1">{{ range(false) }}</span>
        </div>
      </div>
    </div>
    <dl class="kpis" v-if="stats.count">
      <div>
        <dt>{{ tr('平均耗时') }}</dt>
        <dd>{{ duration(stats.duration) }}</dd>
      </div>
      <div>
        <dt>{{ tr('Token 用量') }}</dt>
        <dd>{{ count(stats.tokens) }}</dd>
      </div>
      <div>
        <dt>{{ tr('联网搜索') }}</dt>
        <dd>{{ count(stats.searches) }} {{ tr('次') }}</dd>
      </div>
    </dl>
    <div class="slice" v-if="from && to" role="status">
      <span>{{ tr('明细 ·') }} {{ rangeLabel(from, to, hourly) }}</span>
      <button type="button" @click="emit('select')" :aria-label="tr('清除时段筛选')">
        <X />{{ tr('清除') }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.usage {
  container: usage/inline-size;
  color: var(--ink);
  font-size: var(--body);
  font-variant-numeric: tabular-nums;
  margin-bottom: var(--s5);
}
.plots {
  display: grid;
  grid-template-columns: minmax(266px, 40%) minmax(0, 1fr);
  gap: clamp(28px, 5cqi, 72px);
  align-items: center;
}
.outcomes {
  --chart-0: #229780;
  --chart-1: #d6725a;
  --chart-2: #a1a7b6;
  --chart-3: #6b65d6;
  --ring-size: clamp(128px, 19cqi, 164px);
  display: flex;
  gap: clamp(16px, 3cqi, 40px);
  align-items: center;
}
:where([data-theme='dark']) .outcomes {
  --chart-0: #55c3aa;
  --chart-1: #f2967b;
  --chart-2: #8b94a6;
  --chart-3: #a8a3fa;
}
.usage-ring strong {
  font-size: clamp(1.45rem, 3.8cqi, 2rem);
  font-weight: var(--strong);
  letter-spacing: -0.04em;
}
.usage-ring strong.large {
  font-size: 1rem;
}
.usage-ring span,
dt,
ul,
.axis,
.readout {
  color: var(--sub);
}
ul {
  list-style: none;
  display: grid;
  gap: 12px;
  padding: 0;
  margin: 0;
  flex: 1;
  min-width: 0;
}
li {
  display: flex;
  gap: 8px;
  align-items: center;
}
li i {
  width: 9px;
  height: 9px;
  flex: none;
  border-radius: 50%;
}
li span {
  white-space: nowrap;
}
li b {
  margin-left: auto;
  overflow-wrap: anywhere;
  color: var(--ink);
  font-weight: var(--medium);
}
.timeline {
  min-width: 0;
}
.metric-picker {
  display: flex;
  align-items: center;
  gap: 4px;
}
.metric-picker button {
  padding: 4px clamp(6px, 1.4cqi, 16px);
  color: var(--sub);
  font-weight: var(--regular);
  min-height: 34px;
}
.metric-picker button[aria-pressed='true'] {
  background: var(--surface);
  box-shadow: var(--hairline), var(--card-shadow);
  color: var(--ink);
  font-weight: var(--medium);
}
.readout,
.axis,
.slice {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.readout {
  font-size: var(--caption);
  min-height: 32px;
  flex-wrap: wrap;
  padding-block: 4px;
}
.readout strong {
  font-size: var(--body);
  font-weight: var(--medium);
  color: var(--ink);
}
.bars {
  display: flex;
  align-items: stretch;
  height: 84px;
  margin: 4px 0 8px;
}
.bars button {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  margin: 0;
  padding: 0;
  flex: 1;
  min-width: 0;
  border: 0;
  border-radius: 4px;
  touch-action: manipulation;
}
.bars button span,
.bars i {
  display: block;
  width: min(68%, 44px);
  min-height: 3px;
  background: var(--chart-0);
  border-radius: 4px 4px 1px 1px;
}
.bars i {
  height: 3px;
  background: var(--chart-rest);
}
.bars button.ghost:not(:hover, :focus-visible) span {
  opacity: 0.42;
}
.bars button:is(:hover, :focus-visible, .selected) {
  background: color-mix(in srgb, var(--chart-0) 10%, transparent);
}
.bars button:is(:hover, :focus-visible, .selected) :is(span, i) {
  background: color-mix(in srgb, var(--chart-0) 78%, var(--ink));
}
.axis {
  font-size: var(--caption);
  white-space: nowrap;
}
.kpis {
  display: grid;
  align-items: start;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 24px 0 0;
}
.kpis div {
  display: flex;
  gap: 12px;
  align-items: baseline;
  flex-wrap: wrap;
}
dd {
  margin: 0;
  font-size: 1rem;
  font-weight: var(--medium);
  overflow-wrap: anywhere;
}
.slice {
  margin-top: 16px;
  flex-wrap: wrap;
}
.slice button {
  color: var(--sub);
  padding-inline: 8px;
}
.slice svg {
  width: 16px;
}
@container usage (max-width:680px) {
  .plots {
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
  }
  .outcomes {
    --ring-size: clamp(108px, 38cqi, 140px);
    gap: clamp(16px, 6cqi, 36px);
    max-width: 392px;
    justify-self: center;
    width: 100%;
  }
  .metric-picker button {
    flex: 1;
    min-height: 40px;
  }
  .kpis {
    margin-top: 20px;
  }
  .kpis div {
    display: grid;
    gap: 4px;
    align-content: start;
  }
  .readout {
    min-height: 38px;
  }
}
@container usage (max-width:360px) {
  .kpis {
    gap: 8px;
  }
  .kpis dt {
    font-size: var(--caption);
  }
  .kpis dd {
    font-size: var(--body);
  }
  .metric-picker button {
    font-size: var(--body);
    padding-inline: 4px;
  }
  ul {
    gap: 8px;
  }
  li {
    gap: 6px;
  }
  .bars {
    height: 72px;
  }
  .axis span:nth-child(2):not(:last-child) {
    display: none;
  }
  .readout {
    font-size: var(--caption);
    gap: 4px;
  }
  .readout strong {
    font-size: var(--caption);
  }
}
</style>
