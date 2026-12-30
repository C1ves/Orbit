<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ name: string }>()
const tail = computed(() => {
  const match =
    /(?:v\d{1,4}|\(\d{1,3}\)|（\d{1,3}）)?(?:\.tar)?\.(?:[a-z0-9_+-]{1,8}|[^.\s]{1,4})$/iu.exec(
      props.name,
    )
  return match && match.index > 0 ? match[0] : ''
})
</script>

<template>
  <span class="file-name" :title="name" :data-tail="tail || undefined">
    <bdi
      >{{ name.slice(0, name.length - tail.length) }}<span v-if="tail">{{ tail }}</span></bdi
    >
  </span>
</template>

<style scoped>
.file-name {
  display: flex;
  min-width: 0;
  max-width: 100%;
  white-space: nowrap;
}
.file-name bdi,
.file-name[data-tail]::after {
  overflow: hidden;
  text-overflow: ellipsis;
}
/* Keep the text in one inline run so clipboard text never gains a line break
   before the extension. Only the visible suffix sits outside the ellipsis. */
.file-name bdi span {
  font-size: 0;
  line-height: 0;
  letter-spacing: 0;
}
.file-name[data-tail]::after {
  content: attr(data-tail);
  content: attr(data-tail) / '';
  direction: ltr;
  flex: none;
  max-width: min(100%, max(55%, 6em));
}
</style>
