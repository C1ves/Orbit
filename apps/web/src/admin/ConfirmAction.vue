<script setup lang="ts">
import { tr } from '../i18n'

import Dialog from '../shared/Dialog.vue'
defineProps<{ title: string; action: string }>()
defineEmits<{ close: []; confirm: [] }>()
</script>
<template>
  <Dialog :title="title" @close="$emit('close')">
    <p><slot /></p>
    <footer class="row">
      <button class="push" @click="$emit('close')">{{ tr('取消') }}</button>
      <button class="primary" @click="$emit('confirm')">{{ action }}</button>
    </footer>
  </Dialog>
</template>
