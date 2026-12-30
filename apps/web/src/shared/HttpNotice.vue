<script setup lang="ts">
import { tr } from '../i18n'

import { LockOpen } from '@lucide/vue'

const remoteHttp = location.protocol === 'http:' && !window.isSecureContext
</script>

<template>
  <p v-if="remoteHttp" class="http-notice" role="note">
    <LockOpen aria-hidden="true" />
    <span>{{ tr('HTTP 会明文传输') }}<slot />{{ tr('，请仅在可信网络中继续。') }}</span>
  </p>
</template>

<style scoped>
.http-notice {
  display: flex;
  align-items: flex-start;
  gap: var(--s2);
  margin-top: var(--s3);
  color: var(--muted-ink);
  font-size: var(--body);
  line-height: 1.6;
  text-wrap: balance;
}
.http-notice svg {
  margin-top: 0.15em;
  color: var(--red);
}
</style>
