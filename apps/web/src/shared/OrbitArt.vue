<script setup lang="ts">
import planet from './planet.webp'
import moon from './moon.webp'

// Orthographic projection of a circular orbit. Keep the same geometry in /orbit.svg.
defineProps<{ compact?: boolean }>()
</script>

<template>
  <svg viewBox="-344 -217 688 434" fill="none" aria-hidden="true" class="orbit-art" :class="{ compact }">
    <defs>
      <linearGradient id="ring-light" x1="0" y1="0" x2="1" y2="0">
        <stop stop-color="#777bc7" />
        <stop offset=".34" stop-color="#d7dcff" />
        <stop offset=".65" stop-color="#d1d4ff" />
        <stop offset="1" stop-color="#6760cd" />
      </linearGradient>
    </defs>
    <g transform="rotate(-30)" stroke="#8084ce" class="far">
      <path d="M-320 0a320 88 0 0 1 640 0" />
      <path class="fine" d="M-304 0a304 83.6 0 0 1 608 0" />
    </g>
    <image :href="planet" x="-152" y="-152" width="304" height="304" />
    <g transform="rotate(-30)" stroke="url(#ring-light)" class="near">
      <path d="M-320 0a320 88 0 0 0 640 0" />
      <path class="fine" d="M-304 0a304 83.6 0 0 0 608 0" />
    </g>
    <image class="satellite" :href="moon" x="192.16" y="-88.32" width="64" height="64" />
  </svg>
</template>

<style scoped>
.far {
  stroke-width: 2.4;
}
.near {
  stroke-width: 4.6;
}
.fine {
  stroke-width: 1.6;
  opacity: 0.72;
}
/* Sample the front arc of the tilted ellipse. The satellite settles once. */
.satellite {
  transition: translate 540ms var(--ease);
}
:where([data-theme='dark']) .satellite {
  translate: -22.24px 20.89px;
}
@media (prefers-reduced-motion: no-preference) {
  .satellite {
    @starting-style {
      translate: 41.19px -49.17px;
    }
  }
}
.orbit-art.compact g {
  stroke-width: 8;
}
.compact .fine {
  display: none;
}
@media (max-width: 819px) {
  .orbit-art g {
    stroke-width: 8;
  }
  .fine {
    display: none;
  }
}
</style>
