<script setup lang="ts">
import { tr } from '../../i18n'

import { copyText } from '../../shared/browser'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Ticket, Copy, Link2, Check, RotateCw, ChevronDown } from '@lucide/vue'
import { BinIcon } from '../../shared/productIcons'
import { api } from '../../shared/api'
import { confirmAction, dateTime, errorMessage, say } from '../../shared/feedback'
import { board, project, who, mine } from '../data'
import MemberGroup from './MemberGroup.vue'
type Invite = {
  id: number
  code?: string
  issuer: number
  recipient?: number
  expires: string
  created: string
  status: 'active' | 'revoked' | 'expired' | 'used'
}
const statuses = {
  get active() {
    return tr('有效')
  },
  get revoked() {
    return tr('已撤销')
  },
  get expired() {
    return tr('已到期')
  },
  get used() {
    return tr('已加入')
  },
}
const copyFailure = tr('无法访问剪贴板，可直接选中邀请码复制')
const list = ref<Invite[]>([]),
  working = ref(false),
  error = ref(''),
  copied = ref(''),
  generate = ref<HTMLButtonElement>(),
  content = ref<HTMLElement>(),
  history = ref(false),
  expanded = ref(false)
let token = 0,
  timer: number | undefined
const active = computed(() => list.value.filter((i) => i.status === 'active'))
const others = computed(() => list.value.filter((i) => i.status !== 'active'))
const more = computed(() => list.value.length > 1 || others.value.length > 0)
const previous = computed(
  () => expanded.value && others.value.length > 0 && (history.value || !active.value.length),
)
const visible = computed(() =>
  !expanded.value ? active.value.slice(0, 1) : previous.value ? others.value : active.value,
)
watch(more, (show) => {
  if (!show) expanded.value = false
})
function toggle() {
  expanded.value = !expanded.value
  history.value = active.value.length < 2
}
async function load() {
  const n = ++token
  if (!mine.value) {
    list.value = []
    return
  }
  try {
    const items = await api<Invite[]>(project.value + '/invites')
    if (n === token && mine.value) {
      list.value = items
      error.value = ''
    }
  } catch (e) {
    if (n === token) error.value = errorMessage(e)
  }
}
watch(() => board.value?.members, load, { immediate: true })
onBeforeUnmount(() => {
  token++
  list.value = []
  clearTimeout(timer)
})
async function update(revoke?: number, recipient?: number) {
  if (working.value || !mine.value) return
  const path = project.value
  if (
    revoke &&
    !(await confirmAction({
      title: tr('撤销邀请'),
      subject: board.value!.project.name,
      description: tr('邀请码与邀请链接将同时失效。已加入的成员仍可访问项目。'),
      action: tr('确认撤销'),
    }))
  )
    return
  if (!generate.value || !mine.value || project.value !== path) return
  working.value = true
  try {
    if (revoke) {
      await api(path + '/invites/' + revoke, undefined, 'DELETE')
      say(tr('已撤销邀请'))
    } else {
      await api(path + '/invites', { recipient })
      expanded.value = false
    }
    if (!generate.value || !mine.value || project.value !== path) return
    await load()
    return !error.value
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    working.value = false
    await nextTick()
    const copy = content.value?.querySelector<HTMLButtonElement>('.actions button')
    ;(revoke || error.value ? generate.value : (copy ?? generate.value))?.focus()
  }
}
async function copy(item: Invite, link = false) {
  try {
    if (!mine.value || !item.code) return
    await copyText(link ? location.origin + '/#invite=' + item.code : item.code)
    if (!generate.value) return
    if (error.value === copyFailure) error.value = ''
    copied.value = item.id + '-' + link
    clearTimeout(timer)
    timer = window.setTimeout(() => (copied.value = ''), 1500)
    say(link ? tr('邀请链接已复制') : tr('邀请码已复制'))
  } catch {
    error.value = copyFailure
  }
}
defineExpose({ invite: (recipient: number) => update(undefined, recipient) })
</script>
<template>
  <div class="invite-header" v-if="mine">
    <button v-if="more" class="records" :aria-expanded="expanded" @click="toggle">
      {{ expanded ? tr('收起邀请') : tr('邀请记录 · ') + list.length }} <ChevronDown />
    </button>
    <button ref="generate" class="primary" @click="update()" :disabled="working">
      <Ticket />{{ tr('生成邀请码') }}
    </button>
  </div>
  <div class="invitations" ref="content" v-if="mine && (error || visible.length)">
    <div v-if="error" class="error" role="alert">
      <span>{{ error }}</span><button type="button" :disabled="working" @click="load">
        <RotateCw />{{ tr('重试') }}
      </button>
    </div>
    <MemberGroup
      v-if="visible.length"
      :label="previous ? tr('历史邀请') : tr('有效邀请')"
      :items="visible"
      :size="3"
      :compact="!expanded"
      :filter="previous ? 'history' : 'active'"
    >
      <template #heading>
        <div
          v-if="active.length && others.length"
          class="segments"
          role="group"
          :aria-label="tr('邀请类型')"
        >
          <button :aria-pressed="!previous" @click="history = false">
            {{ tr('有效邀请') }} <span>{{ active.length }}</span>
          </button>
          <button :aria-pressed="previous" @click="history = true">
            {{ tr('历史邀请') }} <span>{{ others.length }}</span>
          </button>
        </div>
        <h3 v-else>
          {{ previous ? tr('历史邀请') : tr('有效邀请') }} <small>{{ visible.length }}</small>
        </h3>
      </template>
      <template #default="{ rows }">
        <div v-if="previous" class="past">
          <div v-for="row in rows" :key="row.id" class="past-entry">
            <div>
              <span
                >{{ who(row.issuer) }} {{ tr('发出')
                }}{{ row.recipient ? tr('，邀请 ') + who(row.recipient) : '' }}</span
              >
              <small>{{ dateTime(row.created) }}</small>
            </div>
            <span :class="{ success: row.status === 'used' }">{{ statuses[row.status] }}</span>
          </div>
        </div>
        <div v-else class="invite">
          <div class="key-line" v-for="row in rows" :key="row.id">
            <div class="code-detail">
              <code data-private>{{ row.code }}</code>
              <small>
                <span
                  >{{ who(row.issuer) }} {{ tr('邀请')
                  }}{{ row.recipient ? ' ' + who(row.recipient) : '' }}</span
                >
                <time :datetime="row.expires">{{ dateTime(row.expires) }} {{ tr('到期') }}</time>
              </small>
            </div>
            <div class="actions row">
              <button
                class="icon"
                :title="tr('复制邀请码')"
                :aria-label="tr('复制邀请码')"
                @click="copy(row)"
              >
                <Check v-if="copied === row.id + '-false'" class="success" /><Copy v-else />
              </button>
              <button
                class="icon"
                :title="tr('复制邀请链接')"
                :aria-label="tr('复制邀请链接')"
                @click="copy(row, true)"
              >
                <Check v-if="copied === row.id + '-true'" class="success" /><Link2 v-else />
              </button>
              <button
                class="icon revoke"
                :title="tr('撤销邀请')"
                :aria-label="tr('撤销邀请')"
                @click="update(row.id)"
                :disabled="working"
              >
                <BinIcon />
              </button>
            </div>
          </div>
        </div>
      </template>
    </MemberGroup>
  </div>
