<script setup lang="ts">
import { tr } from '../i18n'

import { computed, onBeforeUnmount, ref } from 'vue'
import type { Project } from '@orbit/contracts'
import { Check, CloudOff, TriangleAlert } from '@lucide/vue'
import Dialog from '../shared/Dialog.vue'
import ProjectMark from '../shared/ProjectMark.vue'
import { api, HttpError } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { connected, drafts, localWrites } from '../desktop/status'
import { me } from '../auth/session'
import { journal } from '../files/journal'
import { movingToTrash } from './data'

const props = defineProps<{
  mode: 'trash' | 'restore' | 'purge'
  target: Pick<Project, 'id' | 'name' | 'publicId' | 'version' | 'archived'>
  members: number
}>()
const emit = defineEmits<{ close: []; refresh: []; done: [] }>()
// Keep the version and subject the user saw, including during reauthentication.
const { id, name, version, archived } = props.target
const uid = me.value!.user.id
const deleting = props.mode === 'trash'
const restore = props.mode === 'restore'
const title = deleting ? tr('删除项目') : restore ? tr('从回收站恢复项目') : tr('永久删除项目')
const action = deleting ? tr('移入回收站') : restore ? tr('确认恢复') : tr('确认永久删除')
const busy = ref(false)
const stale = ref(false)
const typed = ref('')
const error = ref('')
const controller = new AbortController()
const locked = computed(
  () => !connected.value || busy.value || stale.value || (!restore && typed.value !== name),
)
onBeforeUnmount(() => controller.abort())
async function checkPending() {
  if (!deleting) return
  const jobs = journal('orbit-files:' + uid + ':' + id)
  let uploads = 0
  try {
    uploads = (await jobs.keys()).length
  } catch {
    // If storage is unavailable, retain the explicit loss warning below.
  } finally {
    await jobs.close()
  }
  if (uploads || localWrites.value || drafts.value.some((d) => d.project === id && d.uid === uid))
    throw Error(tr('本机仍有待同步的内容。请先完成同步，或导出副本后移除待同步项。'))
}
async function submit() {
  if (locked.value || me.value?.user.id !== uid) return
  busy.value = true
  let committed = false
  error.value = ''
  try {
    await checkPending()
    if (controller.signal.aborted || me.value?.user.id !== uid) return
    if (deleting) movingToTrash.value = id
    await api(
      deleting ? '/projects/' + id + '/trash' : '/project-trash/' + id + '/' + props.mode,
      restore ? { version } : { name, version },
      'POST',
      controller.signal,
    )
    if (me.value?.user.id === uid && !controller.signal.aborted) {
      committed = true
      emit('done')
    }
  } catch (e) {
    if (e instanceof HttpError && [403, 404, 409].includes(e.status)) {
      stale.value = true
      error.value = tr('项目状态或权限已更改，请刷新后重新确认。')
    } else error.value = errorMessage(e)
  } finally {
    if (!committed && deleting && movingToTrash.value === id) movingToTrash.value = undefined
    busy.value = false
  }
}
</script>
<template>
  <Dialog :title="title" class="project-decision" @close="!busy && emit('close')">
    <div class="decision-body">
      <div class="decision-recipient">
        <ProjectMark :project="target" />
        <div>
          <strong dir="auto">{{ name }}</strong>
          <span
            >{{ tr('项目 #') }}{{ id }} · {{ members }} {{ tr('位成员')
            }}{{ archived ? tr(' · 已归档') : '' }}</span
          >
        </div>
      </div>
      <div v-if="deleting" class="project-impact">
        <p>
          {{ tr('所有成员将失去访问权。邀请、所有权交接和 Agent 授权立即失效，未同步的修改不会保留。') }}
        </p>
        <p>{{ tr('项目将一直保留在你的回收站，只有你能恢复或永久删除。') }}</p>
      </div>
      <div v-else-if="restore" class="project-impact">
        <p>
          {{ tr('恢复项目内容和原有的成员角色。')
          }}{{ archived ? tr('项目仍为归档只读状态。') : tr('成员可以重新协作。') }}
        </p>
        <p>{{ tr('需要重新发出邀请、配置 Agent 授权并确认 Pi 接收方。') }}</p>
      </div>
      <div v-else class="project-impact">
        <p class="impact-warning"><TriangleAlert aria-hidden="true" />{{ tr('此操作无法撤销') }}</p>
        <p>{{ tr('任务、文档、白板、共享文件及所有历史版本、Pi 会话和项目配置将永久删除。') }}</p>
        <p>{{ tr('平台审计、用量统计、独立备份与已下载的副本会保留。') }}</p>
      </div>
      <label v-if="!restore" class="project-confirm">
        {{ tr('输入完整项目名称以确认') }}
        <span>
          <textarea
            v-if="name.includes('\n')"
            v-model="typed"
            name="project-confirm"
            :aria-label="tr('确认项目名称')"
            :disabled="busy || stale"
            autocomplete="off"
            :spellcheck="false"
          />
          <input
            v-else
            v-model="typed"
            name="project-confirm"
            :aria-label="tr('确认项目名称')"
            :disabled="busy || stale"
            autocomplete="off"
            :spellcheck="false"
          />
          <Check v-if="typed === name" aria-hidden="true" />
        </span>
      </label>
      <p v-if="!connected" role="status" class="project-offline"><CloudOff />{{ tr('请联网后操作') }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </div>
    <footer>
      <button type="button" :disabled="busy" @click="emit('close')">{{ tr('取消') }}</button>
      <button v-if="stale" type="button" class="outline" @click="emit('refresh')">
        {{ tr('刷新项目') }}
      </button>
      <button
        v-else
        type="button"
        :class="restore ? 'primary' : 'decision-button'"
        :disabled="locked"
        :aria-busy="busy"
        @click="submit"
      >
        {{ busy ? tr('正在处理…') : action }}
      </button>
    </footer>
  </Dialog>
</template>
<style scoped>
.project-decision {
  width: 496px;
  overflow: hidden;
}
.project-decision :deep(.modal) {
  display: flex;
  flex-direction: column;
  max-height: calc(90dvh - 2px);
}
.project-decision :deep(.modal > header) {
  margin-bottom: var(--s3);
}
.decision-body {
  margin-inline: -4px;
  padding: 4px;
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding-block: var(--s2);
}
.decision-recipient {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--s3);
  background: var(--sidebar);
  padding: var(--s4);
  border-radius: var(--r2);
  --project-mark-size: 40px;
}
.decision-recipient strong {
  display: block;
  user-select: all;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-weight: var(--strong);
}
.decision-recipient span {
  display: block;
  margin-top: var(--s1);
  font-size: var(--caption);
  color: var(--sub);
}
.project-impact {
  display: grid;
  gap: var(--s2);
  font-size: var(--body);
  color: var(--muted-ink);
  margin-block: var(--s4);
  line-height: 1.65;
}
.project-impact p:first-child {
  color: var(--ink);
}
.project-impact .impact-warning:first-child,
.project-offline {
  display: flex;
  align-items: center;
  gap: var(--s2);
  color: var(--red);
  font-weight: var(--strong);
}
.project-offline {
  font-size: var(--body);
  margin-top: var(--s3);
}
.project-confirm span {
  position: relative;
}
.project-confirm input,
.project-confirm textarea {
  padding-inline-end: var(--s10);
}
.project-confirm svg {
  color: var(--green);
  position: absolute;
  top: 50%;
  right: var(--s3);
  translate: 0 -50%;
}
.project-decision footer {
  flex-wrap: wrap;
  margin-top: var(--s4);
}
@media (max-width: 420px) {
  .decision-recipient {
    --project-mark-size: 28px;
    gap: var(--s2);
    padding: var(--s3);
    align-items: start;
  }
}
</style>
