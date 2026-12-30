<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref, watch } from 'vue'
import { ImageOff, LoaderCircle, Trash2 } from '@lucide/vue'
import { useLibrary } from '../files/library'
import { attempt } from '../shared/feedback'
import type { ImageShape } from './model'
const props = defineProps<{ shape: ImageShape; selected: boolean; scale: number }>()
const emit = defineEmits<{ select: [] }>()
const lib = useLibrary()
const row = computed(() => lib.entry(props.shape.file))
const src = computed(() =>
  row.value?.kind === 'image' && !row.value.trashed
    ? lib.content(props.shape.file, props.shape.version)
    : '',
)
const pending = ref(true),
  failed = ref(false)
watch(src, () => {
  pending.value = true
  failed.value = false
})
const state = computed(() => {
  if (!lib.ready.value) return lib.error.value ? 'failed' : 'loading'
  if (row.value?.trashed) return 'trashed'
  if (!src.value) return 'missing'
  return failed.value ? 'failed' : pending.value ? 'loading' : 'ready'
})
const messages = {
  ready: '',
  get loading() {
    return tr('正在加载图片')
  },
  get trashed() {
    return tr('文件已移至回收站')
  },
  get missing() {
    return tr('文件已删除或不可访问')
  },
  get failed() {
    return tr('图片加载失败')
  },
}
function retry() {
  if (!src.value) return void attempt(lib.refresh)
  pending.value = true
  failed.value = false
}
defineExpose({ id: props.shape.id, state, retry })
</script>
<template>
  <div
    class="canvas-image"
    role="img"
    tabindex="0"
    :class="{ selected, unavailable: state !== 'ready' }"
    :data-file="shape.file"
    :data-version="shape.version"
    :data-state="state"
    :aria-label="[row?.name, messages[state]].filter(Boolean).join(' · ')"
    :style="{
      left: shape.at.x + 'px',
      top: shape.at.y + 'px',
      width: shape.w + 'px',
      height: shape.h + 'px',
      '--inverse': 1 / scale,
    }"
    @focus="emit('select')"
  >
    <img
      v-if="src && !failed"
      :key="src"
      :src="src"
      alt=""
      draggable="false"
      loading="lazy"
      decoding="async"
      @load="pending = false"
      @error="failed = true"
    />
    <div v-if="state !== 'ready'" class="image-status">
      <LoaderCircle v-if="state === 'loading'" class="spinner" />
      <Trash2 v-else-if="state === 'trashed'" />
      <ImageOff v-else />
      <span>{{ messages[state] }}</span>
    </div>
  </div>
</template>
<style scoped>
.canvas-image {
  position: absolute;
  border-radius: 4px;
  container-type: size;
  overflow: hidden;
  pointer-events: none;
  box-shadow: var(--card-shadow);
  user-select: none;
}
.canvas-image.selected,
.canvas-image:focus-visible {
  outline: calc(1.5px * var(--inverse)) solid var(--accent);
  outline-offset: calc(1px * var(--inverse));
}
.canvas-image img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.canvas-image.unavailable {
  background: var(--sidebar);
  border: 1px solid var(--control);
}
.image-status {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: var(--s2);
  padding: var(--s2);
  color: var(--sub);
  font-size: clamp(var(--caption), calc(var(--body) * var(--inverse)), 24px);
  text-align: center;
}
@container (width<128px) or (height<68px) {
  .image-status span {
    display: none;
  }
}
</style>
