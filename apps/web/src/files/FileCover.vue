<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref } from 'vue'
import { extension, type FileKind } from '@orbit/contracts'
import { fileGlyph } from './fileGlyphs'

const props = defineProps<{ name: string; kind: FileKind; thumbnail?: string }>()
const failed = ref('')
const picture = computed(() => props.thumbnail && props.thumbnail !== failed.value)
const glyph = computed(() => fileGlyph(props.kind, props.name))
const label = computed(() => {
  const ext = extension(props.name)
  if (/\.tar\.(gz|bz2|xz|zst)$/i.test(props.name)) return 'TAR.' + ext.toUpperCase()
  const short = ext.toUpperCase()
  const compact = /^[a-z0-9_+-]{1,8}$/i.test(short) || short.length <= 4
  return short && compact && props.name.lastIndexOf('.') > 0 ? short : tr('文件')
})
</script>

<template>
  <span
    class="file-cover"
    :data-kind="kind"
    :style="{ '--tone': glyph.color }"
    :class="{ picture }"
    aria-hidden="true"
  >
    <img
      v-if="picture"
      :key="thumbnail"
      :src="thumbnail"
      loading="lazy"
      decoding="async"
      draggable="false"
      alt=""
      @error="failed = thumbnail || ''"
    />
    <span v-else class="paper">
      <span class="sheet">
        <component :is="glyph.icon" />
      </span>
      <span class="suffix">{{ label }}</span>
    </span>
  </span>
</template>

<style scoped>
.file-cover {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: color-mix(in srgb, var(--tone) 7%, var(--surface));
  font-size: var(--cover-size, 16px);
}
.file-cover.picture {
  display: flex;
  background: var(--board);
}
.picture img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.paper {
  position: relative;
  color: var(--tone);
  width: 3.7em;
  height: 4.7em;
  filter: drop-shadow(0 1px 1px color-mix(in srgb, currentColor 20%, transparent))
    drop-shadow(0 5px 6px #19274412);
}
.sheet {
  display: flex;
  justify-content: center;
  height: 100%;
  padding-top: 0.94em;
  border-radius: 0.42em;
  background: linear-gradient(
    160deg,
    var(--choice) 25%,
    color-mix(in srgb, currentColor 6%, var(--choice))
  );
  box-shadow: var(--rim);
  clip-path: polygon(0 0, calc(100% - 1em) 0, 100% 1em, 100% 100%, 0 100%);
}
.sheet::after {
  content: '';
  position: absolute;
  right: 0;
  top: 0;
  width: 1em;
  height: 1em;
  border-bottom-left-radius: 0.28em;
  background: color-mix(in srgb, currentColor 21%, var(--choice));
  box-shadow: 0 1px 1px #14234416;
}
.sheet svg {
  width: 1.6em;
  height: 1.6em;
  stroke-width: 1.8;
}
.sheet .glyph-file {
  display: none;
}
.paper:has(.glyph-file) .suffix {
  bottom: calc(50% - 1em);
}
.suffix {
  position: absolute;
  inset: auto auto 0.54em 50%;
  transform: translateX(-50%);
  width: max-content;
  max-width: 8em;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  padding: 0.22em 0.6em;
  border-radius: 0.4em;
  background: var(--tone);
  color: var(--surface);
  font-weight: 670;
  font-size: 0.75em;
  letter-spacing: 0.02em;
  line-height: 1.18;
}
@media (prefers-reduced-motion: no-preference) {
  .paper,
  .picture img {
    transition: transform var(--settle) var(--ease);
  }
  @media (hover: hover) {
    :root:not([data-motion='reduce']) .file-main:is(:hover, :focus-visible) .paper {
      transform: translateY(-3px) rotate(-2deg);
    }
    :root:not([data-motion='reduce']) .file-main:is(:hover, :focus-visible) .picture img {
      transform: scale(1.025);
    }
  }
  :root:not([data-motion='reduce']) .file-main:active .paper,
  :root:not([data-motion='reduce']) .file-main:active .picture img {
    transform: scale(0.96);
    transition-duration: 85ms;
  }
}
</style>
