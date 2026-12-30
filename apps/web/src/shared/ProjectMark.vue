<script setup lang="ts">
import { computed } from 'vue'
import type { Project } from '@orbit/contracts'

const props = defineProps<{ project: Pick<Project, 'publicId'>; cover?: boolean }>()

// A rename or list reorder must not change the project's silhouette or palette.
const mark = computed(() => {
  let seed = 0
  for (const c of props.project.publicId) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
  return { hue: seed % 360, shape: seed % 7, tilt: (seed % 2 ? 1 : -1) * (16 + (seed % 13) * 2) }
})
</script>

<template>
  <svg
    class="project-mark"
    viewBox="-20 -20 40 40"
    aria-hidden="true"
    fill="currentColor"
    :style="{ '--project-hue': mark.hue }"
  >
    <!-- Wide project covers reveal the orbits beyond the square viewBox. -->
    <g v-if="cover" class="tracks" :transform="'rotate(' + mark.tilt / 2 + ')'">
      <ellipse rx="43" ry="15" />
      <ellipse rx="65" ry="24" />
      <ellipse rx="88" ry="33" />
      <circle cx="43" r="1.65" />
      <circle cx="-52" cy="-14.4" r="1.1" />
      <circle cx="-37" cy="7.6" r=".75" />
    </g>
    <g class="symbol" :transform="'rotate(' + mark.tilt + ')'">
      <template v-if="mark.shape === 0">
        <ellipse rx="15" ry="4.8" class="orbit" />
        <circle r="8.5" />
        <path d="M-15 0a15 4.8 0 0 0 30 0" class="gap" stroke-width="4.6" />
        <path d="M-15 0a15 4.8 0 0 0 30 0" class="orbit" />
      </template>
      <template v-else-if="mark.shape === 1">
        <circle r="10.5" />
        <path d="M-11 -5Q0 -1 11 -5M-11 0Q0 4 11 0M-11 5Q0 9 11 5" class="gap" stroke-width="1.7" />
        <circle cx="11" cy="-8" r="2.1" />
      </template>
      <template v-else-if="mark.shape === 2">
        <circle r="11" class="orbit" />
        <circle r="5.6" />
        <circle cx="11" r="3.6" stroke="var(--ground)" stroke-width="1.6" />
        <circle cx="-7.8" cy="7.8" r="2.1" />
      </template>
      <template v-else-if="mark.shape === 3">
        <circle cx="-1.5" r="11" />
        <circle cx="3.5" cy="-3" r="9.3" fill="var(--ground)" />
        <circle cx="6.5" cy="-3" r="4.9" />
      </template>
      <template v-else-if="mark.shape === 4">
        <circle r="10.5" class="orbit" />
        <path d="M0 -10.5a10.5 10.5 0 0 0 0 21Z" />
        <circle cx="10" cy="7" r="3.7" stroke="var(--ground)" stroke-width="1.7" />
      </template>
      <template v-else-if="mark.shape === 5">
        <ellipse rx="14" ry="8" class="orbit" />
        <circle cx="-6" cy="-1" r="7.2" stroke="var(--ground)" stroke-width="1.7" />
        <circle cx="8" cy="3" r="4.7" stroke="var(--ground)" stroke-width="1.7" />
      </template>
      <template v-else>
        <circle r="11" />
        <circle cx="-3.7" cy="-2" r="3" fill="var(--ground)" />
        <circle cx="4.6" cy="0.5" r="1.9" fill="var(--ground)" />
        <circle cy="5.3" r="1.3" fill="var(--ground)" />
        <circle cx="10.5" cy="-8.5" r="2.5" stroke="var(--ground)" stroke-width="1.6" />
      </template>
    </g>
  </svg>
</template>

<style scoped>
.project-mark {
  --ground: color-mix(in srgb, currentColor 10%, var(--surface));
  flex: none;
  width: var(--project-mark-size, 32px);
  height: var(--project-mark-size, 32px);
  border-radius: 27%;
  color: oklch(50% 0.11 var(--project-hue));
  background: var(--ground);
}
:where([data-theme='dark']) .project-mark {
  --ground: color-mix(in srgb, currentColor 14%, var(--surface));
  color: oklch(81% 0.095 var(--project-hue));
}
.tracks {
  opacity: 0.2;
}
.tracks ellipse {
  fill: none;
  stroke: currentColor;
  stroke-width: 0.9px;
  vector-effect: non-scaling-stroke;
}
.orbit {
  stroke: currentColor;
  stroke-width: 1.8;
  fill: none;
}
.gap {
  stroke: var(--ground);
  fill: none;
}
</style>
