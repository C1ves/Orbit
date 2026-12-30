<script lang="ts">
const initials = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
</script>
<script setup lang="ts">
import { computed, ref } from 'vue'
import { color, type Person } from '@orbit/contracts'
import { me } from '../auth/session'
import { person } from '../projects/data'
const props = defineProps<{ id: number; record?: Person; preview?: string | null }>()
const failed = ref('')
const profile = computed(() => {
  const viewer = me.value?.user
  if (!viewer) return
  return props.record || (viewer.id === props.id ? viewer : person(props.id))
})
const url = computed(() => {
  if (props.preview !== undefined) return props.preview
  const viewer = me.value?.user
  if (!viewer || !profile.value?.hasAvatar) return
  return '/api/profiles/' + props.id + '/avatar?v=' + profile.value.profileVersion + '&user=' + viewer.id
})
// Draw from the name already visible to this viewer. A missing member record
// keeps the neutral silhouette, without a lookup or an extra profile request.
const initial = computed(() => {
  const user = profile.value
  if (!user || user.id !== props.id) return
  for (const { segment } of initials.segment(user.nickname || user.name)) {
    if (/[\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(segment))
      return segment.replace(/^[a-z]/, (c) => c.toUpperCase())
  }
})
</script>
<template>
  <img
    v-if="url && failed !== url"
    class="person-mark"
    alt=""
    :src="url"
    draggable="false"
    @error="failed = ($event.target as HTMLImageElement).getAttribute('src') || ''"
  />
  <span
    v-else-if="initial"
    class="person-mark initial"
    aria-hidden="true"
    :data-initial="initial"
    :style="{ '--person': color(id) }"
  />
  <svg
    v-else
    class="person-mark"
    viewBox="0 0 24 24"
    aria-hidden="true"
    :style="{ '--person': color(id) }"
  >
    <circle cx="12" cy="12" r="12" fill="var(--portrait-bg)" />
    <circle cx="12" cy="9.1" r="4" fill="currentColor" />
    <path
      d="M3.4 20.36C4.9 16.52 8.1 14.6 12 14.6s7.1 1.92 8.6 5.76a12 12 0 0 1-17.2 0"
      fill="currentColor"
    />
  </svg>
</template>
<style scoped>
.person-mark {
  --portrait-bg: color-mix(in srgb, var(--person) 18%, var(--surface));
  color: color-mix(in srgb, var(--person) 82%, var(--ink));
  width: var(--portrait-size, 20px);
  height: var(--portrait-size, 20px);
  flex: none;
  border-radius: 50%;
}
.person-mark.initial {
  container-type: size;
  display: inline-grid;
  place-items: center;
  overflow: hidden;
  background: var(--portrait-bg);
  user-select: none;
}
.person-mark.initial::before {
  content: attr(data-initial);
  font-size: max(10px, 52cqi);
  font-weight: var(--strong);
  line-height: 1;
  letter-spacing: normal;
}
:where([data-theme='dark']) .person-mark {
  --portrait-bg: color-mix(in srgb, var(--person) 28%, var(--surface));
  color: color-mix(in srgb, var(--person) 62%, white);
}
</style>
