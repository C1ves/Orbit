<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, ref, watch } from 'vue'
import { useActionPopup } from '../shared/actionPopup'
import { reducedMotion } from '../shared/display'
import { press } from '../shared/press'
import { stepTools } from '../editors/toolNavigation'
import {
  MousePointer2,
  Hand,
  StickyNote,
  Type,
  Square,
  Circle,
  MoveUpRight,
  Pencil,
  Eraser,
  BoxSelect,
  Undo2,
  Redo2,
  Ellipsis,
  ImagePlus,
  FolderOpen,
  Upload,
  ArrowLeft,
} from '@lucide/vue'
import type { Tool } from './model'
const tool = defineModel<Tool>({ required: true })
const props = defineProps<{ canUndo: boolean; canRedo: boolean; compact: boolean }>()
const emit = defineEmits<{ undo: []; redo: []; insert: [upload: boolean] }>()
const tools = [
  ['pointer', '选择', MousePointer2],
  ['hand', '平移', Hand],
  ['note', '便签', StickyNote],
  ['text', '文字', Type],
  ['box', '框选', BoxSelect],
  ['rect', '矩形', Square],
  ['ellipse', '椭圆', Circle],
  ['arrow', '连线', MoveUpRight],
  ['pen', '画笔', Pencil],
  ['eraser', '橡皮擦', Eraser],
] as const
const common = new Set<Tool>(['pointer', 'note', 'text', 'pen', 'eraser'])
const primary = computed(() => (props.compact ? tools.filter(([key]) => common.has(key)) : tools))
const extra = tools.filter(([key]) => !common.has(key))
const current = computed(() => extra.find(([name]) => name === tool.value))
const shortcuts: Partial<Record<Tool, string>> = { pointer: 'V', pen: 'P', eraser: 'E' }
const strip = ref<HTMLElement>()
const selectedButton = () =>
  strip.value?.querySelector<HTMLButtonElement>(':scope > button[aria-pressed="true"]')

// Measure the actual buttons so the same motion works for both the vertical
// rail and the compact horizontal layout, including a mode in the overflow.
watch(tool, async () => {
  if (reducedMotion.value) return
  const from = selectedButton()
  await nextTick()
  const to = selectedButton()
  if (!from?.isConnected || !to || from === to || reducedMotion.value) return
  // A distant shortcut skips intermediate tools instead of lighting up the entire strip.
  const offset = (distance: number) => (Math.abs(distance) > 52 ? Math.sign(distance) * 18 : distance)
  const x = offset(from.offsetLeft - to.offsetLeft)
  const y = offset(from.offsetTop - to.offsetTop)
  to.querySelector('.tool-marker')?.animate(
    [
      { translate: `${x}px ${y}px`, opacity: 0.55 },
      { translate: '0 0', opacity: 1 },
    ],
    {
      id: 'orbit-tool-marker',
      duration: 185,
      easing: 'cubic-bezier(.2,.8,.25,1)',
    },
  )
})
const opened = ref(false)
const showImages = ref(false)
const {
  trigger: more,
  panel: menu,
  key: step,
  id: popupId,
} = useActionPopup(opened, 'top', { align: 'start', minWidth: 208 })
watch(
  () => props.compact,
  () => (opened.value = false),
)
watch(opened, () => (showImages.value = !props.compact), { flush: 'sync' })
async function imageMenu(show: boolean) {
  showImages.value = show
  await nextTick()
  menu.value?.querySelector<HTMLButtonElement>('button:not(.back)')?.focus({ preventScroll: true })
}
function insert(upload: boolean) {
  opened.value = false
  more.value?.focus({ preventScroll: true })
  emit('insert', upload)
}
function choose(next: Tool | 'redo') {
  if (next === 'redo') emit('redo')
  else tool.value = next
  opened.value = false
  more.value?.focus({ preventScroll: true })
}
</script>
<template>
  <div
    ref="strip"
    class="palette floating tools"
    role="group"
    :aria-label="tr('绘图工具')"
    @click.capture="press"
    @keydown="stepTools"
  >
    <button
      v-for="[name, label, Icon] in primary"
      :key="name"
      class="icon"
      :data-tool="name"
      :title="shortcuts[name] ? tr(label) + ' · ' + shortcuts[name] : tr(label)"
      :aria-label="tr(label)"
      :aria-pressed="tool === name"
      :aria-keyshortcuts="shortcuts[name]"
      @click="tool = name"
    >
      <component :is="Icon" />
      <span v-if="tool === name" class="tool-marker" aria-hidden="true"></span>
    </button>
    <button
      class="icon"
      ref="more"
      :title="
        compact && current
          ? tr(current[1]) + tr(' · 更多工具')
          : compact
            ? tr('更多工具')
            : tr('插入图片')
      "
      :aria-description="compact && current ? tr('当前工具为') + tr(current[1]) : undefined"
      :aria-label="compact ? tr('更多工具') : tr('插入图片')"
      @keydown="step"
      :aria-controls="opened ? popupId : undefined"
      :aria-expanded="opened"
      :aria-pressed="compact ? !!current : undefined"
      @click="opened = !opened"
    >
      <component :is="compact ? (current?.[2] ?? Ellipsis) : ImagePlus" />
      <span v-if="compact && current" class="tool-marker" aria-hidden="true"></span>
    </button>
    <div
      class="extra-tools"
      v-if="opened"
      role="group"
      :aria-label="showImages ? tr('插入图片') : tr('更多工具')"
      ref="menu"
      :id="popupId"
      @keydown="step"
      popover="manual"
      data-orbit-popup
    >
      <template v-if="showImages">
        <button v-if="compact" class="back" :aria-label="tr('返回更多工具')" @click="imageMenu(false)">
          <ArrowLeft />{{ tr('更多工具') }}
        </button>
        <button @click="insert(false)"><FolderOpen />{{ tr('从共享文件选择') }}</button>
        <button @click="insert(true)"><Upload />{{ tr('上传图片') }}</button>
      </template>
      <template v-else>
        <button @click="imageMenu(true)"><ImagePlus />{{ tr('插入图片') }}</button>
        <button
          v-for="[name, label, Icon] in extra"
          :key="name"
          :data-tool="name"
          :aria-pressed="tool === name"
          @click="choose(name)"
        >
          <component :is="Icon" />{{ tr(label) }}
        </button>
        <button :disabled="!canRedo" @click="choose('redo')"><Redo2 />{{ tr('重做') }}</button>
      </template>
    </div>
    <span class="rule" v-if="!compact"></span>
    <button
      class="icon"
      :title="tr('撤销')"
      :aria-label="tr('撤销')"
      :disabled="!canUndo"
      @click="$emit('undo')"
    >
      <Undo2 />
    </button>
    <button
      v-if="!compact"
      class="icon"
      :title="tr('重做')"
      :aria-label="tr('重做')"
      :disabled="!canRedo"
      @click="$emit('redo')"
    >
      <Redo2 />
    </button>
  </div>
</template>
