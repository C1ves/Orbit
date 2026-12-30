<script setup lang="ts">
import { tr } from '../i18n'

import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  ArrowUp,
  ArrowUpLeft,
  Square,
  Plus,
  FolderOpen,
  Shapes,
  X,
  FilePenLine,
  ListTodo,
  FileText,
  MessageSquare,
  ScanText,
  Paperclip,
  ChevronRight,
} from '@lucide/vue'
import { protocols, scopesByAccess, type Hit, type Attachment } from '@orbit/contracts'
import { me } from '../auth/session'
import { board, task, resource } from '../projects/data'
import { useSearch } from '../projects/search'
import { useLibrary } from '../files/library'
import { today } from '../shared/feedback'
import Dialog from '../shared/Dialog.vue'
import InkImage from './InkImage.vue'
import PiFeatures from './PiFeatures.vue'
import SingleSelect from '../shared/SingleSelect.vue'
import { useChat, scopes, scopeDetails } from './chat'
import { published } from './outputs'
defineProps<{ fresh: boolean; full: boolean }>()
const router = useRouter()
const library = useLibrary()
const {
  fileGrants,
  handwriting,
  dropInk,
  attachBoardInk,
  selected,
  features,
  toggleFeature,
  config,
  busy,
  loading,
  prompt,
  scope,
  changeScope,
  model,
  attachments,
  previous,
  carry,
  send,
  stop,
  catalog,
  error,
  outputs,
  currentCanvas,
  canvas,
} = useChat()
const { files, addFile, describe } = fileGrants
const { ink } = handwriting
const viewInk = ref(false)
watch(ink, () => {
  viewInk.value = false
})
const canReadInk = computed(
  () =>
    selected.value?.vision &&
    currentCanvas.value === handwriting.active.value?.id &&
    handwriting.active.value?.hasInk(),
)
const { selected: draft, label: referenceLabel } = outputs
const box = ref<HTMLTextAreaElement>(),
  attachOpen = ref(false),
  forward = ref(false)
watch(previous, (items) => {
  if (!items.length) forward.value = false
})
// A visual keyboard can shrink an already focused textarea without a caret
// event. Keep the end visible only if the user was already following it.
let atEnd = true
let previousWidth = 0,
  previousHeight = 0
function trackScroll() {
  const input = box.value
  // A queued scroll can precede ResizeObserver with the *new* box dimensions.
  // In that case it tells us nothing about whether the old last line was visible.
  if (input && input.clientWidth === previousWidth && input.clientHeight === previousHeight)
    atEnd = input.scrollTop + input.clientHeight >= input.scrollHeight - 2
}
const resizeInput = new ResizeObserver(() => {
  const input = box.value
  if (!input) return
  previousWidth = input.clientWidth
  previousHeight = input.clientHeight
  if (atEnd && document.activeElement === input && input.selectionStart === input.value.length)
    input.scrollTop = input.scrollHeight
  trackScroll()
})
onMounted(() => box.value && resizeInput.observe(box.value))
onBeforeUnmount(() => resizeInput.disconnect())
const scopeChoices = scopesByAccess.map((value) => ({
  value,
  label: scopes[value],
  title: scopeDetails(value),
}))
const projectChoices = computed(() => [
  ...(me.value?.projects ?? []).map((p) => ({ label: p.name, value: p.id })),
  { label: tr('我的项目…'), value: 0 },
])
const models = computed(() => {
  const entries = config.value?.models ?? []
  const detail = (entry: (typeof entries)[number]) =>
    entry.name + ' · ' + protocols[entry.protocol] + ' · ' + entry.provider
  return entries.map((entry) => {
    const same = entries.filter((v) => v.name === entry.name)
    const suffix: string[] = []
    if (same.some((v) => v.provider !== entry.provider)) suffix.push(entry.provider)
    if (same.some((v) => v.protocol !== entry.protocol)) suffix.push(protocols[entry.protocol])
    if (same.filter((v) => detail(v) === detail(entry)).length > 1) suffix.push('#' + entry.id)
    const label = [entry.name, ...suffix].join(' · ')
    return { label, value: entry.id, title: detail(entry) + (entry.vision ? tr(' · 支持识图') : '') }
  })
})
const { query, hits, more, load, error: searchError, loading: searching } = useSearch()
const list = computed(() =>
  hits.value.filter(
    (h) =>
      h.kind === 'task' ||
      h.source ||
      (selected.value?.tools && (h.kind === 'file' || h.kind === 'folder')),
  ),
)
const names = (a: Attachment) =>
  'task' in a
    ? task(a.task)
      ? '#' + task(a.task)!.num + ' ' + task(a.task)!.title
      : tr('任务已移除')
    : resource(a.resource)
      ? resource(a.resource)!.name + ' · ' + a.text
      : tr('来源已移除')

