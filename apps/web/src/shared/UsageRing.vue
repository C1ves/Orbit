<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ values: number[]; active?: number }>()
// Keep tiny shares proportional. Taking a fixed gap from every arc would
// erase the smallest categories, especially for newly created projects.
const arcs = computed(() => {
  const total = props.values.reduce((sum, n) => sum + n, 0)
  let offset = 0
  return props.values
    .map((value, index) => {
      const size = total ? (value / total) * 100 : 0
      const gap = size > 0 && size < 100 ? Math.min(0.7, size * 0.05) : 0
      const start = offset + gap / 2
      offset += size
      return { index, start, length: size - gap }
    })
    .filter((arc) => arc.length > 0)
})
</script>
<template>
  <div class="usage-ring" aria-hidden="true">
    <svg viewBox="0 0 100 100" fill="none" stroke-width="10" focusable="false">
      <g transform="rotate(-90 50 50)">
        <circle v-if="!arcs.length" cx="50" cy="50" r="44" stroke="var(--chart-rest)" />
        <circle
          v-for="arc in arcs"
          :key="arc.index"
          cx="50"
          cy="50"
          r="44"
          pathLength="100"
          :stroke="'var(--chart-' + arc.index + ')'"
          :stroke-dasharray="arc.length + ' ' + (100 - arc.length)"
          :stroke-dashoffset="-arc.start"
          :opacity="active === undefined || active === arc.index ? 1 : 0.38"
        />
      </g>
    </svg>
    <div v-if="$slots.default" class="ring-center"><slot /></div>
  </div>
</template>
<style scoped>
.usage-ring {
  width: var(--ring-size, 144px);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  flex: none;
  font-variant-numeric: tabular-nums;
}
.usage-ring svg,
.ring-center {
  grid-area: 1 / 1;
  min-width: 0;
  width: 100%;
}
.usage-ring svg {
  display: block;
  height: auto;
}
.ring-center {
  display: grid;
  place-items: center;
  line-height: 1.3;
  gap: 4px;
}
@media (prefers-reduced-motion: no-preference) {
  .usage-ring circle {
    transition: opacity var(--fast);
  }
}
</style>
