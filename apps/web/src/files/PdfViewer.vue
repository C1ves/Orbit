<script setup lang="ts">
import { tr } from '../i18n'

import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, ZoomOut, ZoomIn, Scan } from '@lucide/vue'
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist'
const props = defineProps<{ url: string; page?: number }>()
const emit = defineEmits<{ failed: []; page: [page: number] }>()
const page = ref(props.page || 1),
  total = ref(0),
  zoom = ref(1),
  loading = ref(true)
const space = ref<HTMLElement>(),
  canvas = ref<HTMLCanvasElement>()
let observer: ResizeObserver | undefined,
  doc: PDFDocumentProxy | undefined,
  load: PDFDocumentLoadingTask | undefined
let running: RenderTask | undefined,
  sequence = 0,
  closed = false,
  last = 0
function go(index: number) {
  if (!total.value) return
  page.value = Math.min(total.value, Math.max(1, Math.floor(index) || 1))
  emit('page', page.value)
}
function input(e: Event) {
  const field = e.target as HTMLInputElement
  go(Number(field.value))
  field.value = String(page.value)
}
async function draw() {
  if (closed || !doc || !space.value || !canvas.value) return
  const id = ++sequence
  const old = running
  old?.cancel()
  loading.value = true
  try {
    await old?.promise.catch(() => {})
    if (id !== sequence) return
    const pdfPage = await doc.getPage(page.value)
    if (id !== sequence) return
    const bounds = pdfPage.getViewport({ scale: 1 })
    const w = Math.max(100, space.value.clientWidth - 28)
    const h = Math.max(100, space.value.clientHeight - 28)
    const scale = Math.min(w / bounds.width, h / bounds.height) * zoom.value
    const viewport = pdfPage.getViewport({ scale })
    const ratio = Math.min(
      devicePixelRatio || 1,
      2,
      Math.sqrt(12000000 / (viewport.width * viewport.height)),
    )
    const target = canvas.value!
    target.width = Math.ceil(viewport.width * ratio)
    target.height = Math.ceil(viewport.height * ratio)
    target.style.width = viewport.width + 'px'
    target.style.height = viewport.height + 'px'
    running = pdfPage.render({ canvas: target, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
    await running.promise
    if (id !== sequence) return
    if (last !== page.value) {
      space.value!.scrollTop = 0
      last = page.value
    }
    loading.value = false
    running = undefined
    pdfPage.cleanup()
  } catch {
    if (!closed && id === sequence) emit('failed')
  }
}
watch(
  () => props.page,
  (n) => go(n || 1),
)
watch([page, zoom], draw)
onMounted(async () => {
  try {
    const [pdf, worker] = await Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ])
    if (closed) return
    pdf.GlobalWorkerOptions.workerSrc = worker.default
    load = pdf.getDocument({
      url: props.url,
      useSystemFonts: true,
      enableXfa: false,
      maxImageSize: 32000000,
    })
    doc = await load.promise
    if (closed) return
    total.value = doc.numPages
    go(props.page || 1)
    observer = new ResizeObserver(() => void draw())
    observer.observe(space.value!)
  } catch {
    if (!closed) emit('failed')
  }
})
onBeforeUnmount(() => {
  closed = true
  sequence++
  observer?.disconnect()
  running?.cancel()
  void load?.destroy().catch(() => {})
})
</script>
<template>
  <div
    ref="space"
    class="preview-viewport pdf-sheet"
    tabindex="0"
    @keydown.left.prevent="go(page - 1)"
    @keydown.right.prevent="go(page + 1)"
  >
    <canvas ref="canvas" v-show="!loading" :aria-label="tr('PDF 第 {0} 页', page)"></canvas>
    <span v-if="loading" class="preview-loader" role="status">{{ tr('正在读取 PDF…') }}</span>
  </div>
  <div class="preview-controls" :aria-label="tr('PDF 控制')">
    <button
      class="icon"
      :aria-label="tr('上一页')"
      :disabled="!total || page <= 1"
      @click="go(page - 1)"
    >
      <ChevronLeft />
    </button>
    <input
      type="number"
      min="1"
      :max="total"
      inputmode="numeric"
      :disabled="!total"
      :aria-label="tr('页码')"
      :value="page"
      @change="input"
      @keydown.enter="input"
    />
    <span>/ {{ total || '…' }}</span>
    <button class="icon" :aria-label="tr('下一页')" :disabled="page >= total" @click="go(page + 1)">
      <ChevronRight />
    </button>
    <button class="icon" :aria-label="tr('缩小')" :disabled="zoom <= 0.5" @click="zoom -= 0.25">
      <ZoomOut />
    </button>
    <button class="icon" :aria-label="tr('适应窗口')" :title="tr('适应窗口')" @click="zoom = 1">
      <Scan />
    </button>
    <button class="icon" :aria-label="tr('放大')" :disabled="zoom >= 5" @click="zoom += 0.25">
      <ZoomIn />
    </button>
  </div>
</template>
<style scoped>
.pdf-sheet canvas {
  background: white;
  box-shadow: var(--card-shadow);
  flex: none;
}
.preview-controls input {
  appearance: textfield;
  min-height: 32px;
  text-align: center;
  padding: 2px;
  font-size: var(--body);
  width: 52px;
  font-variant-numeric: tabular-nums;
  background: var(--surface);
}
.preview-controls input::-webkit-inner-spin-button {
  display: none;
}
</style>
