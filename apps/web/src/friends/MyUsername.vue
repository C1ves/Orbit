<script setup lang="ts">
import { tr } from '../i18n'

import { Copy } from '@lucide/vue'
import { user } from '../auth/session'
import { copyText } from '../shared/browser'
import { say } from '../shared/feedback'
defineProps<{ caption?: boolean }>()
async function copyName() {
  try {
    await copyText(user.value.name)
    say(tr('已复制你的用户名'))
  } catch {
    say(tr('请选中用户名手动复制'))
  }
}
</script>
<template>
  <button
    class="my-handle"
    @click="copyName"
    :aria-label="tr('复制我的用户名')"
    :title="tr('复制 @') + user.name"
  >
    <span v-if="caption">{{ tr('我的用户名') }}</span><bdi class="ellipsis">@{{ user.name }}</bdi
    ><Copy />
  </button>
</template>
<style scoped>
.my-handle {
  max-width: 100%;
  padding-inline: var(--s2);
  color: var(--sub);
  font-size: var(--caption);
}
.my-handle bdi {
  user-select: text;
  min-width: 0;
}
.my-handle svg {
  width: 16px;
  height: 16px;
}
</style>
