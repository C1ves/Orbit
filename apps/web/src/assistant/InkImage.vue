<script setup lang="ts">
import { tr } from '../i18n'

import { ref } from 'vue'
defineProps<{ image: string }>()
const expanded = ref(false)
</script>
<template>
  <button
    type="button"
    class="ink-image"
    :class="{ expanded }"
    :aria-label="expanded ? tr('适应窗口') : tr('放大笔迹')"
    :aria-pressed="expanded"
    @click="expanded = !expanded"
  >
    <img :src="'data:image/png;base64,' + image" :alt="tr('白板笔迹')" />
  </button>
</template>
<style scoped>
.ink-image {
  display: block;
  width: 100%;
  max-height: 34dvh;
  background: #fff;
  border-radius: var(--r3);
  box-shadow: inset 0 0 0 1px #15202c14;
  overflow: auto;
  padding: 12px;
  cursor: zoom-in;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}
.ink-image:enabled:hover {
  background: #fff;
}
.ink-image img {
  display: block;
  object-fit: contain;
  max-width: 100%;
  max-height: calc(34dvh - 24px);
  margin: auto;
}
.ink-image.expanded {
  cursor: zoom-out;
}
.expanded img {
  max-width: none;
  max-height: none;
}
:where([data-theme='dark']) .ink-image img {
  filter: invert(1) grayscale(1);
}
:where([data-theme='dark']) .ink-image,
:where([data-theme='dark']) .ink-image:enabled:hover {
  background: #000;
}
</style>