async function changeProject(id: number) {
  if (busy.value || id === board.value!.project.id) return
  await router.push(id ? '/' + id + '/pi' : '/')
}
const prompts = computed(() => {
  if (ink.value) return []
  if (attachments.value.length || draft.value || files.value.length) {
    return [
      { label: tr('提炼要点'), text: tr('请提炼所选内容的关键结论，标出还需要确认的问题。') },
      { label: tr('拆成待办'), text: tr('把所选内容拆成可执行的待办，分别列出验收标准。') },
    ]
  }
  if (currentCanvas.value)
    return [
      { label: tr('整理白板'), text: tr('请读取当前白板，按主题整理便签和文字。') },
      canReadInk.value
        ? { label: tr('识别笔迹'), text: '' }
        : { label: tr('提取待办'), text: tr('请从当前白板的内容中提取可执行的待办。') },
    ]
  if (!selected.value?.tools || scope.value === 'message') return []
  const tasks = board.value?.tasks ?? []
  if (!tasks.length)
    return [
      { label: tr('拟定项目计划'), text: tr('请先问我项目目标和时间要求，再一起拟定项目计划。') },
      { label: tr('拆解首批任务'), text: tr('请根据项目资料拆解首批任务，列出还缺少的信息。') },
    ]
  const day = today()
  const review = tasks.some((t) => t.state === 'review')
  const late = tasks.some((t) => t.due && t.due < day && t.state !== 'done')
  const options = [
    {
      label: tr('整理项目进展'),
      text: tr('请按负责人整理项目进展，列出已完成事项、阻塞和下一步。'),
    },
  ]
  if (late)
    options.push({
      label: tr('排查逾期任务'),
      text: tr('列出当前逾期未完成的任务、负责人和截止日期，按逾期时长排序。'),
    })
  else if (review)
    options.push({
      label: tr('验收清单'),
      text: tr('列出待验收任务和对应标准，标出还需要确认的事项。'),
    })
  return options
})
function prepare(text: string) {
  if (prompt.value.trim()) return
  prompt.value = text
  nextTick(() => box.value?.focus())
}
function attach(h: Hit) {
  if (h.kind === 'file') addFile({ file: h.id })
  else if (h.kind === 'folder') addFile({ folder: h.id })
  else if (h.kind === 'task') attachments.value.push({ task: h.id })
  else if (h.source) attachments.value.push({ resource: h.id, source: h.source, text: h.snippet })
  attachOpen.value = false
  prompt.value = prompt.value.replace(/@$/, '')
  nextTick(() => box.value?.focus())
}
async function chooseFile() {
  attachOpen.value = false
  await nextTick()
  const file = await library.pick({ title: tr('选择文件或文件夹'), mode: 'access' })
  if (!file) return
  addFile(file.kind === 'folder' ? { folder: file.id } : { file: file.id })
  prompt.value = prompt.value.replace(/@$/, '')
  nextTick(() => box.value?.focus())
}
function picker() {
  attachOpen.value = true
  query.value = ''
  void load()
}
function key(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    void send()
  }
}

