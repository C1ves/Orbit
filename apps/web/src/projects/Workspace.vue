<script setup lang="ts">
import { tr } from '../i18n'

import {
  provide,
  computed,
  ref,
  watch,
  onMounted,
  onBeforeUnmount,
  nextTick,
  defineAsyncComponent,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { LogOut, UserRound, LayoutGrid, X, WifiOff, Menu, ArrowLeft, Ellipsis } from '@lucide/vue'
import {
  BoardIcon,
  DiscussionIcon,
  DocumentIcon,
  CanvasIcon,
  LibraryIcon,
  SparkIcon,
  SettingsIcon,
  SideIcon,
  ShieldIcon,
} from '../shared/productIcons'
import { useProfile } from '../auth/profile'
import { me, user } from '../auth/session'
import { openSecurity } from '../auth/reauth'
import { board, live, online, who, task } from '../projects/data'
import {
  panel,
  active,
  taskForm,
  ask,
  openTask,
  closePanel,
  choices,
  toolbarKey,
  locate,
} from '../projects/panels'
import { states } from '../labels'
import { type Source } from '@orbit/contracts'
import { say } from '../shared/feedback'
import { press } from '../shared/press'
import { reducedMotion } from '../shared/display'
import { useNavigationMotion } from '../shared/navigationMotion'
import { useActionPopup } from '../shared/actionPopup'
import { provideChat } from '../assistant/chat'
import TaskForm from '../tasks/TaskForm.vue'
import Inspector from '../tasks/Inspector.vue'
import Commands from './Commands.vue'
import InboxButton from '../messages/InboxButton.vue'
import { summaries } from '../messages/inbox'
import PersonMark from '../shared/PersonMark.vue'
import ThemeToggle from '../shared/ThemeToggle.vue'
import DisplayOptions from '../shared/DisplayOptions.vue'
import { desktop, offline } from '../desktop/status'
const SyncStatus =
  import.meta.env.MODE === 'desktop'
    ? defineAsyncComponent(() => import('../desktop/SyncStatus.vue'))
    : undefined
import PaneDivider from './PaneDivider.vue'
import ProjectTools from './ProjectTools.vue'
import DocumentFolder from './DocumentFolder.vue'
import FileTree from '../files/FileTree.vue'
import FilePicker from '../files/FilePicker.vue'
import UploadTray from '../files/UploadTray.vue'
import { provideLibrary } from '../files/library'
import ResourceDialog from '../editors/ResourceDialog.vue'
const assistantTools = ref<HTMLElement>()
function searchProject() {
  command.value = true
  drawer.value = false
}
const tools = ref<HTMLElement>()
provide(toolbarKey, tools)
const library = provideLibrary()
const { picker: filePicker, place: filePlace } = library
const FilePreview = defineAsyncComponent(() => import('../files/FilePreview.vue'))
const { busy: chatBusy, canChat, canSeeHistory } = provideChat(library)
const Assistant = defineAsyncComponent(() => import('../assistant/Assistant.vue'))
defineEmits<{ logout: []; open: [mode: 'create' | 'join'] }>()
const data = computed(() => board.value!)
const unread = computed(
  () => summaries.value.find((s) => s.project === data.value.project.id)?.unread ?? 0,
)
const route = useRoute(),
  router = useRouter()
const views = {
  board: {
    get name() {
      return tr('任务看板')
    },
    icon: BoardIcon,
  },
  discussion: {
    get name() {
      return tr('项目交流')
    },
    icon: DiscussionIcon,
  },
  doc: {
    get name() {
      return tr('协作文档')
    },
    icon: DocumentIcon,
  },
  canvas: {
    get name() {
      return tr('在线白板')
    },
    icon: CanvasIcon,
  },
  files: {
    get name() {
      return tr('共享文件')
    },
    icon: LibraryIcon,
  },
  pi: {
    get name() {
      return tr('Pi 对话')
    },
    icon: SparkIcon,
  },
  'project-settings': {
    get name() {
      return tr('项目设置')
    },
    icon: SettingsIcon,
  },
}
const navigation = computed(() =>
  Object.entries(views)
    .filter(([name]) => name !== 'pi' || canChat.value || canSeeHistory.value)
    .map(([key, item]) => ({
      ...item,
      key,
      name: key === 'pi' && !canChat.value ? tr('Pi 历史') : item.name,
    })),
)
const view = computed(() =>
  Object.hasOwn(views, String(route.name)) ? (route.name as keyof typeof views) : 'board',
)
const desk = useNavigationMotion(() => route.path)
const sideKey = 'orbit-side:' + user.value.id + ':' + data.value.project.id
const docKey = sideKey + ':documents'
const documents = computed(() => data.value.resources.filter((r) => r.kind === 'doc'))
const currentDoc = computed(() =>
  view.value === 'doc' ? Number(route.params.resource) || undefined : undefined,
)
const expandedDocs = ref(
  (localStorage.getItem(docKey) ?? (currentDoc.value ? 'open' : 'closed')) === 'open',
)
const creatingDoc = ref(false)
const openingDoc = ref<number>()
watch(expandedDocs, (open) => localStorage.setItem(docKey, open ? 'open' : 'closed'))
watch(currentDoc, (id) => {
  if (id) expandedDocs.value = true
})
let pendingSwitch: symbol | undefined
async function openDoc(id: number) {
  // Choosing the current document again cancels an earlier choice, even
  // during the short interval before the pending indicator becomes visible.
  openingDoc.value = undefined
  menu.value = false
  if (id === currentDoc.value) {
    if (pendingSwitch) {
      pendingSwitch = undefined
      await router.replace({ path: route.path, query: route.query, hash: route.hash, force: true })
    }
    drawer.value = false
    return
  }
  const ticket = Symbol()
  pendingSwitch = ticket
  const timer = setTimeout(() => {
    if (ticket === pendingSwitch) openingDoc.value = id
  }, 160)
  try {
    const { pi, thread } = route.query
    const failure = await router.push({
      path: '/' + data.value.project.id + '/doc/' + id,
      query: pi ? { pi, thread } : undefined,
    })
    if (ticket === pendingSwitch && !failure) {
      drawer.value = false
      expandedDocs.value = true
    }
  } finally {
    clearTimeout(timer)
    if (ticket === pendingSwitch) {
      pendingSwitch = undefined
      openingDoc.value = undefined
    }
  }
}
const hidden = ref(localStorage.getItem(sideKey) === 'closed'),
  drawer = ref(false),
  menu = ref(false),
  account = ref(false)
const {
  trigger: accountButton,
  panel: accountPanel,
  key: accountKey,
  id: accountId,
} = useActionPopup(account, 'top', { minWidth: 0 })
const command = ref(false)
const width = ref(window.innerWidth)
const resize = () => {
  width.value = window.innerWidth
  if (!narrow.value || (panel.value && width.value < 760)) drawer.value = false
}
const narrow = computed(() => width.value < 1120)
const rail = computed(() => width.value >= 960 && (narrow.value || hidden.value))
const drawerOpener = ref<HTMLButtonElement>()
const drawerClose = ref<HTMLButtonElement>()
watch(
  drawer,
  (open) => {
    if (open) drawerClose.value?.focus({ preventScroll: true })
    else if (narrow.value && !command.value && !document.querySelector('dialog[open]'))
      drawerOpener.value?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)
const paneKey = sideKey + ':pane-width'
const preferredWidth = ref(Number(localStorage.getItem(paneKey)) || undefined)
const paneMin = 328
const paneMax = computed(() => {
  const navigation = rail.value ? 64 : narrow.value ? 16 : 216
  return Math.max(paneMin, Math.min(600, width.value - navigation - 432))
})
function fit(px: number) {
  return Math.max(paneMin, Math.min(paneMax.value, Math.round(px)))
}
const paneWidth = computed(() =>
  fit(preferredWidth.value ?? Math.min(456, Math.max(352, width.value * 0.29))),
)
function sizePane(px?: number) {
  preferredWidth.value = px === undefined ? undefined : fit(px)
}
function rememberWidth() {
  if (preferredWidth.value) localStorage.setItem(paneKey, String(preferredWidth.value))
  else localStorage.removeItem(paneKey)
}
function toggleProjectMenu(open: boolean) {
  menu.value = open
  account.value = false
}
function toggle() {
  menu.value = false
  account.value = false
  if (narrow.value) {
    drawer.value = !drawer.value
    return
  }
  hidden.value = !hidden.value
  localStorage.setItem(sideKey, hidden.value ? 'closed' : 'open')
}
function retireNavigation(node: Element) {
  // A leaving drawer still exists for a few frames. Keep it out of Tab
  // order and remove its popovers from the native top layer right away.
  node.setAttribute('inert', '')
  for (const popup of node.querySelectorAll<HTMLElement>('[data-orbit-popup]:popover-open'))
    popup.hidePopover()
}
function go(path: string) {
  drawer.value = false
  menu.value = false
  void router.push(path)
}
function jump(link: Source) {
  const r = data.value.resources.find((r) => r.id === link.resource)
  if (!r) return
  go('/' + data.value.project.id + '/' + r.kind + '/' + r.id + '?source=' + link.source)
}
const { openProfile } = useProfile()
function showAccountSecurity() {
  // The clicked menu item is about to be removed. Give the native dialog
  // a stable focus target to return to when it closes, even in the drawer.
  accountButton.value?.focus({ preventScroll: true })
  account.value = false
  openSecurity()
}
function showMyProfile() {
  account.value = false
  drawer.value = false
  void openProfile(user.value.id)
}
const recentKey = 'orbit-recent:' + user.value.id + ':' + data.value.project.id
const recent = ref<number[]>(JSON.parse(localStorage.getItem(recentKey) || '[]'))
const quick = computed(() =>
  data.value.resources
    .filter((r) => r.kind !== 'doc' && recent.value.includes(r.id))
    .sort(
      (a, b) =>
        (recent.value.indexOf(a.id) + 1 || Infinity) - (recent.value.indexOf(b.id) + 1 || Infinity),
    )
    .slice(0, 5),
)
// Changing a panel or thread query must not replay a previous source jump over a new selection.
watch(
  [() => route.name, () => route.params.resource, () => route.query.source],
  () => {
    const id = Number(route.params.resource)
    if (id && board.value?.resources.some((r) => r.id === id)) {
      recent.value = [id, ...recent.value.filter((i) => i !== id)].slice(0, 10)
      localStorage.setItem(recentKey, JSON.stringify(recent.value))
    }
    locate.value =
      id && route.query.source ? { resource: id, source: String(route.query.source) } : undefined
  },
  { immediate: true },
)
watch(
  [() => route.query.task, () => route.query.pi, () => route.query.fromTask, board, view],
  () => {
    if (!board.value) return
    const id = Number(route.query.task || route.query.fromTask)
    if ((route.query.task || route.query.fromTask) && !task(id)) {
      say(tr('任务已删除或不可访问'))
      closePanel()
      return
    }
    active.value = task(id)?.id
    panel.value = route.query.task ? 'task' : route.query.pi && view.value !== 'pi' ? 'assistant' : ''
    if (panel.value !== 'assistant' && choices.value.length) choices.value = []
  },
  { immediate: true },
)
const inspector = ref<HTMLElement>()
let back: HTMLElement | null = null
watch(panel, async (n, old) => {
  if (!old && n) back = document.activeElement as HTMLElement
  await nextTick()
  if (n) inspector.value?.focus({ preventScroll: true })
  else if (!locate.value) {
    if (back?.isConnected) back.focus({ preventScroll: true })
  }
})
function key(e: KeyboardEvent) {
  if (document.querySelector('.versions')) return
  if (
    (e.metaKey || e.ctrlKey) &&
    e.key.toLowerCase() === 'k' &&
    !document.querySelector('dialog[open]')
  ) {
    e.preventDefault()
    command.value = true
    return
  }
  if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]')) {
    if (account.value) account.value = false
    else if (menu.value) menu.value = false
    else if (drawer.value) drawer.value = false
    else if (panel.value) closePanel()
  }
}
onMounted(() => {
  window.addEventListener('resize', resize)
  window.addEventListener('keydown', key)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', resize)
  window.removeEventListener('keydown', key)
})
</script>
<template>
  <div
    class="shell"
    @click="
      () => {
        menu = false
        account = false
      }
    "
  >
    <header v-if="width >= 760" class="team-bar row" :inert="drawer" @click.capture="press">
      <div class="masthead row">
        <button class="brand" :aria-label="tr('回到个人空间')" @click="go('/')">
          <img src="/orbit.svg" alt="" />Orbit
        </button>
        <button
          ref="drawerOpener"
          class="icon push"
          :aria-expanded="narrow ? drawer : !hidden"
          :aria-label="narrow || hidden ? tr('展开侧栏') : tr('收起侧栏')"
          @click="toggle"
        >
          <SideIcon />
        </button>
      </div>
      <ProjectTools
        :placement="view === 'pi' ? 'launcher' : undefined"
        @select="(id) => go('/' + id + '/board')"
        :menu="menu"
        @update:menu="toggleProjectMenu"
        @go="go"
        @open="(v) => $emit('open', v)"
        @search="searchProject"
      />
      <div class="team-end row push">
        <button
          v-if="data.project.archived || data.transfer"
          class="context-status"
          @click="go('/' + data.project.id + '/settings/lifecycle')"
        >
          {{
            data.project.archived
              ? tr('归档 · 只读')
              : data.transfer?.candidate === user.id
                ? tr('确认接任')
                : tr('所有权交接中')
          }}
        </button>
        <button
          v-if="!offline && (view !== 'doc' || !live)"
          class="presence"
          :title="live ? online.map(who).join('、') : tr('重连中')"
          :aria-label="(live ? online.length + tr(' 人在线') : tr('重连中')) + tr('，查看项目成员')"
          @click="go('/' + data.project.id + '/settings/members')"
        >
          <template v-if="live"><i></i>{{ online.length }} {{ tr('人在线') }}</template
          ><template v-else><WifiOff />{{ tr('重连中') }}</template>
        </button>
        <InboxButton />
        <SyncStatus v-if="desktop" :project="data.project.id" />
        <DisplayOptions v-if="width >= 960" />
        <ThemeToggle />
        <button
          v-if="view !== 'pi' && canChat"
          class="ai"
          :aria-pressed="panel === 'assistant'"
          @click="panel === 'assistant' ? closePanel() : ask()"
          :aria-label="tr('Pi 助手')"
          :title="tr('Pi 助手')"
        >
          <SparkIcon />Pi
        </button>
      </div>
    </header>
    <div ref="desk" class="desk" :style="{ '--inspector-width': paneWidth + 'px' }">
      <span
        v-if="!narrow"
        class="nav-gap"
        aria-hidden="true"
        :class="{ collapsed: hidden, instant: view === 'doc' || view === 'canvas' || !!panel }"
      ></span>
      <nav v-if="rail" class="rail" :aria-label="tr('快捷导航')" :inert="drawer" @click.capture="press">
        <template v-for="{ key: k, ...v } in navigation" :key="k">
          <DocumentFolder
            v-if="k === 'doc'"
            compact
            v-model:expanded="expandedDocs"
            :docs="documents"
            :current="currentDoc"
            :pending="openingDoc"
            @select="openDoc"
            @create="creatingDoc = true"
          />
          <button
            v-else
            class="icon"
            :title="v.name"
            :aria-label="v.name"
            :aria-description="k === 'discussion' && unread ? unread + tr(' 条未读') : undefined"
            :aria-current="view === k ? 'page' : undefined"
            @click="go('/' + data.project.id + '/' + (k === 'project-settings' ? 'settings' : k))"
          >
            <component :is="v.icon" />
            <i v-if="k === 'discussion' && unread" class="discussion-dot" aria-hidden="true"></i>
          </button>
        </template>
      </nav>
      <button
        class="shade"
        v-if="drawer && narrow"
        :aria-label="tr('收起导航')"
        @click="drawer = false"
      ></button>
      <Transition name="nav" :css="!reducedMotion" @before-leave="retireNavigation"
        ><aside
          class="sidebar"
          @click.capture="press"
          :inert="!!panel && width < 760"
          v-if="narrow ? drawer : !hidden"
          :class="{ drawer: narrow }"
        >
          <div class="row logo" v-if="narrow">
            <button class="brand" :aria-label="tr('回到个人空间')" @click="go('/')">
              <img src="/orbit.svg" alt="" />Orbit
            </button>
            <SyncStatus v-if="desktop && width < 760" :project="data.project.id" class="push" />
            <DisplayOptions v-if="width < 960" :class="{ push: !desktop || width >= 760 }" />
            <ThemeToggle v-if="width < 760" />
            <button
              ref="drawerClose"
              class="icon"
              :class="{ push: width >= 960 }"
              :aria-label="tr('收起侧栏')"
              @click="toggle"
            >
              <SideIcon />
            </button>
          </div>
          <ProjectTools
            v-if="width < 760"
            @select="(id) => go('/' + id + '/board')"
            :menu="menu"
            @update:menu="toggleProjectMenu"
            @go="go"
            @open="(v) => $emit('open', v)"
            @search="searchProject"
          />
          <nav :aria-label="tr('工作区')">
            <InboxButton v-if="width < 760" label @open="drawer = false" />
            <template v-for="{ key: k, ...v } in navigation" :key="k">
              <DocumentFolder
                v-if="k === 'doc'"
                v-model:expanded="expandedDocs"
                :docs="documents"
                :current="currentDoc"
                :pending="openingDoc"
                @select="openDoc"
                @create="creatingDoc = true"
              />
              <FileTree v-else-if="k === 'files'" @go="go" />
              <button
                v-else
                :class="{ chosen: view === k }"
                :aria-description="k === 'discussion' && unread ? unread + tr(' 条未读') : undefined"
                :aria-current="view === k ? 'page' : undefined"
                @click="go('/' + data.project.id + '/' + (k === 'project-settings' ? 'settings' : k))"
              >
                <component :is="v.icon" /><i
                  v-if="k === 'project-settings' && data.transfer"
                  class="handover-dot"
                  :aria-label="tr('待确认交接')"
                ></i
                >{{ v.name }}
                <span v-if="k === 'discussion' && unread" class="discussion-total" aria-hidden="true">{{
                  unread > 99 ? '99+' : unread
                }}</span>
              </button>
            </template>
          </nav>
          <nav class="quick" v-if="quick.length">
            <small>{{ tr('最近访问') }}</small>
            <button
              v-for="r in quick"
              :key="r.id"
              :aria-current="Number(route.params.resource) === r.id ? 'page' : undefined"
              @click="go('/' + data.project.id + '/' + r.kind + '/' + r.id)"
            >
              <component :is="views[r.kind].icon" /><span class="ellipsis">{{ r.name }}</span>
            </button>
          </nav>
          <div class="account" @keydown="accountKey">
            <button
              ref="accountButton"
              :aria-controls="account ? accountId : undefined"
              :aria-expanded="account"
              class="account-button"
              :aria-label="tr('账号菜单')"
              @click.stop="
                () => {
                  account = !account
                  menu = false
                }
              "
            >
              <PersonMark :id="user.id" /><strong class="ellipsis">{{ user.nickname }}</strong
              ><Ellipsis class="push" />
            </button>
            <div
              v-if="account"
              ref="accountPanel"
              :id="accountId"
              class="popover actions-card"
              popover="manual"
              data-orbit-popup
              role="group"
              :aria-label="tr('账号操作')"
            >
              <button v-if="me!.admin" @click="go('/admin')">
                <SettingsIcon />{{ tr('平台管理') }}
              </button>
              <button @click="go('/')"><LayoutGrid />{{ tr('个人空间') }}</button>
              <button @click="showMyProfile"><UserRound />{{ tr('个人主页') }}</button>
              <button @click="showAccountSecurity"><ShieldIcon />{{ tr('账号安全') }}</button>
              <button @click="$emit('logout')"><LogOut />{{ tr('退出登录') }}</button>
            </div>
          </div>
        </aside></Transition
      >
      <section
        class="workspace"
        :class="{ paired: !!panel }"
        :inert="(!!panel && width < 760) || (drawer && narrow)"
      >
        <header class="bar row" @click.capture="press">
          <button
            v-if="width < 760"
            ref="drawerOpener"
            class="icon"
            :aria-expanded="drawer"
            :aria-label="tr('展开侧栏')"
            @click="toggle"
          >
            <Menu />
          </button>
          <h1 v-if="view === 'project-settings' || view === 'discussion'">{{ views[view].name }}</h1>
          <div v-if="view === 'pi'" class="chat-heading row">
            <h1 :aria-label="tr('Pi 对话')">
              <SparkIcon /><span
                >Pi<span> {{ tr('对话') }}</span></span
              >
            </h1>
            <ProjectTools
              placement="picker"
              :label="tr('切换对话项目')"
              :disabled="chatBusy"
              @select="(id) => go('/' + id + '/pi')"
              :menu="menu && !drawer"
              @update:menu="toggleProjectMenu"
              @go="go"
              @open="(v) => $emit('open', v)"
            />
          </div>
          <div class="workspace-tools" ref="tools"></div>
          <button
            v-if="width < 760 && view !== 'pi' && !panel && canChat"
            class="ai"
            @click="ask()"
            :aria-label="tr('Pi 助手')"
            :title="tr('Pi 助手')"
          >
            <SparkIcon /><span>Pi</span>
          </button>
        </header>
        <RouterView :key="view" />
      </section>
      <button
        class="shade"
        v-if="panel && width < 760"
        :aria-label="tr('收起详情')"
        @click="closePanel"
      ></button>
      <PaneDivider
        v-if="panel && width >= 760"
        :size="paneWidth"
        :min="paneMin"
        :max="paneMax"
        @resize="sizePane"
        @pointerup="rememberWidth"
        @dblclick="rememberWidth"
        @keyup="rememberWidth"
        :inert="drawer"
      />
      <Transition name="inspector" :css="!reducedMotion"
        ><aside
          :class="{ overlay: width < 760 }"
          :inert="!panel || drawer"
          ref="inspector"
          v-show="panel"
          tabindex="-1"
          class="inspector"
        >
          <header class="row" @click.capture="press">
            <button
              v-if="panel === 'assistant' && active"
              class="icon"
              :aria-label="tr('返回任务')"
              @click="openTask(active)"
            >
              <ArrowLeft /></button
            ><template v-if="panel === 'task' && task(active)"
              ><span :class="['badge', task(active)!.state]">{{ states[task(active)!.state] }}</span
              ><span class="muted">#{{ task(active)?.num }}</span></template
            ><template v-else-if="panel === 'assistant'"
              ><b class="assistant-name"><SparkIcon />Pi</b>
              <div ref="assistantTools" class="assistant-tools push"></div
            ></template>
            <button
              v-if="panel === 'task' && canChat"
              class="ask-current push"
              :aria-label="tr('切换为 Pi 助手')"
              :title="tr('切换为 Pi 助手')"
              @click="ask()"
            >
              <SparkIcon />{{ tr('问 Pi') }}
            </button>
            <button
              class="icon"
              :class="{ push: panel === 'task' && !canChat }"
              :aria-label="tr('关闭面板')"
              :title="tr('关闭面板')"
              @click="closePanel"
            >
              <X />
            </button>
          </header>
          <Inspector v-if="active && panel === 'task'" :key="active" @jump="jump" />
          <Assistant v-if="panel === 'assistant'" :actions="assistantTools" /></aside
      ></Transition>
    </div>
    <ResourceDialog v-if="creatingDoc" kind="doc" @created="openDoc" @close="creatingDoc = false" />
    <Commands v-if="command" @close="command = false" @go="go" />
    <TaskForm v-if="taskForm" :form="taskForm" @close="taskForm = undefined" />
    <UploadTray />
    <FilePicker v-if="filePicker" />
    <FilePreview v-if="filePlace" :key="filePlace.file" :place="filePlace" />
  </div>
</template>
