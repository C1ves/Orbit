<script setup lang="ts">
import { color } from '@orbit/contracts'
import PersonMark from './PersonMark.vue'
import { UserRound } from '@lucide/vue'
defineProps<{ id: number | null; name: string }>()
</script>
<template>
  <span class="avatar" :title="name" :style="id ? { '--person': color(id) } : {}"
    ><PersonMark v-if="id" :id="id" /><UserRound v-else
  /></span>
</template>
<style scoped>
.avatar {
  --portrait-size: 100%;
}
</style>