function focus() {
  box.value?.focus()
}
defineExpose({ focus })
</script>
<template>
  <div class="context-line row" v-if="!full">
    <SingleSelect
      :label="tr('切换对话项目')"
      class="option current-project"
      variant="compact"
      :options="projectChoices"
      :model-value="board!.project.id"
      :title="board?.project.name"
      searchable
      :disabled="busy"
      :min-width="252"
      :restore-focus="box"
      @update:model-value="changeProject"
    >
      <template #prefix><FolderOpen aria-hidden="true" /></template>
    </SingleSelect>
  </div>
  <div class="composer" @click.self="focus">
    <div
      class="attachments"
      v-if="attachments.length || files.length || draft || currentCanvas || previous.length || ink"
    >
      <div class="ink-chip row" v-if="ink">
        <button
          :aria-label="tr('预览笔迹')"
          @click="viewInk = true"
          :title="tr('预览将发给 {0} 的笔迹', selected?.name ?? 'Pi')"
        >
          <img :src="'data:image/png;base64,' + ink.image" alt="" />
          {{ tr('手写笔迹 ·') }} {{ ink.strokes.length }} {{ tr('笔') }}
        </button>
        <button :aria-label="tr('移除笔迹')" class="icon" @click="dropInk"><X /></button>
      </div>
      <button
        v-if="draft"
        class="draft-reference"
        :aria-label="tr('移除当前引用')"
        :title="referenceLabel"
        @click="outputs.detach"
      >
        <ListTodo v-if="draft.key !== 'document'" /><FileText v-else-if="published(draft)" /><FilePenLine
          v-else
        />
        <span class="ellipsis">{{ referenceLabel }}</span><X />
      </button>
      <button
        v-if="currentCanvas"
        :aria-label="tr('移除当前白板')"
        :title="tr('取消优先读取这块白板')"
        @click="canvas = undefined"
      >
        <Shapes /><span class="ellipsis">{{ resource(currentCanvas)?.name }}</span
        ><X />
      </button>
      <button
        v-for="(a, i) in attachments"
        :key="i"
        @click="attachments.splice(i, 1)"
        :title="tr('移除 ') + names(a)"
      >
        <ListTodo v-if="'task' in a" /><Shapes
          v-else-if="resource(a.resource)?.kind === 'canvas'"
        /><FileText v-else /> <span class="ellipsis">{{ names(a) }}</span><X />
      </button>
      <button
        v-for="(f, i) in files"
        :key="'shared' + i"
        class="file-grant"
        :disabled="busy"
        :title="tr('移除 ') + describe(f)"
        :aria-label="tr('移除 ') + describe(f)"
        @click="files.splice(i, 1)"
      >
        <FolderOpen v-if="'folder' in f" /><Paperclip v-else /><span class="ellipsis">{{
          describe(f)
        }}</span
        ><X />
      </button>
      <button v-if="previous.length" class="previous" @click="forward = true">
        <MessageSquare />{{
          carry.length ? tr('转发 ') + carry.length + tr(' 条旧消息') : tr('选择旧消息转发')
        }}
      </button>
    </div>
    <textarea
      ref="box"
      :aria-label="tr('发消息')"
      rows="1"
      v-model="prompt"
      :placeholder="tr('输入消息')"
      @scroll="trackScroll"
      @keyup="trackScroll"
      @keydown="key"
      @input="!($event as InputEvent).isComposing && ($event as InputEvent).data === '@' && picker()"
    />
    <div class="options row" :class="{ extended: features }">
      <button class="icon attach" :title="tr('添加来源')" :aria-label="tr('添加来源')" @click="picker">
        <Plus />
      </button>
      <SingleSelect
        v-if="!selected || selected.tools"
        :label="tr('资料范围')"
        :disabled="busy"
        :model-value="scope"
        @update:model-value="changeScope"
        :options="scopeChoices"
        class="option scope"
        variant="compact"
        placement="top"
        :min-width="236"
        :restore-focus="box"
        :title="scopeDetails(scope)"
      >
        <template v-if="features" #value>
          <span class="full-scope">{{ scopes[scope] }}</span>
          <span class="brief-scope">{{
            scope === 'message' ? tr('消息与附件') : scope === 'project' ? tr('项目资料') : tr('含评论')
          }}</span>
        </template>
      </SingleSelect>
      <span v-else class="only-message">{{ tr('仅消息与附件') }}</span>
      <PiFeatures
        v-if="selected && features"
        :features="features"
        :tools="selected.tools"
        :busy="busy"
        @toggle="toggleFeature"
      />
      <SingleSelect
        v-if="selected"
        :label="tr('选择模型')"
        :disabled="busy"
        v-model="model"
        :options="models"
        class="option model"
        variant="compact"
        placement="top"
        align="end"
        :min-width="244"
        :restore-focus="box"
        searchable
        :title="selected.name + ' · ' + selected.provider"
      />
      <span class="push only-message" v-else>{{ tr('连接中') }}</span>
      <button
        v-if="busy"
        @click="stop"
        class="primary icon send-prompt"
        :title="tr('停止')"
        :aria-label="tr('停止')"
      >
        <Square />
      </button>
      <button
        v-else
        class="primary icon send-prompt"
        :title="tr('发送')"
        :aria-label="tr('发送')"
        :disabled="
          !prompt.trim() ||
          loading ||
          !selected ||
          (!!ink && !selected.vision) ||
          (!!files.length && !selected.tools)
        "
        @click="send"
      >
        <ArrowUp />
      </button>
    </div>
    <p class="error" v-if="ink && selected && !selected.vision">
      {{ tr('当前模型不支持识图，请更换模型') }}
    </p>
    <p class="error" v-else-if="files.length && selected && !selected.tools">
      {{ tr('当前模型不支持读取文件，请更换模型或移除文件') }}
    </p>
    <p class="error" v-else-if="error">
      {{ error }} <button @click="catalog">{{ tr('刷新') }}</button>
    </p>
  </div>
  <Dialog v-if="ink && viewInk" :title="tr('笔迹预览')" @close="viewInk = false">
    <InkImage :image="ink.image" />
  </Dialog>
  <div v-if="fresh && !prompt.trim() && prompts.length" class="suggest">
    <button
      v-for="item in prompts"
      :key="item.label"
      :disabled="loading"
      @click="item.text ? prepare(item.text) : attachBoardInk()"
    >
      <ArrowUpLeft v-if="item.text" /><ScanText v-else />{{ item.label }}
    </button>
  </div>
  <Dialog v-if="attachOpen" :title="tr('添加来源')" @close="attachOpen = false">
    <input
      autofocus
      :placeholder="selected?.tools ? tr('搜索任务、段落、便签或文件') : tr('搜索任务、段落或便签')"
      v-model="query"
      @keydown.enter.prevent="!$event.isComposing && list[0] && attach(list[0])"
    />
    <button v-if="selected?.tools" class="browse-files" @click="chooseFile">
      <FolderOpen />{{ tr('选择共享文件或文件夹') }}<ChevronRight class="push" />
    </button>
    <div class="pick-list">
      <p role="status" v-if="searchError" class="error">
        {{ searchError }} <button @click="load()">{{ tr('重试') }}</button>
      </p>
      <p role="status" v-else-if="!list.length && !more" class="muted">
        {{ searching ? tr('搜索中…') : tr('没有匹配的来源') }}
      </p>
      <button v-for="h in list" @click="attach(h)">
        <FolderOpen v-if="h.kind === 'folder'" /><Paperclip v-else-if="h.kind === 'file'" />
        <ListTodo v-else-if="h.kind === 'task'" /><Shapes v-else-if="h.kind === 'canvas'" /><FileText
          v-else
        />
        <span>{{ h.name }} {{ h.snippet }}</span></button
      ><button v-if="more" @click="load(more)">{{ tr('更多结果') }}</button>
    </div>
  </Dialog>
  <Dialog v-if="forward" :title="tr('选择要转发的消息')" @close="forward = false"
    ><label v-for="m in previous" class="check"
      ><input type="checkbox" v-model="carry" :value="m.id" /><span class="ellipsis">{{
        m.data.document?.title || m.body || m.data.items?.map((t) => t.title).join('、')
      }}</span></label
    ></Dialog
  >
