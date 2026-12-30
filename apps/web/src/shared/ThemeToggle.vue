<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { Moon, Sun } from '@lucide/vue'
import { dark, toggleTheme } from './theme'

const label = computed(() => (dark.value ? tr('切换到浅色模式') : tr('切换到深色模式')))
</script>

<template>
  <button
    type="button"
    class="icon theme-toggle"
    :class="{ night: dark }"
    :aria-label="label"
    :title="label"
    @click="toggleTheme"
  >
    <Sun class="sun" aria-hidden="true" />
    <Moon class="moon" aria-hidden="true" />
  </button>
</template>
<style scoped>
.theme-toggle {
  display: grid;
  place-items: center;
}
.theme-toggle svg {
  grid-area: 1 / 1;
  transition:
    scale var(--settle) var(--spring),
    rotate var(--settle) var(--ease),
    opacity var(--fast);
}
.theme-toggle:not(.night) .sun,
.theme-toggle.night .moon {
  opacity: 0;
  scale: 0.35;
  rotate: -85deg;
}
.theme-toggle.night .moon {
  rotate: 85deg;
}
</style>
