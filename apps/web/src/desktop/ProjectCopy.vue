<script setup lang="ts">
import { tr } from '../i18n'

import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { CloudDownload, HardDrive, RefreshCw, CircleCheck, TriangleAlert } from '@lucide/vue'
import type { Project } from '@orbit/contracts'
import { me } from '../auth/session'
import { bytes } from '../admin/format'
import { dateTime, confirmAction, errorMessage, say } from '../shared/feedback'
import Dialog from '../shared/Dialog.vue'
import ProjectMark from '../shared/ProjectMark.vue'
import { projectScope } from './db'
import { activeScope } from './session'
import { pullProject, verify } from './sync'
import { cacheFailures, connected, lastSync, preparingProjects, offlineUploads, drafts } from './status'
import { copyInfo, removeCopy } from './copies'

const props = defineProps<{ project: Project }>()
const emit = defineEmits<{ close: [] }>()
const user = me.value!.user.id
const key = projectScope(user, props.project)
const data = shallowRef<Awaited<ReturnType<typeof copyInfo>>>()
const action = ref<'download' | 'remove'>()
const error = ref('')
const preparing = computed(() => preparingProjects.has(key) || action.value === 'download')
const waiting = computed(() => (data.value?.pending ?? 0) + (data.value?.uploads ?? 0))
const failure = computed(() => cacheFailures.has(key))
let request = 0
async function refresh() {
  const ticket = ++request
  try {
    const overview = await copyInfo(user, props.project, key)
    if (ticket !== request) return
    if (!overview) emit('close')
    else data.value = overview
  } catch {
    if (ticket === request) error.value = tr('无法读取本机副本，请检查磁盘空间。')
  }
}
watch([preparing, drafts, offlineUploads, () => lastSync.value[props.project.id]], refresh, {
  immediate: true,
})
watch(
  () => projectScope(user, props.project),
  () => emit('close'),
)
onBeforeUnmount(() => request++)
async function save() {
  if (action.value || !connected.value) return
  error.value = ''
  action.value = 'download'
  try {
    await verify()
    if (!activeScope(key)) return emit('close')
    if (!connected.value) throw Error(tr('连接已中断，请联网后重新准备'))
    await pullProject(props.project.id)
    await refresh()
    if (!data.value?.present) error.value = tr('本机副本尚未保存，请检查存储空间后重试。')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    action.value = undefined
  }
}
async function remove() {
  if (action.value || preparing.value || waiting.value) return
  if (
    !(await confirmAction({
      title: tr('移除本机副本？'),
      subject: props.project.name,
      description: tr(
        '将从这台电脑移除项目看板、文档、白板和已保留的文件原件。云端项目不会删除，联网后可重新缓存。',
      ),
      action: tr('移除副本'),
    }))
  )
    return
  action.value = 'remove'
  error.value = ''
  try {
    await removeCopy(user, props.project, key)
    say(tr('已移除本机副本，云端项目保持不变'))
    emit('close')
  } catch (e) {
    error.value = errorMessage(e)
    await refresh()
  } finally {
    action.value = undefined
  }
}
</script>
<template>
  <Dialog
    class="project-copy-dialog"
    :title="tr('本机副本')"
    @close="action !== 'remove' && emit('close')"
  >
    <div class="copy-title">
      <ProjectMark :project="project" />
      <div>
        <h3>{{ project.name }}</h3>
        <p>
          {{ tr('项目 #') }}{{ project.id
          }}<template v-if="data?.present && data.synced">
            {{ tr('· 更新于') }} {{ dateTime(new Date(data.synced).toISOString()) }}</template
          >
        </p>
      </div>
    </div>
    <div class="copy-state" role="status" :aria-busy="preparing">
      <template v-if="preparing"><RefreshCw class="spinner" />{{ tr('正在准备离线内容') }}</template>
      <template v-else-if="!data && !error">{{ tr('正在读取本机副本…') }}</template>
      <template v-else-if="!data?.present"
        ><CloudDownload />{{ connected ? tr('尚未下载到本机') : tr('请联网后准备副本') }}</template
      >
      <template v-else-if="failure || data.ready < data.rooms"
        ><TriangleAlert />{{ tr('部分内容还未缓存') }}</template
      >
      <template v-else><CircleCheck class="success" />{{ tr('看板、文档和白板已缓存') }}</template>
    </div>
    <dl v-if="data?.present" class="copy-data">
      <dt>{{ tr('文档与白板') }}</dt>
      <dd>{{ data.ready }} / {{ data.rooms }}</dd>
      <dt>{{ tr('共享文件目录') }}</dt>
      <dd>{{ tr('已缓存') }}</dd>
      <dt>{{ tr('文件原件') }}</dt>
      <dd>
        {{ data.pinned }} / {{ data.files }}<span v-if="data.pinned"> · {{ bytes(data.bytes) }}</span>
      </dd>
    </dl>
    <p class="copy-intro">
      <template v-if="!data?.present"
        >{{ tr('下载项目看板、文档、白板和共享文件目录，断网后仍可打开。') }}
      </template>
      {{ tr('如需离线使用文件原件，请在「共享文件」里选择「保留离线副本」。') }}
    </p>
    <p v-if="waiting" class="copy-intro" role="status">
      {{ tr('还有') }} {{ waiting }} {{ tr('项待同步。完成编辑同步和文件上传后才能移除副本。') }}
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <footer>
      <button
        v-if="data?.present"
        class="remove-copy"
        :disabled="!!action || preparing || !!waiting"
        @click="remove"
      >
        {{ tr('移除本机副本') }}
      </button>
      <button v-if="connected" class="primary" :disabled="!!action || preparing || !data" @click="save">
        <HardDrive />{{
          preparing ? tr('准备中…') : data?.present ? tr('更新副本') : tr('准备离线使用')
        }}
      </button>
      <button v-else class="outline" @click="emit('close')">{{ tr('关闭') }}</button>
    </footer>
  </Dialog>
</template>
<style scoped>
.copy-title {
  --project-mark-size: 42px;
  display: flex;
  align-items: center;
  gap: var(--s3);
}
.copy-title h3 {
  margin: 0;
  font-weight: var(--strong);
  font-size: 1rem;
  text-wrap: pretty;
}
.copy-title p,
.copy-intro,
.copy-data {
  margin: var(--s1) 0 0;
  color: var(--sub);
  font-size: var(--caption);
  line-height: 1.65;
}
.copy-state {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-top: var(--s6);
  font-weight: var(--medium);
  font-size: var(--body);
}
.copy-data {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--s2);
  padding: var(--s3) var(--s4);
  background: var(--canvas);
  border-radius: var(--r2);
  font-variant-numeric: tabular-nums;
  margin-top: var(--s3);
}
.copy-data dd {
  margin: 0;
  text-align: end;
  color: var(--ink);
}
.copy-intro {
  margin-top: var(--s3);
}
.project-copy-dialog footer {
  flex-wrap: wrap;
}
.remove-copy {
  color: var(--red);
  margin-right: auto;
}
@media (max-width: 400px) {
  .project-copy-dialog footer {
    flex-direction: column-reverse;
  }
  .project-copy-dialog footer button {
    width: 100%;
  }
}
</style>