</template>
<style scoped>
.browse-files {
  padding: 10px 8px;
  margin-top: 8px;
  width: 100%;
  color: var(--accent);
  gap: 12px;
}
.file-grant {
  min-width: 0;
  max-width: 100%;
}
.context-line {
  flex: none;
  padding-inline: var(--s2);
}
.suggest {
  display: flex;
  justify-content: center;
  gap: var(--s3);
  flex: none;
}
.suggest button {
  color: var(--muted-ink);
  font-weight: 450;
  padding: 6px 10px;
  gap: 6px;
  border-radius: var(--r2);
}
.suggest button:hover {
  color: var(--accent);
}
.suggest svg {
  width: 16px;
  color: var(--sub);
}
@media (max-height: 560px) {
  .suggest {
    display: none;
  }
}
@media (max-width: 759px) {
  .suggest button {
    min-height: var(--touch);
  }
}

.composer,
.context-line {
  width: min(760px, calc(100cqi - 40px), 100%);
  margin-inline: auto;
}
.composer {
  --composer-edge: color-mix(in srgb, var(--ink) 11%, transparent);
  --prompt-tool: 32px;
  border: 1px solid var(--composer-edge);
  background: var(--surface-cap);
  box-shadow: var(--editor-shadow);
  border-radius: 19px;
  padding: 8px 10px 10px;
  margin-block: var(--s2) calc(var(--s4) + env(safe-area-inset-bottom));
  flex: none;
  display: flex;
  flex-direction: column;
  max-height: max(152px, 65%);
  overflow: auto;
  overscroll-behavior: contain;
  transition:
    border-color var(--fast),
    box-shadow var(--fast);
}
.composer:focus-within {
  border-color: color-mix(in srgb, var(--ink) 18%, transparent);
}
.composer textarea {
  border: none;
  /* A transparent rim keeps the full hit area without letting scrolled
     partial lines show through the top or bottom spacing. */
  border-block: 10px solid transparent;
  border-radius: 0;
  box-shadow: none;
  outline: none;
  resize: none;
  field-sizing: content;
  min-height: 44px;
  max-height: max(44px, min(24dvh, 220px));
  max-height: calc(20px + round(down, min(24dvh - 20px, 200px), 1.5rem));
  background: transparent;
  font-size: var(--reading);
  line-height: 1.5rem;
  /* Center the first CJK glyph over the add button. Keep each new line on the same rhythm. */
  padding: 0 calc((var(--prompt-tool) - 1em) / 2);
  scrollbar-width: thin;
}
.composer .attachments {
  display: flex;
  flex-wrap: wrap;
  overflow: auto;
  padding-top: 2px;
  gap: var(--s1);
  max-height: 112px;
  min-height: 36px;
  scrollbar-width: thin;
}
.composer .attachments button {
  border-radius: var(--r2);
  background: var(--sidebar);
  max-width: calc(100% - 4px);
}
.composer .attachments button:hover {
  background: var(--active);
}
.composer .attachments button.previous {
  background: transparent;
}
.composer .ink-chip {
  gap: 0;
  background: var(--sidebar);
  border-radius: var(--r2);
  max-width: 100%;
}
.ink-chip img {
  width: 40px;
  height: 28px;
  border-radius: 4px;
  background: white;
  object-fit: contain;
}
.composer .ink-chip button:first-child {
  font-size: var(--caption);
  padding: 4px 8px 4px 4px;
  gap: 8px;
}
.composer .ink-chip .icon {
  min-height: 36px;
}
.ink-chip .icon svg {
  width: 15px;
  height: 15px;
}
.options {
  flex: none;
  gap: var(--s1);
  width: 100%;
}
.options .icon {
  width: var(--prompt-tool);
  min-height: var(--prompt-tool);
  padding: 0;
  border-radius: 50%;
}
.options .icon svg {
  stroke-width: 2;
  width: 19px;
  height: 19px;
}
.options .attach {
  color: var(--muted-ink);
}
.options .send-prompt {
  color: var(--on-action);
  box-shadow: none;
}
.options .send-prompt:disabled {
  background: color-mix(in srgb, var(--ink) 46%, var(--surface));
  opacity: 1;
}
.options .send-prompt .lucide-square {
  fill: currentColor;
  width: 12px;
}

