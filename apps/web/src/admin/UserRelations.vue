<script setup lang="ts">
import { tr } from '../i18n'

import { computed, onMounted, ref } from 'vue'
import { ArrowUpRight, ChevronRight, Check, CircleAlert, Search, X } from '@lucide/vue'
import type { OpsUserDetail } from '@orbit/contracts'
import { useAdmin } from './useAdmin'
import { grantPreset, grantStatus, recordName } from './operations'
import { timestamp } from './format'
import RecordMark from './RecordMark.vue'
import ProjectName from '../projects/ProjectName.vue'

const props = defineProps<{ item: OpsUserDetail }>()
const { visit, takeRelation, rememberRelation } = useAdmin()
const host = ref<HTMLElement>()
const saved = takeRelation(props.item.id)
const categories = [
  ['joined', '参与'],
  ['owned', '拥有'],
  ['created', '创建'],
] as const
type Category = (typeof categories)[number][0]
const category = ref<Category>(
  saved?.category ?? (props.item.joined || !props.item.created ? 'joined' : 'created'),
)
const query = ref(props.item.projects.length > 6 ? (saved?.query ?? '') : '')
const search = ref<HTMLInputElement>()
const limit = ref(saved?.limit ?? 4)
function scroller() {
  const layout = host.value?.closest<HTMLElement>('.record-layout')
  return layout && getComputedStyle(layout).overflowY === 'auto' ? layout : host.value?.parentElement
}
function open(group: 'projects' | 'agents', id?: number) {
  rememberRelation({
    uid: props.item.id,
    category: category.value,
    query: query.value,
    limit: limit.value,
    focus: group + '-' + (id || 'all'),
    top: scroller()?.scrollTop ?? 0,
  })
  visit(group, group === 'agents' ? { uid: props.item.id } : {}, id)
}
onMounted(() => {
  if (!saved) return
  const viewport = scroller()
  if (!viewport) return
  viewport.scrollTop = saved.top
  const trigger = viewport.querySelector<HTMLElement>('[data-relation="' + saved.focus + '"]')
  trigger?.focus({ preventScroll: true })
  trigger?.scrollIntoView({ block: 'nearest' })
})
const projects = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  return props.item.projects.filter(
    (p) => p[category.value] && (!term || (p.name + ' #' + p.id).toLocaleLowerCase().includes(term)),
  )
})
function choose(key: Category) {
  category.value = key
  limit.value = 4
}
function clear() {
  query.value = ''
  search.value?.focus()
}
</script>
<template>
  <section class="relation-section" ref="host">
    <div class="section-heading">
      <h3>{{ tr('关联项目') }}</h3>
      <div
        class="segments relationships"
        role="group"
        :aria-label="tr('项目关系')"
        :style="{ '--slot': categories.findIndex(([key]) => key === category) }"
      >
        <button
          v-for="[key, label] in categories"
          :key="key"
          :aria-pressed="category === key"
          @click="choose(key)"
        >
          {{ tr(label) }} <span>{{ item[key] }}</span>
        </button>
      </div>
    </div>
    <div v-if="item.projects.length > 6" class="relation-search">
      <Search />
      <input
        ref="search"
        v-model="query"
        :placeholder="tr('搜索关联项目')"
        :aria-label="tr('搜索关联项目')"
      />
      <button v-if="query" class="icon" :aria-label="tr('清空关联项目搜索')" @click="clear">
        <X />
      </button>
    </div>
    <div :key="category" class="relation-list relation-projects">
      <ProjectName
        v-for="p of projects.slice(0, limit)"
        :key="p.id"
        :project="p.publicId ? p : { ...p, publicId: String(p.id) }"
        class="relation-open"
        action
        aria-haspopup="dialog"
        :data-relation="'projects-' + p.id"
        @click="open('projects', p.id)"
      >
        <span>{{ tr('项目 #') }}{{ p.id }}</span>
        <span>{{ p.owned ? tr('所有者') : p.joined ? tr('成员') : tr('已退出') }}</span>
        <span v-if="p.archived">{{ tr('已归档') }}</span>
      </ProjectName>
      <p v-if="!projects.length" class="empty-relation">
        {{
          query
            ? tr('没有匹配的项目')
            : tr('暂无') +
              { owned: tr('拥有'), created: tr('创建'), joined: tr('参与') }[category] +
              tr('的项目')
        }}
      </p>
      <button class="text" v-else-if="projects.length > limit" @click="limit += 10">
        {{ tr('还有') }} {{ projects.length - limit }} {{ tr('个项目') }}
      </button>
      <button class="text" v-else-if="limit > 4 && projects.length > 4" @click="limit = 4">
        {{ tr('收起项目') }}
      </button>
    </div>
  </section>
  <section class="relation-section">
    <div class="section-heading">
      <h3>
        {{ tr('Agent 授权') }} <small>{{ item.grants }} {{ tr('份有效') }}</small>
      </h3>
      <button
        v-if="item.agents.length"
        class="text"
        :aria-label="tr('查看该用户的全部授权')"
        data-relation="agents-all"
        @click="open('agents')"
      >
        {{ tr('查看全部') }}<ArrowUpRight />
      </button>
    </div>
    <div class="relation-list">
      <button
        v-for="agent of item.agents"
        :key="agent.id"
        class="relation-link"
        aria-haspopup="dialog"
        :data-relation="'agents-' + agent.id"
        @click="open('agents', agent.id)"
      >
        <RecordMark :item="agent" />
        <span class="relation-label">
          <b>{{ recordName(agent) }}</b>
          <small>{{ agent.projectName }} · {{ grantPreset[agent.preset] }}</small>
        </span>
        <span class="relation-state" :class="{ success: agent.status === 'active' }">
          {{ grantStatus[agent.status] }}
        </span>
        <ChevronRight />
      </button>
      <p class="empty-relation" v-if="!item.agents.length">{{ tr('暂无 Agent 授权记录') }}</p>
    </div>
  </section>
  <section class="relation-section">
    <div class="section-heading">
      <h3>{{ tr('近期安全事件') }}</h3>
    </div>
    <ol class="security-history" v-if="item.events.length">
      <li v-for="event of item.events" :key="event.id">
        <span class="event-mark" :class="{ failed: tr(event.result) !== tr('成功') }">
          <Check v-if="tr(event.result) === tr('成功')" /><CircleAlert v-else />
        </span>
        <span class="event-action"
          >{{ tr(event.action) }} <small>{{ tr(event.result) }}</small></span
        >
        <time :datetime="event.created">{{ timestamp(event.created) }}</time>
      </li>
    </ol>
    <p class="empty-relation" v-else>{{ tr('暂无安全事件') }}</p>
  </section>
</template>
