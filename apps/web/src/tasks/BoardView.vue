<script setup lang="ts">
import { tr } from '../i18n'

import { accountLabel } from '@orbit/contracts'
import { useToolbar } from '../projects/panels'
const toolbar = useToolbar()
import { computed, ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import {
  CircleDashed,
  CircleDot,
  Clock3,
  CircleCheck,
  Check,
  CalendarDays,
  UserRound,
  Plus,
  Hash,
  MessageSquare,
  Link2,
  FileText,
  Shapes,
  ChevronRight,
  ChevronLeft,
  Search,
  X,
  Settings2,
  Rows3,
  PanelsTopLeft,
  UsersRound,
  Archive,
} from '@lucide/vue'
import { useOrder } from './useOrder'
import { useTaskDrag } from './useTaskDrag'
import { states } from '../labels'
import { type Task, type State } from '@orbit/contracts'
import { useRoute, useRouter } from 'vue-router'
import { DocumentIcon, LibraryIcon } from '../shared/productIcons'
import PersonMark from '../shared/PersonMark.vue'
import { board, who, person, identityOf, archived } from '../projects/data'
import { offline } from '../desktop/status'
import { today } from '../shared/feedback'
import { reducedMotion } from '../shared/display'
import SingleSelect from '../shared/SingleSelect.vue'
import { useActionPopup } from '../shared/actionPopup'
import { user } from '../auth/session'
import { taskForm, openTask, active, panel } from '../projects/panels'
const icons = { todo: CircleDashed, doing: CircleDot, review: Clock3, done: CircleCheck }
const key = 'orbit-board:' + user.value.id + ':' + board.value!.project.id
const route = useRoute()
const router = useRouter()
const requested = Number(route.query.member)
const saved = JSON.parse(localStorage.getItem(key) || '{}')
if (requested && board.value!.members.some((m) => m.id === requested)) {
  saved.filter = requested
  saved.search = ''
  saved.tab =
    board.value!.tasks.find((t) => t.assignee === requested && t.state !== 'done')?.state || 'todo'
}
if (saved.filter > 0 && !board.value!.members.some((m) => m.id === saved.filter)) saved.filter = -1
const tab = ref<State>(saved.tab || 'todo'),
  filter = ref<number>(saved.filter ?? -1),
  search = ref<string>(saved.search || ''),
  searching = ref(!!search.value)
// Previous builds saved cards:false even for users who had never opened the view picker.
const cards = ref(saved.layout !== 'list'),
  numbers = ref(!!saved.numbers)
const memberOptions = computed(() => [
  { value: -1, label: tr('全部成员') },
  { value: user.value.id, label: tr('只看我的') },
  ...board
    .value!.members.filter((m) => m.id !== user.value.id)
    .map((m) => ({ value: m.id, label: accountLabel(m) })),
  { value: 0, label: tr('未分配') },
])
const sortOptions = [
  {
    value: 'manual',
    get label() {
      return tr('自定义顺序')
    },
  },
  {
    value: 'new',
    get label() {
      return tr('最新创建')
    },
  },
  {
    value: 'due',
    get label() {
      return tr('截止日期')
    },
  },
]
const showing = ref(false)
const {
  trigger: displayButton,
  panel: popover,
  key: displayKey,
  id: popupId,
} = useActionPopup(showing, 'bottom', {
  align: 'end',
  minWidth: 280,
})
const root = ref<HTMLElement>(),
  query = ref<HTMLInputElement>(),
  descriptions = ref(!!saved.descriptions)
const lanes = ref<HTMLElement>()
const positions: Record<string, number> = saved.positions || {}
const columns = Object.keys(states) as State[]
const previous = ref<State>()
const following = ref<State>()
// Read the actual tracks so resizing the adjacent pane can't desync the navigation buttons.
function trackLane() {
  const grid = lanes.value
  if (!grid) return
  const firstLane = grid.children[0] as HTMLElement
  const secondLane = grid.children[1] as HTMLElement
  const stride = secondLane.offsetLeft - firstLane.offsetLeft
  const count = stride > 0 ? Math.max(1, Math.round(grid.clientWidth / stride)) : 1
  const first = stride > 0 ? Math.round(grid.scrollLeft / stride) : 0
  previous.value = count > 1 ? columns[first - 1] : undefined
  following.value = count > 1 ? columns[first + count] : undefined
  positions.horizontal = grid.scrollLeft
}
function reveal(state: State, instant = false) {
  const lane = lanes.value?.querySelector<HTMLElement>('.lane.' + state)
  lane?.scrollIntoView({
    block: 'nearest',
    inline: 'nearest',
    behavior: instant || reducedMotion.value ? 'instant' : 'smooth',
  })
}
const observer = new ResizeObserver(() => {
  trackLane()
  if (panel.value === 'task' && active.value) {
    const selected = lanes.value?.querySelector<HTMLElement>('.inspected')
    selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
})
watch(lanes, (element, old) => {
  if (old) observer.unobserve(old)
  if (element) observer.observe(element)
})
onBeforeUnmount(() => observer.disconnect())
const remember = () =>
  localStorage.setItem(
    key,
    JSON.stringify({
      tab: tab.value,
      filter: filter.value,
      search: search.value,
      descriptions: descriptions.value,
      layout: cards.value ? 'cards' : 'list',
      numbers: numbers.value,
      positions,
    }),
  )
onBeforeUnmount(remember)
onMounted(() => window.addEventListener('pagehide', remember))
onBeforeUnmount(() => window.removeEventListener('pagehide', remember))
watch([tab, filter, search, descriptions, cards, numbers], remember)
watch(
  () => active.value,
  (id) => {
    if (id)
      nextTick(() =>
        root.value
          ?.querySelector<HTMLElement>('[data-task-id="' + id + '"]')
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      )
  },
)
function restore() {
  for (const element of root.value?.querySelectorAll<HTMLElement>('[data-scroll]') || [])
    element.scrollTop = positions[element.dataset.scroll!] || 0
}
onMounted(() => {
  restore()
  if (lanes.value) lanes.value.scrollLeft = positions.horizontal || 0
})
watch(tab, () => nextTick(restore))
const all = computed(() => board.value!.tasks)
// Pulse a single confirmed state change, including one made by a teammate.
// Filtering, sorting and reconnecting with a batch of changes stay quiet.
watch(
  all,
  (tasks, previous) => {
    if (reducedMotion.value || document.hidden) return
    const before = new Map(previous.map((t) => [t.id, t.state]))
    const moved = tasks.filter((t) => before.has(t.id) && before.get(t.id) !== t.state)
    if (moved.length !== 1) return
    const card = root.value?.querySelector(`[data-task-id="${moved[0].id}"]`)
    if (!card) return
    card.animate(
      [
        {
          backgroundColor: 'color-mix(in srgb, var(--status) 10%, var(--material))',
          borderColor: 'var(--status)',
        },
        {},
      ],
      { id: 'task-state', duration: 560, easing: 'ease-out' },
    )
    card
      .querySelector('.task-finished path')
      ?.animate([{ strokeDashoffset: 26 }, { strokeDashoffset: 0 }], {
        id: 'task-done',
        duration: 310,
        easing: 'ease-out',
      })
  },
  { flush: 'post' },
)
const archivedCount = computed(() => all.value.filter((t) => t.archived).length)
const showArchived = ref(false)
watch(archivedCount, (count) => {
  if (!count) showArchived.value = false
})
function toggleArchived() {
  showArchived.value = !showArchived.value
  if (showArchived.value) {
    tab.value = 'done'
    showing.value = false
    nextTick(() => reveal('done'))
  }
}
const done = computed(() => all.value.filter((t) => t.state === 'done').length)
const percent = computed(() => (all.value.length ? (100 * done.value) / all.value.length : 0))
function showMark(id: number) {
  const member = person(id)
  return member && (member.hasAvatar || board.value!.members.length > 1)
}
const order = useOrder()
const { move, arrange, choose, sort } = order
const groups = computed(() => {
  const out: Record<State, Task[]> = { todo: [], doing: [], review: [], done: [] }
  for (const t of all.value)
    if (
      (!t.archived || showArchived.value) &&
      (filter.value === -1 || filter.value === (t.assignee || 0)) &&
      (/^#\d+$/.test(search.value.trim())
        ? t.num === Number(search.value.trim().slice(1))
        : (t.title + ' #' + t.num).toLowerCase().includes(search.value.trim().toLowerCase()))
    )
      out[t.state].push(t)
  for (const state of columns) arrange(state, out[state])
  return out
})
// When filtering in a single lane, surface the first match across all states.
watch([search, filter], () => {
  if ((!search.value.trim() && filter.value === -1) || groups.value[tab.value].length) return
  const next = (Object.keys(states) as State[]).find((s) => groups.value[s].length)
  if (next) {
    tab.value = next
    nextTick(() => reveal(next, true))
  }
})
// Keep the selected task visible when an inspector or resize collapses the grid.
watch(
  () => (panel.value === 'task' ? all.value.find((t) => t.id === active.value)?.state : undefined),
  (state) => {
    if (state) tab.value = state
  },
  { immediate: true },
)
const {
  dragging,
  landing: hovered,
  action,
  canDrag,
  start,
  over,
  leave,
  drop,
  clear,
} = useTaskDrag(groups, order)
// Immediately before and after the dragged card are both its original slot.
const landing = computed(() => {
  const point = hovered.value
  const item = dragging.value
  if (!point || !item) return
  const list = groups.value[point.state]
  if (list[point.index]?.id === item.id || list[point.index - 1]?.id === item.id) return
  return point
})
const currentDate = ref(today())
let dateTimer: number
onMounted(() => {
  dateTimer = window.setInterval(() => (currentDate.value = today()), 60_000)
})
onBeforeUnmount(() => clearInterval(dateTimer))
type SourceCounts = { doc: number; canvas: number }
const sources = computed(() => {
  const kinds = new Map(board.value!.resources.map((r) => [r.id, r.kind]))
  const totals: Record<number, SourceCounts> = {}
  for (const { task, resource } of board.value!.links) {
    const kind = kinds.get(resource)
    if (!kind) continue
    const counts = (totals[task] ??= { doc: 0, canvas: 0 })
    counts[kind]++
  }
  return totals
})
function describeSources({ doc, canvas }: SourceCounts) {
  return [doc && tr('关联文档 {0} 处', doc), canvas && tr('关联白板 {0} 处', canvas)]
    .filter(Boolean)
    .join('，')
}
function focusSearch() {
  nextTick(() => query.value?.focus())
}
function hotkey(e: KeyboardEvent) {
  if (
    panel.value ||
    showing.value ||
    document.querySelector('dialog[open]') ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.isComposing ||
    (e.target as Element)?.closest('textarea,input,[role=combobox],[data-orbit-popup],[contenteditable]')
  )
    return
  if (!offline.value && !archived.value && e.key.toLowerCase() === 'n') {
    e.preventDefault()
    taskForm.value = {}
  }
  if (e.key === '/') {
    e.preventDefault()
    searching.value = true
    nextTick(() => query.value?.focus())
  }
}
onMounted(() => window.addEventListener('keydown', hotkey))
onBeforeUnmount(() => window.removeEventListener('keydown', hotkey))
</script>
<template>
  <main class="board" ref="root" :class="{ tiles: cards, dragging: !!dragging }">
    <Teleport v-if="toolbar" :to="toolbar"
      ><div class="heading row">
        <h1>{{ tr('任务看板') }}</h1>
        <span
          v-if="all.length"
          class="board-progress"
          role="progressbar"
          :aria-label="tr('项目任务进度')"
          :aria-valuenow="done"
          :aria-valuemax="all.length"
          :aria-valuetext="tr('已完成 {0} / {1} 项', done, all.length)"
          :title="tr('已完成 {0} 项，共 {1} 项（含归档任务）', done, all.length)"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke-width="3" aria-hidden="true">
            <circle cx="12" cy="12" r="9" stroke="var(--control)" />
            <circle
              cx="12"
              cy="12"
              r="9"
              pathLength="100"
              stroke="var(--green)"
              stroke-dasharray="100"
              :stroke-linecap="done ? 'round' : 'butt'"
              :stroke-dashoffset="100 - percent"
              transform="rotate(-90 12 12)"
            />
            <path v-if="done === all.length" d="m8 12 3 3 5-6" stroke="var(--green)" stroke-width="2" />
          </svg>
          <span
            >{{ tr('已完成') }} <strong>{{ Math.floor(percent) }}%</strong></span
          >
          <span class="board-total">{{ done }} / {{ all.length }}</span>
        </span>
        <div class="view-controls row push" v-if="all.length">
          <div class="view-picker" @keydown="displayKey">
            <button
              class="display-trigger"
              :title="tr('视图选项')"
              :aria-label="tr('视图选项')"
              :aria-expanded="showing"
              :aria-controls="showing ? popupId : undefined"
              ref="displayButton"
              @click="showing = !showing"
            >
              <Settings2 /><span>{{ tr('视图') }}</span>
            </button>
            <div
              class="display-settings"
              v-if="showing"
              popover="manual"
              data-orbit-popup
              ref="popover"
              :id="popupId"
              role="group"
              :aria-label="tr('看板视图选项')"
            >
              <button
                class="task-search-toggle"
                aria-keyshortcuts="/"
                :title="tr('搜索任务 (/)')"
                @click="
                  () => {
                    showing = false
                    searching = true
                    focusSearch()
                  }
                "
              >
                <Search />{{ tr('搜索任务') }}
              </button>
              <div
                class="layout-choice segments"
                role="group"
                :aria-label="tr('看板布局')"
                :style="{ '--index': Number(cards) }"
              >
                <button :aria-pressed="!cards" @click="cards = false"><Rows3 />{{ tr('清单') }}</button
                ><button :aria-pressed="cards" @click="cards = true">
                  <PanelsTopLeft />{{ tr('卡片') }}
                </button>
              </div>
              <div class="row sort-choice">
                {{ tr('排序') }}
                <SingleSelect
                  :label="tr('任务排序')"
                  :model-value="sort"
                  :options="sortOptions"
                  align="end"
                  variant="plain"
                  @update:model-value="choose(String($event))"
                />
              </div>
              <button
                class="switch-description"
                :aria-pressed="descriptions"
                @click="descriptions = !descriptions"
              >
                <FileText />{{ tr('显示描述') }}<span class="push"></span>
              </button>
              <button class="switch-description" :aria-pressed="numbers" @click="numbers = !numbers">
                <Hash />{{ tr('显示编号') }}<span class="push"></span>
              </button>
              <button
                v-if="archivedCount"
                class="switch-description"
                :aria-pressed="showArchived"
                @click="toggleArchived"
              >
                <Archive />{{ tr('显示已归档 (') }}{{ archivedCount }})<span class="push"></span>
              </button>
              <span class="progress" v-if="all.length"
                ><span :style="{ '--percent': percent + '%' }"></span>{{ tr('已完成') }} {{ done }} /
                {{ all.length }}</span
              >
            </div>
          </div>
          <SingleSelect
            :label="tr('负责人筛选')"
            :title="tr('负责人筛选')"
            v-model="filter"
            :options="memberOptions"
            searchable
            align="end"
            variant="plain"
            class="filter"
            :class="{ filtered: filter !== -1 }"
          >
            <template #prefix><UsersRound /></template>
          </SingleSelect>
        </div>
        <button
          class="primary new-task"
          v-if="all.length && !archived && !offline"
          :title="tr('新建任务 (N)')"
          :aria-label="tr('新建任务')"
          aria-keyshortcuts="N"
          @click="taskForm = {}"
        >
          <Plus /><span>{{ tr('新建任务') }}</span>
        </button>
      </div>
    </Teleport>
    <div v-if="!all.length" class="first-action">
      <div class="task-stack" aria-hidden="true">
        <div class="task-sheet"><CircleCheck /><i></i><i></i><i></i></div>
        <div class="task-sheet"><CircleDot /><i></i><i></i><i></i></div>
      </div>
      <h2>{{ archived ? tr('项目已归档') : tr('还没有任务') }}</h2>
      <button
        v-if="!archived && !offline"
        class="primary"
        :aria-label="tr('新建任务')"
        aria-keyshortcuts="N"
        :title="tr('新建任务 (N)')"
        @click="taskForm = {}"
      >
        <Plus />{{ tr('新建任务') }}
      </button>
      <nav class="board-start" :aria-label="tr('项目资料')">
        <button @click="router.push('/' + board!.project.id + '/doc')">
          <DocumentIcon />{{ tr('打开文档') }}
        </button>
        <button @click="router.push('/' + board!.project.id + '/files')">
          <LibraryIcon />{{ tr('查看共享文件') }}
        </button>
      </nav>
    </div>
    <template v-else>
      <div v-if="searching" class="row task-query">
        <Search /><input
          v-model="search"
          type="search"
          :placeholder="tr('按任务名称或 #编号 搜索')"
          :aria-label="tr('搜索')"
          class="query"
          ref="query"
          @keydown.esc="
            () => {
              searching = false
              search = ''
            }
          "
        /><button
          class="icon"
          :title="tr('关闭搜索')"
          :aria-label="tr('关闭搜索')"
          @click="
            () => {
              search = ''
              searching = false
            }
          "
        >
          <X />
        </button>
      </div>
      <div class="row applied" v-if="filter !== -1 || search || sort !== 'manual' || showArchived">
        <span v-if="showArchived">{{ tr('含已归档') }}</span>
        <span v-if="filter !== -1">{{ filter === user.id ? tr('只看我的') : who(filter) }}</span><span
          v-if="sort !== 'manual'"
          >{{ sort === 'due' ? tr('截止日期') : tr('最新创建') }}</span
        ><button
          class="text"
          @click="
            () => {
              search = ''
              filter = -1
              showArchived = false
              choose('manual')
              searching = false
            }
          "
        >
          {{ tr('清除筛选') }}
        </button>
      </div>
      <div
        class="tabs segments"
        role="group"
        :aria-label="tr('任务状态')"
        :style="{ '--index': columns.indexOf(tab) }"
      >
        <button v-for="(label, key) in states" :key="key" :aria-pressed="tab === key" @click="tab = key">
          {{ label }} <span>{{ groups[key].length }}</span>
        </button>
      </div>
      <div class="lanes" @scroll="trackLane" ref="lanes">
        <!-- A shifting card can change the drop target before the next dragover. -->
        <section
          v-for="(label, key) in states"
          :key="key"
          class="lane"
          :class="[
            key,
            {
              selected: tab === key,
              legal: !!action(key),
              landing: landing?.state === key,
            },
          ]"
          :aria-label="label"
          @dragenter="over($event, key)"
          @dragover="over($event, key)"
          @dragleave="leave"
          @drop.prevent="drop(key)"
        >
          <header class="row">
            <button
              v-if="previous && columns[columns.indexOf(previous) + 1] === key"
              class="show-lane"
              :aria-label="tr('显示{0}列', states[previous])"
              @click="reveal(previous)"
            >
              <ChevronLeft /><span class="ellipsis">{{ states[previous] }}</span>
            </button>
            <span class="lane-label"
              ><component :is="icons[key]" />{{ label
              }}<span class="count" :key="groups[key].length">{{ groups[key].length }}</span></span
            >
            <button
              v-if="following && columns[columns.indexOf(following) - 1] === key"
              class="show-lane push"
              :aria-label="tr('显示{0}列', states[following])"
              @click="reveal(following)"
            >
              <span class="ellipsis">{{ states[following] }}</span><ChevronRight />
            </button>
          </header>
          <div
            class="cards"
            :data-scroll="key"
            @scroll="positions[key] = ($event.target as HTMLElement).scrollTop"
          >
            <div class="empty-lane" v-if="!groups[key].length">
              <span v-if="landing?.state === key">{{
                action(key) === 'return' ? tr('松开填写退回原因') : tr('松开移至') + label
              }}</span>
              <span v-else>{{ filter !== -1 || search ? tr('无匹配任务') : tr('暂无任务') }}</span>
            </div>
            <button
              v-for="(t, i) in groups[key]"
              :key="t.id"
              :data-task-id="t.id"
              class="card"
              :class="{
                inspected: t.id === active && panel === 'task',
                moving: dragging?.id === t.id,
                'insert-before': landing?.state === key && landing.index === i,
                'insert-after':
                  landing?.state === key && landing.index === i + 1 && i === groups[key].length - 1,
              }"
              :aria-current="t.id === active && panel === 'task' ? 'true' : undefined"
              :draggable="canDrag(t)"
              :aria-keyshortcuts="canDrag(t) ? 'Alt+ArrowUp Alt+ArrowDown' : undefined"
              @dragstart="start($event, t)"
              @dragend="clear"
              @keydown.alt.up.prevent="canDrag(t) && move(t, groups[key], i - 1)"
              @keydown.alt.down.prevent="canDrag(t) && move(t, groups[key], i + 1)"
              @click="openTask(t.id)"
            >
              <strong :title="t.title">
                <span v-if="numbers || search.includes('#')" class="task-id">#{{ t.num }}</span>
                <span v-if="t.archived" class="archived-tag">{{ tr('已归档') }}</span>{{ t.title }}
              </strong>
              <Check v-if="key === 'done'" class="task-finished" aria-hidden="true" />
              <p v-if="descriptions && t.description">{{ t.description }}</p>
              <div class="row card-foot">
                <span class="owner" :title="identityOf(t.assignee)">
                  <PersonMark v-if="t.assignee && showMark(t.assignee)" :id="t.assignee" />
                  <UserRound v-else-if="!t.assignee" aria-hidden="true" />
                  <span class="ellipsis">{{ who(t.assignee) }}</span>
                </span>
                <span v-if="sources[t.id] || t.comments || t.due" class="row meta push">
                  <span
                    v-if="sources[t.id]"
                    class="references"
                    role="img"
                    :aria-label="describeSources(sources[t.id])"
                    :title="describeSources(sources[t.id])"
                  >
                    <Link2 v-if="sources[t.id].doc && sources[t.id].canvas" />
                    <FileText v-else-if="sources[t.id].doc" />
                    <Shapes v-else />
                    {{ sources[t.id].doc + sources[t.id].canvas }}
                  </span>
                  <span v-if="t.comments" role="img" :aria-label="tr('{0} 条评论', t.comments)"
                    ><MessageSquare />{{ t.comments }}</span
                  >
                  <time
                    v-if="t.due"
                    :datetime="t.due"
                    class="due"
                    :class="{
                      late: key !== 'done' && t.due < currentDate,
                      today: key !== 'done' && t.due === currentDate,
                    }"
                    :title="tr('截止日期 ') + t.due"
                    :aria-label="
                      (key !== 'done' && t.due < currentDate ? tr('已逾期，') : '') +
                      tr('截止日期 ') +
                      t.due
                    "
                  >
                    <span v-if="key !== 'done' && t.due < currentDate" class="overdue-label">{{
                      tr('逾期')
                    }}</span>
                    <Clock3 v-else-if="key !== 'done' && t.due === currentDate" aria-hidden="true" />
                    <CalendarDays v-else aria-hidden="true" />
                    {{ t.due === currentDate ? tr('今天') : t.due.slice(5).replace('-', '/') }}
                  </time>
                </span>
              </div>
            </button>
          </div>
        </section>
      </div>
    </template>
  </main>
</template>