</template>
<style scoped>
.invite-header {
  display: flex;
  align-items: center;
  gap: var(--s2);
  flex-wrap: wrap;
}
.invite-header .primary {
  margin-inline-start: auto;
  min-height: var(--s10);
}
.records {
  color: var(--muted-ink);
  font-size: var(--caption);
  padding-inline: var(--s2);
  gap: var(--s1);
  font-weight: var(--regular);
}
.records svg {
  width: 15px;
  height: 15px;
  transition: rotate var(--normal) var(--ease);
}
.records[aria-expanded='true'] svg {
  rotate: 180deg;
}
.invitations {
  grid-column: 1/-1;
  container: invites / inline-size;
  background: var(--canvas);
  border-radius: var(--r3);
  padding: var(--s4) var(--s5);
  min-width: 0;
  overflow-wrap: anywhere;
}
.invitations h3 {
  margin: 0;
  font-size: var(--body);
  font-weight: var(--strong);
}
.invitations .error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0;
}
.segments {
  font-variant-numeric: tabular-nums;
}
.segments span {
  color: var(--sub);
  font-size: var(--tiny);
}
.key-line,
.past-entry {
  display: flex;
  justify-content: space-between;
  gap: var(--s3);
  align-items: center;
  font-size: var(--body);
}
.key-line + .key-line,
.past-entry + .past-entry {
  border-top: 1px solid var(--line);
  margin-top: var(--s3);
  padding-top: var(--s3);
}
.code-detail,
.past-entry div {
  display: grid;
  gap: var(--s1);
  min-width: 0;
}
.code-detail code {
  user-select: all;
  font:
    530 var(--reading)/1.5 'Cascadia Mono',
    Consolas,
    monospace;
  letter-spacing: 0.02em;
  word-break: break-all;
}
.code-detail small {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--s4);
  overflow: clip;
}
.code-detail time {
  position: relative;
}
.code-detail time::before {
  content: '';
  position: absolute;
  width: 3px;
  height: 3px;
  left: calc(-1 * var(--s2));
  top: 50%;
  translate: -50% -50%;
  background: var(--focus-ink);
  border-radius: 50%;
}
.past-entry > span {
  flex: none;
}
.actions {
  flex: none;
  gap: var(--s1);
}
.actions .icon {
  color: var(--muted-ink);
}
.actions .revoke:is(:focus-visible, :hover):enabled {
  color: var(--red);
  background: color-mix(in srgb, var(--red) 9%, transparent);
}
.actions svg {
  width: 17px;
  height: 17px;
}
@container invites (max-width: 30rem) {
  .key-line {
    flex-direction: column;
    align-items: stretch;
    gap: var(--s1);
  }
  .actions {
    align-self: end;
    margin-bottom: calc(-1 * var(--s2));
  }
  .actions .icon {
    width: var(--touch);
    min-height: var(--touch);
  }
  .segments {
    width: 100%;
  }
  .segments button {
    flex: 1;
    font-size: var(--caption);
    padding-inline: var(--s1);
  }
}
@container members (max-width: 23rem) {
  .invite-header {
    gap: var(--s1);
  }
  .invite-header button {
    padding-inline: var(--s2);
    min-height: var(--touch);
  }
  .records {
    margin-inline-start: calc(-1 * var(--s2));
  }
  .invitations {
    padding: var(--s4);
  }
}
</style>
