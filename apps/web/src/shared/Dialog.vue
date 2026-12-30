<script setup lang="ts">
import { tr } from '../i18n'

import { ref, onMounted, onBeforeUnmount } from 'vue'
import { X } from '@lucide/vue'
import { reducedMotion } from './display'
defineProps<{ title: string }>()
defineEmits<{ close: [] }>()
const el = ref<HTMLDialogElement>()
onMounted(() => {
  const dialog = el.value!
  const source = document.activeElement
  if (!reducedMotion.value && source instanceof HTMLButtonElement) {
    // A hint of the trigger's direction, even for a dialog opened inside a
    // dialog. Keep the center of mass close to its final resting position.
    const { x, y, width, height } = source.getBoundingClientRect()
    const horizontal = x + width / 2 < innerWidth / 2 ? '35%' : '65%'
    const vertical = y + height / 2 < innerHeight / 2 ? '30%' : '70%'
    dialog.style.setProperty('--dialog-origin', horizontal + ' ' + vertical)
  }
  dialog.showModal()
})
onBeforeUnmount(() => el.value?.close())
</script>
<template>
  <dialog ref="el" :aria-label="title" @cancel.prevent="$emit('close')" @click.self="$emit('close')">
    <section class="modal">
      <header class="row">
        <h2>{{ title }}</h2>
        <button type="button" class="icon push" :aria-label="tr('关闭窗口')" @click="$emit('close')">
          <X />
        </button>
      </header>
      <slot />
    </section>
  </dialog>
</template>