:deep(.option) {
  display: inline-flex;
  align-items: center;
  position: relative;
  flex: none;
  margin: 0;
  min-width: 0;
  gap: var(--s1);
  font-size: var(--caption);
  line-height: 20px;
  min-height: 32px;
  padding: 0 7px;
  border-radius: var(--r2);
  color: var(--sub);
  font-weight: 450;
  white-space: nowrap;
}
:deep(.option.current-project) {
  flex: 0 1 auto;
  gap: 6px;
  font-size: var(--body);
  line-height: 1.5;
  font-weight: var(--regular);
  color: var(--ink);
  border-radius: var(--r2);
}
:deep(.current-project svg) {
  color: var(--sub);
}
:deep(.option.model) {
  flex: 0 1 auto;
  max-width: min(48%, 256px);
  margin-left: auto;
  font-weight: 530;
  color: var(--muted-ink);
}
:deep(.option:hover),
:deep(.option[aria-expanded='true']) {
  background: var(--hover);
  color: var(--ink);
}
:deep(.option svg) {
  width: 14px;
  height: 14px;
}
:deep(.option .lucide-folder-open) {
  width: 16px;
  height: 16px;
  margin-right: var(--s1);
}
@container (max-width:460px) {
  .context-line {
    padding-inline: var(--s1);
  }
  .suggest {
    gap: var(--s1);
  }
  .suggest button {
    padding-inline: var(--s2);
  }
  :deep(.option) {
    padding-inline: 4px;
  }
  .options {
    gap: var(--s0);
  }
  :deep(.option.scope) {
    padding-left: 0;
  }
  .context-line,
  .composer {
    width: min(100%, calc(100cqi - 24px));
  }
  .composer {
    margin-bottom: calc(12px + env(safe-area-inset-bottom));
  }
}
@container (max-width:350px) {
  .context-line,
  .composer {
    width: min(100%, calc(100cqi - 16px));
  }
  :deep(.option) {
    gap: 2px;
  }
  .context-line :deep(.lucide-folder-open) {
    display: none;
  }
}
@media (max-width: 759px) {
  :deep(.option) {
    min-height: var(--touch);
  }
  .composer {
    --prompt-tool: 40px;
  }
  .composer textarea {
    font-size: 1rem;
  }
}
:where([data-theme='dark']) .composer {
  background: var(--material);
}

