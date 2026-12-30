<script setup lang="ts">
import { tr } from '../i18n'

import { randomUUID } from '../shared/browser'
import { archived } from '../projects/data'
import { ref, shallowRef, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { Stage as VStage, Layer as VLayer, Rect as VRect } from 'vue-konva'
import type Konva from 'konva'
import {
  Minus,
  Mouse,
  Plus,
  Scan,
  ScanText,
  Move,
  Trash2,
  Copy,
  Pencil,
  SquareCheck,
  Sparkles,
  Eye,
  RefreshCw,
  RotateCw,
} from '@lucide/vue'
import { states } from '../labels'
import { color, type Selection } from '@orbit/contracts'
import type { Room } from '../editors/useRoom'
import { user } from '../auth/session'
import { board, linked } from '../projects/data'
import { locate, ask, openTask, closePanel, panel, taskForm } from '../projects/panels'
import { useChat } from '../assistant/chat'
import type { CanvasInk } from '../assistant/handwriting'
import { checkedInk, inkIndex, transcriptShape } from './inkPlacement'
import { say, attempt } from '../shared/feedback'
import { dark } from '../shared/theme'
import { press } from '../shared/press'
import { stepTools } from '../editors/toolNavigation'
import { palette, type Tool, type Shape, type ImageShape, type Point, useShapes } from './model'
import { useCanvasImages } from './useCanvasImages'
import CanvasImage from './CanvasImage.vue'
import { useViewport } from './useViewport'
import { useGestures } from './useGestures'
import { useSelectionTools } from './useSelectionTools'
import Palette from './Palette.vue'
import Drawing from './Drawing.vue'
import ResizeHandles from './ResizeHandles.vue'
import ColorPicker from './ColorPicker.vue'
import './canvas.css'
const { id, room } = defineProps<{ room: Room; id: number }>()
const host = ref<HTMLElement>(),
  stage = ref<{ getNode: () => Konva.Stage }>()
const painted = ref(false)
const selected = ref<string[]>([]),
  tool = ref<Tool>(archived.value ? 'hand' : 'pointer'),
  fill = ref(palette[0])
const input = ref<HTMLTextAreaElement>(),
  editing = ref(''),
  composing = ref(false)
const model = useShapes(room.doc),
  viewport = useViewport(host)
const { size, scale, offset, zoom, wheel, center } = viewport
const compact = computed(() => size.width < 660 || (size.width > 740 && size.height < 550))
const resizing = shallowRef<Shape>()
const { shapes, canUndo, canRedo } = model
const { peers } = room
const { down, move, up, ghost, box, erasing, cursor, leave, cancel } = useGestures(
  room,
  viewport,
  model,
  tool,
  selected,
  fill,
  hit,
  startEdit,
)
const visible = computed(() =>
  shapes.value
    .map((s) => {
      const cut = erasing.value?.get(s.id)
      if (cut) return cut.preview
      if (resizing.value?.id === s.id) return resizing.value
      if (ghost.value?.id === s.id) return ghost.value
      const at = peers.value.find((p) => p.drag?.id === s.id)?.drag
      return at ? { ...s, at } : s
    })
    .filter((s): s is Shape => !!s),
)
const pickedIds = computed(() => new Set(selected.value))
const chosen = computed(() => visible.value.filter((s) => pickedIds.value.has(s.id)))
const { context, placement } = useSelectionTools(viewport, chosen, visible)
const single = computed(() => (chosen.value.length === 1 ? chosen.value[0] : undefined))
const images = computed(() => visible.value.filter((s): s is ImageShape => s.kind === 'image'))
const imageViews = ref<InstanceType<typeof CanvasImage>[]>([])
const failedImage = computed(() => {
  const s = single.value
  if (s?.kind === 'image') return imageViews.value.find((v) => v.id === s.id && v.state === 'failed')
})
const drawings = computed(() => visible.value.filter((s) => s.kind !== 'image'))
const transform = computed(
  () => 'translate(' + offset.value.x + 'px,' + offset.value.y + 'px) scale(' + scale.value + ')',
)
function selectImage(id: string) {
  if (archived.value) return
  tool.value = 'pointer'
  selected.value = [id]
}
const { chooseImage, previewImage, newerImage, updateImage } = useCanvasImages(viewport, model, (id) => {
  selectImage(id)
  host.value?.focus({ preventScroll: true })
})
const newVersion = computed(() =>
  single.value?.kind === 'image' ? newerImage(single.value) : undefined,
)
// Shared images live behind the ink layer so members can annotate them.
// Hit-test in the same order, including transforms and overlapping images.
function hit(pos: Point) {
  const drawing = stage.value?.getNode().getIntersection(pos)?.getParent()?.name()
  if (drawing) return drawing
  const { x, y } = viewport.world(pos)
  return images.value.findLast(
    (s) => x >= s.at.x && x <= s.at.x + s.w && y >= s.at.y && y <= s.at.y + s.h,
  )?.id
}
const current = computed(() => (single.value ? linked(id, single.value.id) : undefined))
const sources = computed<Selection[]>(() =>
  chosen.value
    .filter((s) => editable(s) && s.text.trim())
    .sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x)
    .map((s) => ({ resource: id, source: s.id, text: s.text })),
)
const preparing = ref(false)
const { handwriting, busy: chatBusy, dropInk, config, canChat } = useChat()
const canRecognize = computed(() => canChat.value && config.value?.models.some((m) => m.vision))
const pens = computed(() => chosen.value.filter((s) => s.kind === 'pen'))
const selectedPens = computed(() => pens.value.map((s) => s.id))
const penBounds = computed(() => {
  if (!pens.value.length || tool.value !== 'pointer' || ghost.value || box.value) return
  const margin = 8 / scale.value
  const x = Math.min(...pens.value.map((s) => s.at.x)) - margin
  const y = Math.min(...pens.value.map((s) => s.at.y)) - margin
  return {
    x,
    y,
    width: Math.max(...pens.value.map((s) => s.at.x + s.w)) + margin - x,
    height: Math.max(...pens.value.map((s) => s.at.y + s.h)) + margin - y,
    stroke: dark.value ? '#c1c5d0' : '#767c88',
    strokeWidth: 1,
    strokeScaleEnabled: false,
    dash: [4 / scale.value, 4 / scale.value],
    cornerRadius: 6 / scale.value,
    listening: false,
  }
})
const index = computed(() => inkIndex(shapes.value))
const inkBoard: CanvasInk = {
  id,
  async waitForSync() {
    if (erasing.value) throw Error(tr('请先完成擦除'))
    await room.waitForSync()
    if (!host.value || erasing.value) throw Error(tr('白板已切换或正在擦除，请重试'))
  },
  hasInk: () => shapes.value.some((s) => s.kind === 'pen'),
  contains: (key) => index.value.lookup.has(key),
  matches: (ref) => index.value.matches(ref),
  async preview(ids) {
    await inkBoard.waitForSync()
    const strokes = ids ?? shapes.value.filter((s) => s.kind === 'pen').map((s) => s.id)
    if (!strokes.length) throw Error(tr('暂无手写笔迹'))
    if (strokes.length > 2048) throw Error(tr('笔迹过多，请分区识别'))
    return handwriting.preview({ resource: id, strokes })
  },
  async place(result, text) {
    await inkBoard.waitForSync()
    if (!inkBoard.contains(result.key)) {
      const pens = await checkedInk(result, () => index.value.lookup)
      if (!host.value || handwriting.active.value !== inkBoard) throw Error(tr('白板已切换'))
      if (!inkBoard.contains(result.key))
        model.add(transcriptShape(result.key, text, pens, shapes.value))
    }
    const item = shapes.value.find((s) => s.id === result.key)
    if (!item) throw Error(tr('未找到文字，请重试'))
    tool.value = 'pointer'
    selected.value = [result.key]
    priorPanel = undefined
    if (panel.value && matchMedia('(max-width: 1023px)').matches) closePanel()
    await nextTick()
    requestAnimationFrame(() => {
      if (!host.value) return
      zoom(Math.min(1.25, Math.max(scale.value, 0.9), (size.width - 64) / item.w))
      center({
        x: item.at.x + item.w / 2,
        y: item.at.y + Math.min(item.h / 2, Math.max(20, (size.height / 2 - 104) / scale.value)),
      })
    })
  },
}
// Drop the preview as soon as the local board or a collaborator changes
// its strokes. The API independently checks every send including retries.
watch([index, handwriting.ink, painted], async ([current, preview, ready], _, cleanup) => {
  if (!ready || preview?.resource !== id) return
  let expired = false
  cleanup(() => {
    expired = true
  })
  if (!(await current.matches(preview))) {
    if (expired || handwriting.ink.value !== preview) return
    dropInk()
    say(tr('原笔迹已变更，已移除预览'))
  }
})
watch(painted, (ready) => {
  if (ready && !archived.value) handwriting.active.value = inkBoard
})
onBeforeUnmount(() => {
  if (handwriting.active.value === inkBoard) handwriting.active.value = undefined
})
async function recognize() {
  if (preparing.value || chatBusy.value || !selectedPens.value.length) return
  const strokes = selectedPens.value
  preparing.value = true
  await attempt(async () => {
    const preview = await inkBoard.preview(strokes)
    if (!host.value || chatBusy.value) return
    if (strokes.join() !== selectedPens.value.join()) throw Error(tr('选区已变化，请重新选择'))
    ask([preview])
  })
  preparing.value = false
}
async function askAboutSelection() {
  if (preparing.value || !sources.value.length) return
  const picked = sources.value
  preparing.value = true
  await attempt(async () => {
    await room.waitForSync()
    if (!host.value) return
    if (
      picked.length !== sources.value.length ||
      picked.some((s, i) => {
        const current = sources.value[i]
        return s.source !== current.source || s.text !== current.text
      })
    ) {
      say(tr('选区已变化，请重新选择'))
      return
    }
    ask(picked)
  })
  preparing.value = false
}
function setColor(c: string) {
  if (single.value) model.set(single.value.id, 'fill', c)
  fill.value = c
}
function openLinked(shape: Shape, task: number) {
  selected.value = [shape.id]
  openTask(task)
}
const editable = (s: Shape) => !['pen', 'arrow', 'image'].includes(s.kind)
const linkedShapes = computed(() =>
  visible.value.flatMap((s) => {
    const task = linked(id, s.id)
    return task ? [{ s, task }] : []
  }),
)
const withBadge = computed(() => new Set(linkedShapes.value.map(({ s }) => s.id)))
const camera = () => ({
  scale: scale.value,
  center: viewport.world({ x: size.width / 2, y: size.height / 2 }),
})
let priorEdit: ReturnType<typeof camera> | undefined
let priorPanel: ReturnType<typeof camera> | undefined
function restoreCamera(saved: ReturnType<typeof camera>) {
  scale.value = saved.scale
  center(saved.center)
}
watch(panel, (next, old) => {
  if (next && !old) priorPanel = camera()
  if (!next && priorPanel) {
    restoreCamera(priorPanel)
    priorPanel = undefined
  }
})
function interact() {
  if (panel.value) priorPanel = undefined
}
function revealInput() {
  const s = single.value
  if (!s || !editing.value || !host.value) return
  // Some mobile keyboards only resize the visual viewport, leaving the canvas
  // at its full page height. Keep the editor in the unobscured part of it.
  const port = window.visualViewport
  const rect = host.value.getBoundingClientRect()
  const top = port ? Math.max(0, port.offsetTop - rect.top) : 0
  const bottom = port ? Math.min(size.height, port.offsetTop + port.height - rect.top) : size.height
  if (bottom - top < 64) return
  const x = s.at.x * scale.value + offset.value.x
  const y = s.at.y * scale.value + offset.value.y
  if (
    size.width > 740 &&
    x >= 80 &&
    y >= top + 12 &&
    x + s.w * scale.value < size.width - 12 &&
    y + s.h * scale.value < bottom - 72
  )
    return
  const ratio = Math.min((size.width - 40) / s.w, (bottom - top - 40) / s.h)
  priorEdit ??= camera()
  zoom(Math.min(ratio, Math.max(1, priorEdit.scale)))
  const shift = (size.height - bottom - top) / (2 * scale.value)
  center({ x: s.at.x + s.w / 2, y: s.at.y + s.h / 2 + shift })
}
watch(() => [size.width, size.height], revealInput)
watch(editing, (id, _, cleanup) => {
  const viewport = window.visualViewport
  if (!id || !viewport) return
  viewport.addEventListener('resize', revealInput)
  viewport.addEventListener('scroll', revealInput)
  cleanup(() => {
    viewport.removeEventListener('resize', revealInput)
    viewport.removeEventListener('scroll', revealInput)
  })
})
function startEdit(s: Shape) {
  if (archived.value) return
  if (s.kind === 'image') return failedImage.value ? failedImage.value.retry() : previewImage(s)
  if (!editable(s)) return
  editing.value = s.id
  nextTick(() => {
    revealInput()
    input.value?.focus({ preventScroll: true })
    input.value?.select()
  })
}
function stopEdit() {
  composing.value = false
  editing.value = ''
  if (priorEdit) {
    restoreCamera(priorEdit)
    priorEdit = undefined
  }
}
function finishComposition() {
  composing.value = false
  changeText()
}
function changeText() {
  if (!input.value || !editing.value || composing.value) return
  const field = input.value
  const height = field.scrollHeight
  model.edit(editing.value, field.value, height)
  if (height > field.clientHeight && single.value?.kind === 'text') nextTick(revealInput)
}
function finishEdit(e: KeyboardEvent) {
  if (composing.value || e.isComposing) return
  e.preventDefault()
  stopEdit()
  nextTick(() => host.value?.focus({ preventScroll: true }))
}
function copy(s: Shape) {
  const id = randomUUID()
  model.add({ ...s, id, at: { x: s.at.x + 32, y: s.at.y + 32 } })
  selected.value = [id]
}
function remove() {
  model.remove(selected.value)
  selected.value = []
}
function key(e: KeyboardEvent) {
  if (archived.value) return
  if (e.isComposing) return
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    remove()
  }
  if (e.key === 'Enter' && single.value) startEdit(single.value)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    if (e.shiftKey) model.redo()
    else model.undo()
  }
  if (single.value && e.key.startsWith('Arrow')) {
    e.preventDefault()
    const { at, id } = single.value
    model.set(id, 'at', {
      x: at.x + (e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0),
      y: at.y + (e.key === 'ArrowUp' ? -10 : e.key === 'ArrowDown' ? 10 : 0),
    })
  }
}
function toolKey(e: KeyboardEvent) {
  if (archived.value) return
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
  if ((e.target as Element).closest('textarea, input, [contenteditable=true], [popover]')) return
  const key = e.key.toLowerCase()
  if (key !== 'e' && key !== 'p' && key !== 'v' && key !== 'escape') return
  if (key === 'escape' && !selected.value.length && tool.value === 'pointer' && !erasing.value) return
  e.preventDefault()
  e.stopPropagation()
  cancel()
  tool.value = key === 'e' ? 'eraser' : key === 'p' ? 'pen' : 'pointer'
  if (tool.value !== 'pen') selected.value = []
  host.value?.focus({ preventScroll: true })
}
function jump() {
  if (locate.value?.resource !== id) return
  const shape = shapes.value.find((s) => s.id === locate.value?.source)
  locate.value = undefined
  if (!shape) {
    say(tr('来源已移除'))
    return
  }
  const same = selected.value.length === 1 && selected.value[0] === shape.id
  selected.value = [shape.id]
  host.value?.focus({ preventScroll: true })
  if (same || (priorPanel && priorPanel.scale === scale.value)) {
    const x = (shape.at.x + shape.w / 2) * scale.value + offset.value.x
    const y = (shape.at.y + shape.h / 2) * scale.value + offset.value.y
    if (x > 0 && x < size.width && y > 0 && y < size.height) return
  }
  priorPanel = undefined
  requestAnimationFrame(() => center({ x: shape.at.x + shape.w / 2, y: shape.at.y + shape.h / 2 }))
}
function fit() {
  if (!shapes.value.length) {
    offset.value = { x: 0, y: 0 }
    scale.value = 1
    return
  }
  const list = shapes.value
  const x = Math.min(...list.map((s) => s.at.x)),
    y = Math.min(...list.map((s) => s.at.y))
  const w = Math.max(...list.map((s) => s.at.x + s.w)) - x,
    h = Math.max(...list.map((s) => s.at.y + s.h)) - y
  const side = size.width > 740 ? 160 : 40
  zoom(Math.min(1, (size.width - side) / w, (size.height - 200) / h))
  center({ x: x + w / 2, y: y + h / 2 })
}
function keepVisible(previousWidth: number) {
  const gutter = size.width > 740 ? 80 : 16
  const available = size.width - gutter - 16
  const scaleBefore = scale.value
  const dx = offset.value.x + (previousWidth - size.width) / 2
  const before = visible.value.filter(
    (s) =>
      s.at.x * scaleBefore + dx >= 0 &&
      (s.at.x + s.w) * scaleBefore + dx <= previousWidth &&
      (s.at.y + s.h) * scaleBefore + offset.value.y > 0 &&
      s.at.y * scaleBefore + offset.value.y < size.height,
  )
  const targets = priorPanel && before.length ? before : chosen.value
  if (!targets.length || available <= 0) return
  const min = Math.min(...targets.map((s) => s.at.x))
  const max = Math.max(...targets.map((s) => s.at.x + s.w))
  if ((priorPanel || targets.some((s) => s.kind === 'image')) && (max - min) * scale.value > available)
    zoom(available / (max - min))
  const left = gutter - min * scale.value
  const right = size.width - 16 - max * scale.value
  offset.value = {
    ...offset.value,
    x: left > right ? (left + right) / 2 : Math.max(left, Math.min(offset.value.x, right)),
  }
}
const storage = 'orbit-canvas:' + user.value.id + ':' + board.value!.project.id + ':' + id
const prior = JSON.parse(localStorage.getItem(storage) || 'null')
function remember() {
  if (size.width <= 1) return
  localStorage.setItem(
    storage,
    JSON.stringify({ ...(priorEdit ?? priorPanel ?? camera()), selected: selected.value }),
  )
}
window.addEventListener('pagehide', remember)
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', remember)
  remember()
})
watch(locate, jump)
watch(
  () => size.width,
  (w, old) => {
    if (old === 1 && w > 1) {
      if (locate.value?.resource === id) jump()
      else if (prior) {
        restoreCamera(prior)
        selected.value =
          prior.selected?.filter((id: string) => shapes.value.some((s) => s.id === id)) ?? []
      } else fit()
      nextTick(() =>
        requestAnimationFrame(() => {
          stage.value?.getNode().draw()
          painted.value = true
        }),
      )
    } else if (w < old && !editing.value) keepVisible(old)
  },
)
watch(single, (s) => {
  if (!s) stopEdit()
})
</script>
<template>
  <div
    class="canvas-shell"
    :class="{
      typing: editing,
      compact,
      slim: size.height < 610,
      short: size.height < 380,
      eraser: tool === 'eraser' || erasing,
    }"
    @keydown="toolKey"
    @pointerdown.capture="interact"
    @wheel.capture="interact"
  >
    <div
      class="surface"
      ref="host"
      :data-ready="painted"
      tabindex="0"
      :aria-label="tr('画布')"
      :class="{ drawing: !['hand', 'pointer'].includes(tool), rubbing: !!cursor }"
      :style="{
        backgroundSize: Math.max(14, 22 * scale) + 'px ' + Math.max(14, 22 * scale) + 'px',
        backgroundPosition: offset.x + 'px ' + offset.y + 'px',
      }"
      @keydown="key"
      @wheel.prevent="!erasing && wheel($event)"
      @touchstart.prevent
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
      @lostpointercapture="up"
      @pointerleave="leave"
    >
      <div v-if="images.length" class="image-plane" :style="{ transform }">
        <CanvasImage
          v-for="s in images"
          ref="imageViews"
          :key="s.id"
          :shape="s"
          :scale="scale"
          :selected="pickedIds.has(s.id)"
          @select="selectImage(s.id)"
        />
      </div>
      <VStage ref="stage" :config="{ ...size, x: offset.x, y: offset.y, scaleX: scale, scaleY: scale }">
        <VLayer>
          <Drawing
            v-for="s in drawings"
            :key="s.id"
            :s="s"
            :selected="s.kind !== 'pen' && pickedIds.has(s.id)"
            :editing="editing === s.id"
            :linked="withBadge.has(s.id)"
            :dark="dark"
          />
          <Drawing
            v-if="ghost && !shapes.some((s) => s.id === ghost!.id)"
            :s="ghost"
            :selected="false"
            :editing="false"
            :dark="dark"
          />
          <VRect v-if="penBounds" :config="penBounds" />
          <VRect
            v-if="box"
            :config="{
              ...box,
              fill: dark ? '#a8b8ff1a' : '#4b49c814',
              stroke: dark ? '#a8b8ff' : '#4b49c8',
              strokeScaleEnabled: false,
            }"
          /> </VLayer
      ></VStage>
      <div
        v-if="cursor"
        class="eraser-cursor"
        aria-hidden="true"
        :style="{
          width: cursor.radius * 2 + 'px',
          height: cursor.radius * 2 + 'px',
          transform:
            'translate(' + (cursor.x - cursor.radius) + 'px,' + (cursor.y - cursor.radius) + 'px)',
        }"
      ></div>
    </div>
    <div class="canvas-overlays">
      <div class="dom-layer" :style="{ transform }">
        <button
          v-for="{ s, task } in linkedShapes"
          :key="s.id"
          :class="['badge', 'note-link', task.state]"
          :style="{ left: s.at.x + 10 + 'px', top: s.at.y + s.h - 34 + 'px' }"
          @click="openLinked(s, task.id)"
        >
          #{{ task.num }} {{ states[task.state] }}
        </button>
        <ResizeHandles
          v-if="
            single &&
            (editable(single) || single.kind === 'image') &&
            !editing &&
            !ghost &&
            tool === 'pointer'
          "
          :shape="single"
          :scale="scale"
          @preview="resizing = $event"
          @commit="model.resize"
        />
        <textarea
          v-if="single && editing === single.id"
          :aria-label="tr('白板文字')"
          ref="input"
          maxlength="2000"
          class="note-input"
          :class="{ 'plain-text': single.kind === 'text' }"
          :style="{
            left: single.at.x + 'px',
            top: single.at.y + 'px',
            width: single.w + 'px',
            height: single.h + 'px',
            background: single.kind === 'text' ? 'var(--surface)' : single.fill,
          }"
          :value="single.text"
          @compositionstart="composing = true"
          @compositionend="finishComposition"
          @input="changeText"
          @blur="stopEdit"
          @keydown.esc.stop="finishEdit"
          @keydown.ctrl.enter="finishEdit"
          @keydown.meta.enter="finishEdit"
        ></textarea>
      </div>
      <template v-for="(peer, i) in peers" :key="i">
        <div
          v-if="peer.point"
          class="cursor"
          :style="{
            color: color(peer.user.id),
            left: peer.point.x * scale + offset.x + 'px',
            top: peer.point.y * scale + offset.y + 'px',
          }"
        >
          <svg viewBox="0 0 22 24">
            <path d="M1 1L20 14L11 15L6 23Z" fill="currentColor" stroke="white" /></svg
          ><span :style="{ background: color(peer.user.id) }">{{ peer.user.name }}</span>
        </div>
      </template>
    </div>
    <Palette
      v-if="!archived"
      v-model="tool"
      :compact="compact"
      :can-undo="canUndo"
      :can-redo="canRedo"
      @undo="model.undo"
      @redo="model.redo"
      @insert="chooseImage"
    />
    <div
      v-if="!archived && chosen.length && !editing && !ghost && !resizing && tool === 'pointer'"
      ref="context"
      class="context floating tools"
      @click.capture="press"
      @keydown="stepTools"
      :style="placement"
      role="group"
      :aria-label="tr('选区操作')"
    >
      <template v-if="single">
        <template v-if="single.kind === 'image'">
          <button
            v-if="failedImage"
            class="text"
            :title="tr('重试加载图片')"
            :aria-label="tr('重试加载图片')"
            @click="failedImage.retry()"
          >
            <RotateCw /><span>{{ tr('重试') }}</span>
          </button>
          <button
            v-else
            class="text"
            :title="tr('预览图片')"
            :aria-label="tr('预览图片')"
            @click="previewImage(single)"
          >
            <Eye /><span>{{ tr('预览') }}</span>
          </button>
          <button
            v-if="newVersion"
            class="text image-update"
            :title="tr('更新至 v') + newVersion.number"
            :aria-label="tr('更新至最新版')"
            @click="updateImage(single)"
          >
            <RefreshCw /><span>{{ tr('更新至 v') }}{{ newVersion.number }}</span>
          </button>
        </template>
        <template v-if="editable(single)">
          <ColorPicker
            v-if="single.kind !== 'text'"
            :key="single.id"
            :compact="compact"
            :value="single.fill"
            @choose="setColor"
          />
          <button
            class="icon"
            :aria-label="tr('编辑文字')"
            :title="tr('编辑文字')"
            @click="startEdit(single)"
          >
            <Pencil />
          </button>
        </template>
        <button
          class="icon"
          :title="tr('点选新位置')"
          :aria-label="tr('点选新位置')"
          @click="
            () => {
              tool = 'place'
              say(tr('点击画布指定新位置'))
            }
          "
        >
          <Move />
        </button>
        <button class="icon" :title="tr('复制')" :aria-label="tr('复制')" @click="copy(single)">
          <Copy />
        </button>
        <button
          v-if="editable(single)"
          class="text"
          :aria-label="current ? tr('查看任务') : tr('转为任务')"
          :title="current ? tr('查看任务') : tr('转为任务')"
          @click="
            current
              ? openTask(current.id)
              : (taskForm = { source: { resource: id, source: single.id, text: single.text } })
          "
        >
          <SquareCheck /><span>{{ current ? tr('查看任务') : tr('转为任务') }}</span>
        </button>
      </template>
      <span v-else>{{ tr('已选') }} {{ chosen.length }} {{ tr('项') }}</span>
      <button
        v-if="canRecognize && selectedPens.length"
        class="text"
        :disabled="preparing || chatBusy"
        :title="tr('识别笔迹')"
        :aria-label="tr('识别笔迹')"
        @click="recognize"
      >
        <ScanText /><span>{{ preparing ? tr('读取中…') : tr('识别笔迹') }}</span>
      </button>
      <button
        class="text"
        v-if="canChat && sources.length"
        :disabled="preparing"
        :title="tr('整理选区')"
        :aria-label="tr('整理选区')"
        @click="askAboutSelection"
      >
        <Sparkles /><span>{{ tr('整理选区') }}</span>
      </button>
      <button class="icon" :title="tr('删除')" :aria-label="tr('删除图形')" @click="remove">
        <Trash2 />
      </button>
    </div>
    <span
      v-if="!archived && !shapes.length && tool === 'pointer' && !ghost && !editing"
      class="canvas-shortcuts"
      aria-hidden="true"
    >
      <span class="pointer-tip"><Mouse />{{ tr('拖动空白处平移，滚轮缩放') }}</span>
      <span><kbd>V</kbd>{{ tr('选择') }}</span>
      <span><kbd>P</kbd>{{ tr('画笔') }}</span>
      <span><kbd>E</kbd>{{ tr('橡皮擦') }}</span>
    </span>
    <div
      class="zoom floating tools"
      role="group"
      :aria-label="tr('画布缩放')"
      @click.capture="press"
      @keydown="stepTools"
    >
      <button class="icon" :aria-label="tr('缩小')" :title="tr('缩小')" @click="zoom(scale / 1.25)">
        <Minus /></button
      ><button :title="tr('重置为 100%')" @click="zoom(1)">{{ Math.round(scale * 100) }}%</button
      ><button class="icon" :aria-label="tr('放大')" :title="tr('放大')" @click="zoom(scale * 1.25)">
        <Plus /></button
      ><button class="icon" :aria-label="tr('适应画布')" :title="tr('适应画布')" @click="fit">
        <Scan />
      </button>
    </div>
  </div>
</template>
