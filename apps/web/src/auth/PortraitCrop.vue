<script setup lang="ts">
import { tr } from '../i18n'

import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { Minus, Plus, RotateCcw } from '@lucide/vue'
import Dialog from '../shared/Dialog.vue'
const props = defineProps<{ file: File }>()
const emit = defineEmits<{ close: []; apply: [value: string] }>()
const photo = new Image(),
  dismiss = ref<HTMLButtonElement>(),
  canvas = ref<HTMLCanvasElement>()
const ready = ref(false),
  error = ref(''),
  zoom = ref(1),
  x = ref(0),
  y = ref(0)
const url = URL.createObjectURL(props.file)
const percent = computed(() => Math.round(zoom.value * 100) + '%')
const changed = computed(() => zoom.value !== 1 || x.value !== 0 || y.value !== 0)
function reset() {
  x.value = y.value = 0
  zoom.value = 1
  draw()
}
function stepZoom(step: number) {
  zoom.value = Math.min(400, Math.max(100, Math.round(zoom.value * 100) + step)) / 100
}
const frame = computed(() => {
  const scale = (zoom.value * 256) / Math.min(photo.naturalHeight, photo.naturalWidth)
  return { w: photo.naturalWidth * scale, h: photo.naturalHeight * scale }
})
function draw() {
  if (!ready.value || !canvas.value) return
  const { w, h } = frame.value
  const bound = (v: number, s: number) => Math.min((s - 256) / 2, Math.max(v, (256 - s) / 2))
  x.value = bound(x.value, w)
  y.value = bound(y.value, h)
  const context = canvas.value.getContext('2d')!
  context.clearRect(0, 0, 256, 256)
  context.imageSmoothingQuality = 'high'
  context.drawImage(photo, 128 - w / 2 + x.value, 128 - h / 2 + y.value, w, h)
}
watch(zoom, (next, previous) => {
  x.value *= next / previous
  y.value *= next / previous
  draw()
})
let drag: { id: number; x: number; y: number } | undefined
function start(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || !ready.value) return
  canvas.value!.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY }
}
function move(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  const ratio = 256 / canvas.value!.clientWidth
  x.value += (event.clientX - drag.x) * ratio
  y.value += (event.clientY - drag.y) * ratio
  drag.x = event.clientX
  drag.y = event.clientY
  draw()
}
function nudge(event: KeyboardEvent) {
  if (!ready.value || !event.key.startsWith('Arrow')) return
  event.preventDefault()
  const step = event.shiftKey ? 16 : 4
  if (event.key === 'ArrowRight') x.value += step
  if (event.key === 'ArrowLeft') x.value -= step
  if (event.key === 'ArrowDown') y.value += step
  if (event.key === 'ArrowUp') y.value -= step
  draw()
}
function apply() {
  if (ready.value) emit('apply', canvas.value!.toDataURL('image/png'))
}
watch(error, () => dismiss.value?.focus(), { flush: 'post' })
onMounted(async () => {
  try {
    photo.src = url
    await photo.decode()
    if (!canvas.value) return
    if (
      !photo.naturalWidth ||
      !photo.naturalHeight ||
      photo.naturalWidth * photo.naturalHeight > 48000000
    ) {
      error.value = tr('请选择不超过 4800 万像素的图片')
      return
    }
    ready.value = true
    draw()
  } catch {
    error.value = tr('无法读取这张图片，请更换图片')
  }
})
onBeforeUnmount(() => URL.revokeObjectURL(url))
</script>
<template>
  <Dialog class="portrait-crop" :title="tr('调整头像')" @close="emit('close')">
    <div class="crop">
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <canvas
        v-show="!error"
        ref="canvas"
        width="256"
        height="256"
        tabindex="0"
        autofocus
        :aria-label="tr('头像裁剪，拖动或按方向键移动')"
        @pointerdown="start"
        @pointermove="move"
        @lostpointercapture="drag = undefined"
        @keydown="nudge"
      />
      <p v-if="!error" class="hint">
        {{ ready ? tr('拖动图片或用方向键调整位置') : tr('正在读取图片…') }}
      </p>
      <div class="row zoom" v-if="ready">
        <button
          class="icon"
          type="button"
          :aria-label="tr('缩小')"
          :disabled="zoom <= 1"
          @click="stepZoom(-20)"
        >
          <Minus />
        </button>
        <input
          :aria-label="tr('头像缩放')"
          :aria-valuetext="percent"
          type="range"
          min="1"
          max="4"
          step=".01"
          v-model.number="zoom"
        />
        <button
          class="icon"
          type="button"
          :aria-label="tr('放大')"
          :disabled="zoom >= 4"
          @click="stepZoom(20)"
        >
          <Plus />
        </button>
        <output aria-hidden="true">{{ percent }}</output>
      </div>
    </div>
    <footer>
      <button v-if="ready" type="button" class="reset" :disabled="!changed" @click="reset">
        <RotateCcw />{{ tr('重置') }}
      </button>
      <button type="button" ref="dismiss" @click="emit('close')">
        {{ error ? tr('关闭') : tr('取消') }}
      </button>
      <button v-if="!error" type="button" :disabled="!ready" class="primary" @click="apply">
        {{ tr('使用头像') }}
      </button>
    </footer>
  </Dialog>
