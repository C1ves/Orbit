<script setup lang="ts">
import { tr } from '../i18n'

import { copyText } from '../shared/browser'
import { ref, computed, nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Pencil, ChevronRight, Camera, Check, Copy, Search, X } from '@lucide/vue'
import { roles } from '../labels'
import {
  characterCount,
  color,
  nicknameRule,
  validNickname,
  validSignature,
  type Profile,
  type Person,
} from '@orbit/contracts'
import Dialog from '../shared/Dialog.vue'
import PersonMark from '../shared/PersonMark.vue'
import { ArchiveIcon } from '../shared/productIcons'
import ProjectName, { duplicateProjectNames } from '../projects/ProjectName.vue'
import { api, HttpError } from '../shared/api'
import { confirmAction, errorMessage } from '../shared/feedback'
import { reducedMotion } from '../shared/display'
import { press } from '../shared/press'
import { board, live, online, person } from '../projects/data'
import { me, user } from './session'
import { useProfile } from './profile'
import { messagesOnline, profileTick } from '../messages/inbox'
import { book, changeFriend, conversation, friendSaving } from '../friends/friends'
import { MessageCircle, UserPlus, UserCheck, UserRoundX, Ban } from '@lucide/vue'
import PortraitCrop from './PortraitCrop.vue'

const props = defineProps<{ uid: number }>()
const viewer = user.value.id,
  self = viewer === props.uid
const { closeProfile } = useProfile()
const router = useRouter()
const profile = ref<Profile>(),
  error = ref(''),
  busy = ref(false),
  conflict = ref(false),
  editing = ref(false),
  copied = ref(false)
const nickname = ref(''),
  signature = ref(''),
  upload = ref<HTMLInputElement>(),
  changePhoto = ref<HTMLButtonElement>(),
  editButton = ref<HTMLButtonElement>(),
  submitButton = ref<HTMLButtonElement>(),
  nicknameField = ref<HTMLInputElement>(),
  photoError = ref(''),
  photo = ref<File>(),
  cropped = ref<string>(),
  removed = ref(false)
const preview = computed(() => (removed.value ? null : cropped.value))
const query = ref(''),
  search = ref<HTMLInputElement>(),
  filterTop = ref<string>()
