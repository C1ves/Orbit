<script setup lang="ts">
import { tr } from '../../i18n'

import { ref } from 'vue'
import { Ellipsis, ShieldPlus, ShieldMinus, UserMinus, LogOut } from '@lucide/vue'
import { type Member } from '@orbit/contracts'
import { useActionPopup } from '../../shared/actionPopup'
import { owner, archived } from '../data'
import { user } from '../../auth/session'
defineProps<{ person: Member }>()
const emit = defineEmits<{ role: []; remove: [] }>()
const open = ref(false)
const { trigger, panel, key, id } = useActionPopup(open, 'bottom', { align: 'end', minWidth: 168 })
function act(type: 'role' | 'remove') {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
  if (type === 'remove') emit('remove')
  else emit('role')
}
</script>
<template>
  <div class="member-commands" @keydown="key">
    <button
      class="icon"
      ref="trigger"
      type="button"
      :aria-label="person.name + tr(' 的成员操作')"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click.stop="open = !open"
    >
      <Ellipsis />
    </button>
    <div
      v-if="open"
      ref="panel"
      class="popover actions-card"
      popover="manual"
      data-orbit-popup
      role="group"
      :id="id"
      :aria-label="person.name + tr(' 的成员操作')"
    >
      <button v-if="owner && person.role === 'admin'" @click="act('role')">
        <ShieldMinus />{{ tr('收回管理权') }}
      </button>
      <button
        v-if="owner && person.role === 'member' && !person.disabled && !archived"
        @click="act('role')"
      >
        <ShieldPlus />{{ tr('设为管理员') }}
      </button>
      <button v-if="person.id === user.id" @click="act('remove')"><LogOut />{{ tr('退出项目') }}</button>
      <button v-else-if="person.role === 'member'" class="remove" @click="act('remove')">
        <UserMinus />{{ tr('移除成员') }}
      </button>
    </div>
  </div>
</template>
<style scoped>
.member-commands {
  display: flex;
  align-items: center;
}
.member-commands > .icon[aria-expanded='true'] {
  background: var(--hover);
  color: var(--ink);
}
.member-commands > .icon svg {
  width: 20px;
  height: 20px;
}
@media (prefers-reduced-motion: no-preference) {
  .member-commands > .icon svg {
    transition: rotate var(--normal) var(--ease);
  }
  :where(:root:not([data-motion='reduce'])) .member-commands > .icon[aria-expanded='true'] svg {
    rotate: 90deg;
  }
}
.remove,
.remove svg {
  color: var(--red);
}
</style>