</template>
<style scoped>
.portrait-crop {
  --edge: var(--s6);
  max-height: none;
  overflow: hidden;
  background: var(--surface);
}
.portrait-crop::backdrop {
  background: rgb(16 24 42 / 30%);
  backdrop-filter: blur(3px);
}
.portrait-crop :deep(.modal) {
  padding: 0;
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--s6) - 2px);
}
.portrait-crop :deep(.modal > header) {
  margin: 0;
  padding: var(--s3) var(--s4) var(--s3) var(--edge);
  border-bottom: 1px solid var(--line);
}
.portrait-crop :deep(h2) {
  font-size: var(--reading);
  font-weight: var(--strong);
}
.crop {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: center;
  gap: var(--s3);
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: color-mix(in srgb, var(--canvas) 72%, var(--surface));
  padding: var(--s8) var(--edge) var(--s4);
}
.crop .error {
  margin: 0 0 var(--s4);
}
canvas {
  width: min(256px, calc(100% - var(--s5)), 40dvh);
  height: auto;
  aspect-ratio: 1;
  cursor: grab;
  border-radius: 50%;
  background: var(--canvas);
  touch-action: none;
  box-shadow:
    0 0 0 4px var(--surface),
    0 0 0 5px var(--line),
    0 3px 12px 2px color-mix(in srgb, var(--ink) 12%, transparent);
}
canvas:focus-visible {
  outline-offset: 5px;
}
canvas:active {
  cursor: grabbing;
}
.hint {
  font-size: var(--caption);
  color: var(--sub);
  margin-top: var(--s2);
}
.zoom {
  width: min(100%, 352px);
  gap: var(--s1);
}
.zoom input {
  min-width: 0;
  padding: 0;
  height: 32px;
  margin: 0;
  accent-color: var(--action);
  cursor: pointer;
}
.zoom input:focus-visible {
  outline: 2px solid var(--focus-ink);
  outline-offset: 1px;
}
.zoom output {
  color: var(--muted-ink);
  font-variant-numeric: tabular-nums;
  font-size: var(--caption);
  text-align: right;
  min-width: 3.25em;
}
.portrait-crop footer {
  margin: 0;
  padding: var(--s4) var(--edge);
  border-top: 1px solid var(--line);
  align-items: center;
  flex-wrap: wrap;
}
.reset {
  color: var(--muted-ink);
  padding-inline: var(--s2);
  margin-inline: calc(-1 * var(--s2)) auto;
}
.reset svg {
  width: 16px;
}
@media (max-width: 510px), (max-height: 495px) {
  .portrait-crop {
    --edge: var(--s4);
  }
  .portrait-crop :deep(.modal > header),
  .portrait-crop footer {
    padding-block: var(--s2);
    gap: var(--s1);
  }
  .portrait-crop :deep(.modal > header) {
    padding-inline-end: var(--s2);
  }
  .portrait-crop footer button {
    padding-inline: var(--s2);
  }
  .reset {
    gap: var(--s1);
  }
  .crop {
    padding-block: var(--s6) var(--s3);
    gap: var(--s2);
  }
}
</style>
