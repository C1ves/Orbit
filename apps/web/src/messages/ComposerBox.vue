<script setup lang="ts">
import { tr } from '../i18n'

import { nextTick, ref, useId } from 'vue'
import { ArrowUp, AtSign, Check, LoaderCircle, Paperclip, Pencil, Reply, X } from '@lucide/vue'
import { messageLength, type SpaceMessage, type SpaceRefKey } from '@orbit/contracts'
import { who } from '../projects/data'
import FileName from '../files/FileName.vue'
import { useComposer, type ComposerOptions } from './ComposerDraft'
import MentionField from './MentionField.vue'
import ReferenceLabel from './ReferenceLabel.vue'
import ReferencePicker from './ReferencePicker.vue'

const props = defineProps<ComposerOptions>()
const emit = defineEmits<{ jump: [id: number] }>()
const field = ref<InstanceType<typeof MentionField>>()
const picker = ref<HTMLInputElement>()
const hint = useId()
const {
  draft,
  editing,
  active,
  source,
  busy,
  editable,
  remaining,
  selected,
  transfers,
  blocked,
  outdated,
  error,
  canSend,
  upload,
  removeUpload,
  attach,
  begin,
  cancel,
  reload,
  submit,
} = useComposer(props)
const status = {
  get waiting() {
    return tr('等待上传')
  },
  get sending() {
    return tr('上传中')
  },
  get failed() {
    return tr('上传失败')
  },
  get exists() {
    return tr('同名待处理')
  },
  get review() {
    return tr('待确认')
  },
  get cancelled() {
    return tr('已取消')
  },
  get done() {
    return tr('已上传')
  },
}
function updateBody(text: string) {
  if (!editable.value) return
  draft.value.body = text
  error.value = ''
}
function focus(end = false) {
  void nextTick(() => field.value?.focus(end))
}
function select(item: SpaceRefKey) {
  attach(item)
  focus()
}
function reloadEdit() {
  reload()
  focus(true)
}
function detach(index: number) {
  draft.value.refs.splice(index, 1)
  focus()
}
function picked() {
  if (!picker.value) return
  upload(Array.from(picker.value.files ?? []))
  picker.value.value = ''
  focus()
}
function start(item: SpaceMessage, action: 'reply' | 'edit') {
  if (begin(item, action)) focus(true)
}
function dismiss() {
  cancel()
  focus(true)
}
async function publish() {
  if (!canSend.value) return
  field.value?.close()
  await submit()
  // Don't steal focus if the user opened another panel during the request.
  if (document.activeElement === document.body) focus(true)
}
defineExpose({ start, upload, busy })
</script>

