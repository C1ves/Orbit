<script setup lang="ts">
import { computed } from 'vue'
import type { FileKind } from '@orbit/contracts'
import { fileGlyph } from './fileGlyphs'
const props = defineProps<{ kind: FileKind; name?: string }>()
const glyph = computed(() => fileGlyph(props.kind, props.name))
</script>
<template>
  <component :is="glyph.icon" class="file-mark" :style="{ color: glyph.color }" />
</template>
