<script setup lang="ts">
import { tr } from '../i18n'

import { archived } from '../projects/data'
import { offline } from '../desktop/status'
import { computed } from 'vue'
import { Paperclip, FolderOpen, Download, Unlink } from '@lucide/vue'
import { useLibrary, size } from './library'
import FileIcon from './FileIcon.vue'
import { attempt, confirmAction, say } from '../shared/feedback'
const props = defineProps<{ task: number }>()
const { library, linkTask, pick, entry, preview, download, uploads } = useLibrary()
const links = computed(() =>
  library.value.links.filter((l) => l.task === props.task).map((l) => ({ ...l, row: entry(l.file) })),
)
async function select() {
  const task = props.task
  const file = await pick({
    title: tr('从共享文件选择'),
    mode: 'file',
    exclude: links.value.map((l) => l.file),
  })
  if (!file) return
  await linkTask(task, file.id)
  say(tr('已关联文件'))
}
async function remove(file: number) {
  if (
    !(await confirmAction({
      title: tr('解除附件关联？'),
      action: tr('解除关联'),
      subject: entry(file)?.name,
      description: tr('任务中将不再显示此附件。文件和历史版本仍保留在共享文件中。'),
    }))
  )
    return
  await linkTask(props.task, file, true)
  say(tr('已解除关联'))
}
</script>
<template>
  <section class="task-files" :aria-label="tr('任务附件')">
    <div class="row">
      <h3>
        {{ tr('附件') }}<span v-if="links.length"> {{ links.length }}</span>
      </h3>
      <button
        v-if="!offline && !archived"
        class="icon push"
        :aria-label="tr('上传附件')"
        :title="tr('上传附件')"
        @click="uploads.choose({ task })"
      >
        <Paperclip />
      </button>
      <button
        v-if="!offline && !archived"
        class="icon"
        :aria-label="tr('从共享文件选择')"
        :title="tr('从共享文件选择')"
        @click="attempt(select)"
      >
        <FolderOpen />
      </button>
    </div>
    <article v-for="l in links" :key="l.file" class="task-attachment" :data-file="l.file">
      <div class="row">
        <button
          class="file-brief"
          :aria-label="tr('打开附件 · ') + l.row?.name"
          :title="l.row?.name"
          @click="preview({ file: l.file })"
        >
          <FileIcon :kind="l.row?.kind || 'text'" :name="l.row?.name" />
          <span>
            <strong>{{ l.row?.name || tr('文件不可用') }}</strong>
            <span v-if="l.row?.trashed">{{ tr('已移至回收站') }}</span>
            <span v-else-if="l.row"
              >v{{ l.row.number }} · {{ size(l.row.bytes)
              }}{{
                l.sourceVersion === l.row.version
                  ? ''
                  : l.acceptedVersion === l.row.version
                    ? tr(' · 验收版')
                    : l.submittedVersion === l.row.version
                      ? tr(' · 提交版')
                      : ''
              }}</span
            >
          </span>
        </button>
        <button
          v-if="l.row && !l.row.trashed"
          class="icon"
          :aria-label="tr('下载附件')"
          :title="tr('下载附件')"
          @click="download(l.file, l.row.version)"
        >
          <Download />
        </button>
        <button
          class="icon"
          v-if="!offline && !archived"
          :aria-label="tr('解除附件关联')"
          :title="tr('解除附件关联')"
          @click="attempt(() => remove(l.file))"
        >
          <Unlink />
        </button>
      </div>
      <div class="row accepted" v-if="l.row && !l.row.trashed && l.sourceVersion">
        <button
          @click="preview({ file: l.file, version: l.sourceVersion, page: l.sourcePage || undefined })"
        >
          {{ tr('来源 v') }}{{ l.sourceNumber
          }}<template v-if="l.sourcePage"> · {{ tr('第 {0} 页', l.sourcePage) }}</template>
        </button>
      </div>
      <div
        v-if="
          l.row &&
          !l.row.trashed &&
          !l.acceptedVersion &&
          l.submittedVersion &&
          l.submittedVersion !== l.row.version &&
          l.submittedVersion !== l.sourceVersion
        "
        class="row accepted"
      >
        <button @click="preview({ file: l.file, version: l.submittedVersion })">
          {{ tr('提交版 v') }}{{ l.submittedNumber }}
        </button>
        <button @click="preview({ file: l.file })">{{ tr('最新版 v') }}{{ l.row.number }}</button>
      </div>
      <div
        class="row accepted"
        v-if="
          l.row &&
          !l.row.trashed &&
          l.acceptedVersion &&
          l.acceptedVersion !== l.row.version &&
          l.acceptedVersion !== l.sourceVersion
        "
      >
        <button @click="preview({ file: l.file, version: l.acceptedVersion })">
          {{ tr('验收版 v') }}{{ l.acceptedNumber }}
        </button>
        <button @click="preview({ file: l.file })">{{ tr('最新版 v') }}{{ l.row.number }}</button>
      </div>
    </article>
  </section>
</template>
<style scoped>
.task-files {
  margin: 12px 0 4px;
}
.task-files h3 {
  font-size: var(--body);
  font-weight: var(--strong);
  margin: 0;
}
.task-files h3 span {
  color: var(--sub);
  margin-left: 4px;
  font-weight: var(--regular);
}
.task-files .row {
  gap: var(--s1);
  margin: 0;
}
.task-attachment {
  background: var(--board);
  border-radius: var(--r2);
  margin-top: 6px;
  padding: 4px;
}
.file-brief {
  display: flex;
  flex: 1;
  min-width: 0;
  justify-content: flex-start;
  text-align: left;
  white-space: normal;
  padding: 6px;
  font-weight: var(--regular);
}
.file-brief > span {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.file-brief strong {
  font-weight: var(--medium);
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.file-brief span span {
  color: var(--sub);
  font-size: var(--caption);
}
.accepted button {
  font-size: var(--caption);
  padding: 4px 8px;
  min-height: 30px;
  color: var(--accent);
}
</style>
