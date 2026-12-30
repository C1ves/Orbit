<script setup lang="ts">
import { tr } from '../i18n'

import { ArrowDownToLine } from '@lucide/vue'
</script>

<template>
  <a class="download-link" href="/download" :aria-label="tr('下载客户端与 CLI')">
    <ArrowDownToLine aria-hidden="true" /><span>{{ tr('客户端下载') }}</span>
  </a>
</template>

<style scoped>
.download-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  min-height: 36px;
  padding-inline: var(--s2);
  gap: 6px;
  font-size: var(--body);
  color: var(--muted-ink);
  font-weight: var(--medium);
  text-decoration: none;
  white-space: nowrap;
  border-radius: var(--r1);
  transition:
    background var(--fast),
    color var(--fast);
}
.download-link svg {
  width: 17px;
  height: 17px;
  transition: translate var(--normal) var(--spring);
}
@media (hover: hover) {
  .download-link:hover {
    color: var(--ink);
    background: var(--hover);
  }
  .download-link:hover svg {
    translate: 0 1px;
  }
}
@media (max-width: 29rem) {
  .auth .download-link span {
    display: none;
  }
  .auth .download-link {
    width: var(--touch);
    padding: 0;
  }
}
</style>