.attachments > button {
  min-height: 32px;
  border-radius: var(--r2);
  font-weight: 450;
  font-size: var(--caption);
  padding: 4px 8px;
  color: var(--muted-ink);
  gap: 6px;
}
.attachments button svg {
  width: 15px;
  height: 15px;
}
.attachments .draft-reference {
  color: var(--ink);
}
.only-message {
  font-size: var(--caption);
  color: var(--sub);
  white-space: nowrap;
}
@media (max-width: 759px), (pointer: coarse) {
  .attachments > button {
    min-height: 40px;
  }
  .composer .attachments {
    min-height: 42px;
  }
}
@container (max-height: 400px) {
  .suggest {
    display: none;
  }
  .composer {
    padding-block: 4px;
    margin-block: 4px 8px;
    max-height: min(100%, max(152px, 75%));
  }
  .composer .attachments {
    flex-wrap: nowrap;
    flex-shrink: 0;
    scrollbar-width: none;
  }
  .attachments > button {
    flex: none;
  }
  .composer textarea {
    border-block-width: var(--s2);
    min-height: calc(1.5rem + 16px);
    max-height: calc(3rem + 16px);
  }
}
@container (max-width: 350px) {
  :deep(.option.model) {
    padding-inline: 0;
  }
  .composer {
    padding-inline: 6px;
  }
  .options {
    gap: 0;
  }
  .options .send-prompt {
    margin-inline-start: 2px;
  }
  :deep(.option.scope) {
    padding-inline: 0;
    letter-spacing: -0.025em;
  }
  .options :deep(.select-chevron) {
    width: 12px;
  }
  .options :deep(.option) {
    gap: 1px;
    border: none;
  }
}
.brief-scope {
  display: none;
}
@container (max-width:448px) {
  .full-scope {
    display: none;
  }
  .brief-scope {
    display: inline;
  }
  .extended :deep(.option.scope),
  .extended .only-message {
    flex: none;
    min-width: 0;
    max-width: 38%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .extended :deep(.option.model) {
    min-width: 50px;
  }
}
</style>