const copyFailed = tr('未能复制，请直接选择用户名')
// Only the profile response determines which projects and whose roles are visible.
// The viewer's catalogue supplies the same project mark as the home page.
const projects = computed(() => {
  const marks = new Map(me.value?.projects.map((p) => [p.id, p.publicId]))
  const rows = (profile.value?.projects ?? []).map((p) => ({
    ...p,
    publicId: marks.get(p.id) ?? String(p.id),
  }))
  const current = rows.findIndex((p) => p.id === board.value?.project.id)
  if (current > 0) rows.unshift(...rows.splice(current, 1))
  return rows
})
const duplicates = computed(() => duplicateProjectNames(projects.value))
const searchable = computed(() => projects.value.length > 5)
const visible = computed(() => {
  const term = query.value.trim().toLowerCase()
  return term && searchable.value
    ? projects.value.filter((p) => p.name.toLowerCase().includes(term) || '#' + p.id === term)
    : projects.value
})
function clearSearch(event?: KeyboardEvent) {
  if (!query.value || event?.isComposing) return
  event?.preventDefault()
  query.value = ''
  search.value?.focus()
}
const cleanName = computed(() => nickname.value.trim())
const cleanSignature = computed(() => signature.value.trim())
const dirty = computed(
  () =>
    editing.value &&
    (cleanName.value !== profile.value?.nickname ||
      cleanSignature.value !== profile.value?.signature ||
      preview.value !== undefined),
)
const invalidName = computed(() => !validNickname(cleanName.value))
const invalidSignature = computed(() => !validSignature(cleanSignature.value))
const invalid = computed(() => invalidName.value || invalidSignature.value)
const canEdit = computed(() => self && !busy.value)
const relation = computed(() => {
  const directory = book.value
  if (self || !directory || !messagesOnline.value) return
  if (directory.friends.some((u) => u.id === props.uid))
    return { label: tr('发私信'), icon: MessageCircle, action: 'chat' } as const
  if (directory.blocked.some((u) => u.id === props.uid))
    return { label: tr('取消屏蔽'), icon: Ban, action: 'unblock' } as const
  const received = directory.incoming.find((r) => r.peer.id === props.uid)
  if (received)
    return { label: tr('接受申请'), icon: UserCheck, action: 'accept', id: received.id } as const
  const sent = directory.outgoing.find((r) => r.peer.id === props.uid)
  if (sent) return { label: tr('撤销申请'), icon: UserRoundX, action: 'cancel', id: sent.id } as const
  return { label: tr('加好友'), icon: UserPlus, action: 'request' } as const
})
async function contact() {
  const item = relation.value
  if (!item || !profile.value) return
  if (item.action === 'chat') {
    await router.replace(conversation(props.uid))
    return
  }
  const message = await changeFriend(item.action, profile.value, 'id' in item ? item.id : undefined)
  if (message !== undefined) error.value = message
}
let fetcher: AbortController | undefined, timer: number | undefined
let recheckAfterEdit = false
function updateUser(record: Person) {
  if (self && me.value?.user.id === viewer && record.profileVersion > me.value.user.profileVersion) {
    const { id, name, nickname, hasAvatar, profileVersion } = record
    me.value = { ...me.value, user: { id, name, nickname, hasAvatar, profileVersion } }
  }
}
async function load() {
  fetcher?.abort()
  recheckAfterEdit = false
  if (!self && !messagesOnline.value) {
    profile.value = undefined
    error.value = tr('联网后才能查看其他成员的资料')
    return
  }
  const request = (fetcher = new AbortController())
  const timeout = window.setTimeout(() => request.abort('timeout'), 15000)
  error.value = ''
  try {
    const result = await api<Profile>('/profiles/' + props.uid, undefined, 'GET', request.signal)
    if (request.signal.aborted || me.value?.user.id !== viewer) return
    profile.value = result
    updateUser(result)
    conflict.value = false
  } catch (e) {
    if (fetcher !== request || (request.signal.aborted && request.signal.reason !== 'timeout')) return
    if (!self) profile.value = undefined
    if (e instanceof HttpError && [403, 404].includes(e.status)) {
      profile.value = undefined
      error.value = tr('暂时无法查看此主页')
    } else
      error.value = request.signal.reason === 'timeout' ? tr('资料同步超时，请重试') : errorMessage(e)
  } finally {
    window.clearTimeout(timeout)
    if (fetcher === request) fetcher = undefined
  }
}
function edit() {
  if (!profile.value || !canEdit.value) return
  // A background refresh must not change the version underneath an open draft.
  fetcher?.abort()
  nickname.value = profile.value.nickname
  signature.value = profile.value.signature
  cropped.value = undefined
  removed.value = false
  photoError.value = ''
  error.value = ''
  conflict.value = false
  editing.value = true
  void nextTick(() => nicknameField.value?.focus())
}
async function reload() {
  if (busy.value || !(await discard())) return
  busy.value = true
  await load()
  busy.value = false
  if (!error.value) edit()
  else void nextTick(() => submitButton.value?.focus())
}
function removePhoto() {
  if (profile.value?.hasAvatar) removed.value = !removed.value
  else {
    cropped.value = undefined
    changePhoto.value?.focus()
  }
  photoError.value = ''
}
function finishCrop(value?: string) {
  if (value) {
    cropped.value = value
    removed.value = false
  }
  photo.value = undefined
  void nextTick(() => changePhoto.value?.focus())
}
function choose() {
  const file = upload.value?.files?.[0]
  if (!file) return
  upload.value!.value = ''
  photoError.value = ''
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    photoError.value = tr('请选择 JPG、PNG 或 WebP 图片')
  else if (file.size > 8 * 1024 * 1024) photoError.value = tr('图片不能超过 8 MB')
  else photo.value = file
}
async function save() {
  if (!dirty.value || busy.value || !profile.value || conflict.value || invalid.value) return
  busy.value = true
  error.value = ''
  try {
    const saved = await api<Person & { signature: string }>(
      '/account/profile',
      {
        profileVersion: profile.value.profileVersion,
        nickname: cleanName.value,
        signature: cleanSignature.value,
        avatar: preview.value === null ? null : preview.value?.split(',')[1],
      },
      'PATCH',
    )
    if (me.value?.user.id !== viewer) return
    updateUser(saved)
    profile.value = { ...profile.value, ...saved }
    editing.value = false
  } catch (e) {
    conflict.value = e instanceof HttpError && e.status === 409
    error.value = errorMessage(e)
  } finally {
    busy.value = false
    if (error.value) void nextTick(() => submitButton.value?.focus())
  }
}
async function copy() {
  if (!profile.value) return
  try {
    await copyText(profile.value.name)
    if (error.value === copyFailed) error.value = ''
    copied.value = true
    window.clearTimeout(timer)
    timer = window.setTimeout(() => (copied.value = false), 1600)
  } catch {
    error.value = copyFailed
  }
}
function discard() {
  return (
    !dirty.value ||
    confirmAction({
      title: tr('放弃修改？'),
      description: tr('个人资料尚未保存。'),
      action: tr('放弃修改'),
    })
  )
}
function warn(event: BeforeUnloadEvent) {
  if (dirty.value) {
    event.preventDefault()
    event.returnValue = true
  }
}
async function close() {
  if (busy.value) return
  if (editing.value) {
    if (await discard()) {
      editing.value = false
      error.value = ''
      if (conflict.value) void load()
    }
    return
  }
  closeProfile()
}
const removeGuard = router.beforeEach((to) => {
  if (!me.value || to.query.profile === String(props.uid)) return true
  if (busy.value) return false
  return discard()
})
function recheck() {
  if (!document.hidden && !editing.value) void load()
}
// An open native dialog normally recenters on every result count change.
// Keep the search field under the cursor while its results shrink below it.
watch(query, (next, previous) => {
  if (!next.trim()) filterTop.value = undefined
  else if (!previous.trim()) {
    const dialog = search.value?.closest('dialog')
    if (dialog) filterTop.value = (dialog.offsetTop / innerHeight) * 100 + 'dvh'
  }
})
let resize: Animation | undefined
watch(reducedMotion, (reduce) => {
  if (reduce) resize?.cancel()
})
watch(editing, async (open, _, cleanup) => {
  // Start a quick reversal at the visible height. Only the live form or
  // summary is mounted, so keyboard focus never lands in an outgoing copy.
  const frame = (editButton.value ?? nicknameField.value)?.closest<HTMLElement>('.modal')
  const before = frame?.offsetHeight
  resize?.cancel()
  let current = true
  cleanup(() => (current = false))
  if (!open) {
    cropped.value = undefined
    removed.value = false
  }
  await nextTick()
  if (!current) return
  if (!open) editButton.value?.focus()
  if (!frame?.isConnected || !before || reducedMotion.value) return
  const after = frame.offsetHeight
  if (before === after) return
  resize = frame.animate(
    { height: [before + 'px', after + 'px'] },
    { id: 'orbit-profile-size', duration: 210, easing: 'cubic-bezier(0.23, 0.8, 0.24, 1)' },
  )
})
watch(editing, (open) => {
  if (!open && recheckAfterEdit) void load()
})
watch(searchable, (show) => {
  if (!show) query.value = ''
})
watch(
  [
    profileTick,
    messagesOnline,
    () => person(props.uid)?.left_at,
    () => person(props.uid)?.profileVersion,
    () => person(props.uid)?.disabled,
    () => person(props.uid)?.role,
    () => board.value?.project.id,
    () => board.value?.project.version,
    () => me.value?.projects.map((p) => [p.id, p.epoch, p.access_epoch].join('.')).join(','),
  ],
  () => {
    // An access change wins over a delayed response, including the very
    // first fetch. A draft belongs to the current user and must survive it.
    if (me.value?.user.id !== viewer) return
    if (editing.value) recheckAfterEdit = true
    else void load()
  },
)
onMounted(() => {
  void load()
  document.addEventListener('visibilitychange', recheck)
  window.addEventListener('beforeunload', warn)
})
onBeforeUnmount(() => {
  fetcher?.abort()
  resize?.cancel()
  window.clearTimeout(timer)
  removeGuard()
  document.removeEventListener('visibilitychange', recheck)
  window.removeEventListener('beforeunload', warn)
})
</script>
<template>
  <Dialog
    class="profile-page"
    :title="editing ? tr('编辑个人资料') : tr('个人主页')"
    :style="{
      '--profile-tone': color(uid),
      '--filter-top': editing || !profile ? undefined : filterTop,
    }"
    @click.capture="press"
    @close="close"
  >
    <section v-if="!profile" class="loading" role="status">
      <p>{{ error || tr('正在加载…') }}</p>
      <button v-if="error" class="outline" @click="load">{{ tr('重试') }}</button>
    </section>
    <form v-else-if="editing" @submit.prevent="save">
      <div class="profile-scroll fields">
        <div class="portrait">
          <PersonMark :record="profile" :id="uid" :preview="preview" />
          <div class="identity">
            <div class="handle">@{{ profile.name }}</div>
            <div class="photo-actions">
              <input
                ref="upload"
                hidden
                type="file"
                accept="image/jpeg,image/png,image/webp"
                @change="choose"
                :aria-label="tr('选择头像图片')"
              />
              <button
                ref="changePhoto"
                type="button"
                class="outline"
                :disabled="busy"
                aria-describedby="photo-format"
                @click="upload?.click()"
              >
                <Camera />{{ tr('更换头像') }}
              </button>
              <button
                type="button"
                v-if="preview || profile.hasAvatar"
                :disabled="busy"
                @click="removePhoto"
              >
                {{ preview === null ? tr('撤销移除') : tr('移除') }}
              </button>
            </div>
            <small id="photo-format" v-if="!photoError">{{ tr('JPG、PNG 或 WebP，最大 8 MB') }}</small>
            <small id="photo-format" v-else role="alert" class="error">{{ photoError }}</small>
          </div>
        </div>
        <div class="field-block">
          <div class="field-head">
            <label for="profile-nickname">{{ tr('昵称') }}</label>
            <span id="name-count" :class="{ error: invalidName }"
              >{{ characterCount(cleanName) }} / 30</span
            >
          </div>
          <input
            ref="nicknameField"
            id="profile-nickname"
            v-model="nickname"
            autocomplete="nickname"
            :disabled="busy"
            :aria-invalid="invalidName"
            :aria-describedby="invalidName ? 'name-error' : 'name-count'"
            @input="!conflict && (error = '')"
          />
          <p v-if="invalidName" id="name-error" role="alert" class="error">{{ tr(nicknameRule) }}</p>
        </div>
        <div class="field-block">
          <div class="field-head">
            <label for="profile-signature">{{ tr('个性签名') }}</label>
            <span id="signature-count" :class="{ error: invalidSignature }"
              >{{ characterCount(cleanSignature) }} / 140</span
            >
          </div>
          <textarea
            id="profile-signature"
            rows="3"
            v-model="signature"
            :placeholder="tr('一句话介绍自己')"
            :disabled="busy"
            :aria-invalid="invalidSignature"
            :aria-describedby="invalidSignature ? 'signature-error' : 'signature-count'"
            @input="!conflict && (error = '')"
          ></textarea>
          <p v-if="invalidSignature" id="signature-error" role="alert" class="error">
            {{
              characterCount(cleanSignature) > 140
                ? tr('签名最多 140 个字符')
                : tr('请移除签名中的特殊控制字符')
            }}
          </p>
        </div>
      </div>
      <footer>
        <p v-if="error" role="alert" class="error">{{ error }}</p>
        <button type="button" @click="close" :disabled="busy">{{ tr('取消') }}</button>
        <button
          type="button"
          class="primary"
          ref="submitButton"
          v-if="conflict"
          :disabled="busy"
          @click="reload"
        >
          {{ busy ? tr('载入中…') : tr('重新载入') }}
        </button>
        <button
          type="submit"
          class="primary"
          ref="submitButton"
          v-else
          :disabled="busy || invalid || !dirty"
        >
          {{ busy ? tr('保存中…') : tr('保存') }}
        </button>
      </footer>
    </form>
    <div v-else class="profile-scroll">
      <section class="summary">
        <div
          class="hero"
          :class="{ wide: characterCount(profile.nickname) > 10 || profile.name.length > 14 }"
        >
          <PersonMark :id="uid" :record="profile" />
          <div class="identity">
            <h3 dir="auto">{{ profile.nickname }}</h3>
            <div class="row handle">
              <span>@{{ profile.name }}</span>
              <button
                type="button"
                class="icon"
                :title="copied ? tr('已复制') : tr('复制用户名')"
                :aria-label="copied ? tr('已复制') : tr('复制用户名')"
                @click="copy"
              >
                <Check v-if="copied" class="success" /><Copy v-else />
              </button>
            </div>
          </div>
          <button
            v-if="self"
            ref="editButton"
            class="outline edit"
            @click="edit"
            :aria-label="tr('编辑资料')"
            :title="tr('编辑资料')"
          >
            <Pencil /><span>{{ tr('编辑资料') }}</span>
          </button>
          <button
            v-else-if="relation"
            class="outline edit"
            :disabled="friendSaving"
            :aria-label="relation.label"
            :title="relation.label"
            @click="contact"
          >
            <component :is="relation.icon" /><span>{{ relation.label }}</span>
          </button>
        </div>
        <p v-if="profile.signature" class="bio" dir="auto">{{ profile.signature }}</p>
        <p v-if="error" role="alert" class="error">{{ error }}</p>
      </section>
      <section v-if="projects.length" class="shared" aria-labelledby="profile-projects">
        <div class="project-head">
          <h4 id="profile-projects">
            {{ self ? tr('我的项目') : tr('共同项目') }}
            <span aria-live="polite"
              >{{ query.trim() ? visible.length + ' / ' : '' }}{{ projects.length }}</span
            >
          </h4>
          <div class="profile-search" v-if="searchable">
            <Search aria-hidden="true" />
            <input
              type="search"
              :aria-label="tr('搜索项目')"
              :placeholder="tr('搜索名称或 #编号')"
              autocomplete="off"
              :spellcheck="false"
              ref="search"
              v-model="query"
              @keydown.esc="clearSearch"
            />
            <button
              v-if="query"
              class="icon"
              type="button"
              :aria-label="tr('清空搜索')"
              @click="clearSearch()"
            >
              <X />
            </button>
          </div>
        </div>
        <ul v-if="visible.length" class="project-cards">
          <li v-for="project in visible" :key="project.id">
            <ProjectName
              action
              class="open-project"
              :project="project"
              :duplicate="duplicates.has(project.name)"
              @click="router.push('/' + project.id + '/board')"
            >
              <span>{{ roles[project.role] }}</span>
              <span v-if="project.archived" class="archived"><ArchiveIcon />{{ tr('已归档') }}</span>
              <span v-if="project.id === board?.project.id" class="current">{{ tr('当前项目') }}</span>
              <span
                v-if="project.id === board?.project.id && live && online.includes(uid)"
                class="present"
                >{{ tr('在线') }}</span
              >
              <template #after><ChevronRight class="enter" aria-hidden="true" /></template>
            </ProjectName>
          </li>
        </ul>
        <p v-else role="status" class="no-results">{{ tr('没有符合条件的项目') }}</p>
      </section>
    </div>
    <PortraitCrop v-if="photo" :file="photo" @close="finishCrop()" @apply="finishCrop" />
  </Dialog>
</template>
<style scoped src="./profile.css"></style>