<template>
  <section class="composer" :class="{ editing }" :aria-busy="busy" :aria-label="tr('消息编辑器')">
    <div v-if="online" class="draft-context">
      <Transition name="context">
        <div v-if="active" class="message-source">
          <Pencil v-if="editing" /><Reply v-else />
          <button class="locate" :disabled="busy" @click="emit('jump', active)">
            <strong class="ellipsis">{{
              !source ? tr('回到原消息') : editing ? tr('编辑消息') : tr('回复 ') + who(source.author.id)
            }}</strong>
            <span v-if="source" class="ellipsis">{{
              source.withdrawn ? tr('消息已撤回') : source.body || tr('项目引用')
            }}</span>
          </button>
          <button v-if="outdated && !source?.withdrawn" class="text" @click="reloadEdit">
            {{ tr('重新载入') }}
          </button>
          <button
            class="icon"
            :aria-label="editing ? tr('取消编辑') : tr('取消回复')"
            :disabled="busy"
            @click="dismiss"
          >
            <X />
          </button>
        </div>
      </Transition>
      <div v-if="(!editing || source) && (selected.length || transfers.length)" class="attachments">
        <span
          v-for="(item, i) in selected"
          :key="item.kind + item.id"
          class="attachment"
          :class="{ invalid: !item.name }"
          :title="item.name ?? tr('引用不可用')"
        >
          <ReferenceLabel :item="item" />
          <button
            class="icon"
            :disabled="busy"
            :aria-label="tr('移除引用 ') + (item.name ?? tr('不可用项目'))"
            @click="detach(i)"
          >
            <X />
          </button>
        </span>
        <span
          v-for="job in transfers"
          :key="job.key"
          class="attachment"
          :title="job.error || job.file.name"
        >
          <FileName :name="job.file.name" />
          <small>{{ status[job.state] }}</small>
          <button
            class="icon"
            :aria-label="tr('取消引用 ') + job.file.name"
            @click="removeUpload(job.key)"
          >
            <X />
          </button>
        </span>
      </div>
    </div>
    <MentionField
      v-if="!editing || (online && source)"
      ref="field"
      :model-value="online ? draft.body : ''"
      :disabled="!editable"
      :editing="!!editing"
      :described-by="hint"
      @submit="publish"
      @paste="upload"
      @cancel="dismiss"
      @update:model-value="updateBody"
    />
    <p v-else-if="!online" class="offline">{{ tr('重新连接后可继续编辑') }}</p>
    <div class="hint">
      <div :id="hint" role="status">
        <p v-if="online && (blocked || error)" class="warning">{{ blocked || error }}</p>
      </div>
      <div class="compose-tools">
        <button
          type="button"
          class="icon"
          :aria-label="tr('提及成员')"
          :title="tr('提及成员')"
          :disabled="!editable"
          @click="field?.mention()"
        >
          <AtSign />
        </button>
        <ReferencePicker :selected="draft.refs" :disabled="!editable || !remaining" @choose="select" />
        <button
          type="button"
          class="icon"
          :aria-label="tr('上传到共享文件')"
          :title="tr('上传后项目成员即可查看，发送时引用')"
          :disabled="!editable || !remaining"
          @click="picker?.click()"
        >
          <Paperclip />
        </button>
        <input
          ref="picker"
          :aria-label="tr('选择上传文件')"
          type="file"
          multiple
          hidden
          :disabled="!editable"
          @change="picked"
        />
        <span class="space" />
        <span
          v-if="draft.body.length > messageLength - 400 && online"
          class="length"
          :class="{ invalid: draft.body.length > messageLength }"
        >
          {{ draft.body.length }} / {{ messageLength }}
        </span>
        <span class="shortcut" v-else-if="online">{{ tr('Shift + Enter 换行') }}</span>
        <button
          class="primary send-message"
          :disabled="!canSend"
          :aria-label="editing ? tr('保存修改') : tr('发送消息')"
          :title="editing ? tr('保存修改 (Enter)') : tr('发送消息 (Enter)')"
          @click="publish"
        >
          <LoaderCircle v-if="busy" class="spinner" />
          <Check v-else-if="editing" />
          <ArrowUp v-else />
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.composer {
  position: relative;
  padding: var(--s2);
  border-radius: var(--r3);
  background: var(--surface);
  border: 1px solid var(--control);
  box-shadow: var(--card-shadow);
  transition:
    box-shadow var(--normal) var(--ease),
    border-color var(--normal);
}
.composer:focus-within,
.composer.editing {
  border-color: color-mix(in srgb, var(--accent) 64%, var(--control));
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--accent) 8%, transparent),
    var(--editor-shadow);
}
.composer :deep(textarea:focus) {
  outline: none;
}
.draft-context {
  max-height: min(22dvh, 188px);
  overflow: auto;
  scrollbar-width: thin;
}
.message-source,
.compose-tools,
.attachment {
  display: flex;
  align-items: center;
}
.message-source {
  gap: var(--s2);
  background: var(--soft);
  color: var(--accent);
  padding-inline: var(--s3) var(--s1);
  border-radius: var(--r2);
  margin-bottom: var(--s1);
  font-size: var(--caption);
}
.message-source .locate {
  min-width: 0;
  flex: 1;
  justify-content: start;
  font-size: inherit;
  font-weight: 400;
  text-align: left;
  padding: 0;
}
.locate strong {
  max-width: 50%;
  font-weight: var(--medium);
}
.locate span {
  color: var(--sub);
}
.message-source .text {
  font-size: var(--caption);
}
.context-enter-active {
  transition:
    opacity var(--normal) var(--ease),
    transform var(--normal) var(--ease);
}
.context-enter-from {
  opacity: 0;
  transform: translateY(4px);
}
.attachments {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  padding: var(--s1);
  padding-bottom: var(--s2);
}
.attachment {
  min-width: 0;
  max-width: min(100%, 320px);
  gap: var(--s1);
  padding-left: var(--s2);
  border: 1px solid var(--line);
  background: var(--material);
  border-radius: var(--r2);
  font-size: var(--caption);
}
.attachment small {
  white-space: nowrap;
  color: var(--sub);
  font-size: var(--tiny);
}
.attachment .icon {
  --tool-size: 28px;
}
.attachment .icon svg {
  width: 15px;
  height: 15px;
}
.warning,
.invalid {
  color: var(--red);
}
.warning,
.offline {
  padding: var(--s1) var(--s2);
  font-size: var(--caption);
}
.compose-tools {
  gap: var(--s0);
  padding-top: var(--s1);
}
.space {
  flex: 1;
}
.shortcut,
.length {
  font-size: var(--tiny);
  color: var(--sub);
  margin-inline-end: var(--s3);
  white-space: nowrap;
}
.shortcut {
  opacity: 0;
  transition: opacity var(--normal);
}
.composer:focus-within .shortcut {
  opacity: 1;
}
.length {
  font-variant-numeric: tabular-nums;
}
.length.invalid {
  color: var(--red);
}
.send-message {
  padding: 0;
  width: var(--tool-size);
  min-height: var(--tool-size);
  flex: none;
  border-radius: var(--r2);
}
.send-message svg {
  stroke-width: 2.15;
  transition: translate var(--normal) var(--ease);
}
@media (hover: hover) {
  .send-message:enabled:hover svg {
    translate: 0 -2px;
  }
  .locate:hover {
    background: transparent;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
@media (pointer: coarse) {
  .shortcut {
    display: none;
  }
  .attachment .icon {
    --tool-size: 40px;
  }
}
@media (max-width: 759px), (pointer: coarse) {
  .send-message {
    --tool-size: var(--touch);
  }
}
@container (max-width:450px) {
  .shortcut {
    display: none;
  }
  .length {
    margin-inline-end: var(--s1);
  }
  .message-source {
    gap: var(--s1);
  }
}
@container (max-width:330px) {
  .compose-tools {
    gap: 0;
  }
  .length {
    font-size: 11px;
  }
}
</style>
