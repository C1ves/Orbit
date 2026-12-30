<script setup lang="ts">
import { tr } from '../i18n'

import { ref } from 'vue'
import { Ban, Ellipsis, UserMinus } from '@lucide/vue'
import type { Person } from '@orbit/contracts'
import { useActionPopup } from '../shared/actionPopup'
import { friendSaving } from './friends'

defineProps<{ peer: Person; friend?: boolean }>()
const emit = defineEmits<{ act: [name: 'remove' | 'block'] }>()
const open = ref(false)
const { trigger, panel, key, id } = useActionPopup(open, 'bottom', { align: 'end', minWidth: 144 })
function act(name: 'remove' | 'block') {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
  emit('act', name)
}
</script>
<template>
  <div class="contact-actions" @keydown="key">
    <button
      type="button"
      class="icon"
      ref="trigger"
      :disabled="friendSaving"
      :aria-label="'@' + peer.name + tr(' 的更多操作')"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click="open = !open"
    >
      <Ellipsis />
    </button>
    <div
      v-if="open"
      ref="panel"
      :id="id"
      class="popover actions-card"
      popover="manual"
      data-orbit-popup
      role="group"
      :aria-label="'@' + peer.name + tr(' 的更多操作')"
    >
      <button v-if="friend" @click="act('remove')"><UserMinus />{{ tr('删除好友') }}</button>
      <button class="block" @click="act('block')"><Ban />{{ tr('屏蔽此人') }}</button>
    </div>
  </div>
</template>
<style scoped>
.contact-actions {
  display: flex;
  color: var(--sub);
}
[aria-expanded='true'] {
  background: var(--active);
  color: var(--accent);
}
.block,
.block svg {
  color: var(--red);
}
</style>
