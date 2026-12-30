<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { directUnread } from '../direct/direct'
import { friendCount } from '../friends/friends'
import { InboxIcon } from '../shared/productIcons'
import { inboxOpen, openInbox, unreadTotal, mentionTotal } from './inbox'
defineProps<{ label?: boolean }>()
const count = computed(() => unreadTotal.value + directUnread.value + friendCount.value)
const summary = computed(() => {
  const n = unreadTotal.value + directUnread.value
  return (
    [
      n ? n + tr(' 条未读') : '',
      directUnread.value ? directUnread.value + tr(' 条私信') : '',
      mentionTotal.value ? mentionTotal.value + tr(' 条提到我') : '',
      friendCount.value ? friendCount.value + tr(' 条好友申请') : '',
    ]
      .filter(Boolean)
      .join('，') || undefined
  )
})
const emit = defineEmits<{ open: [] }>()
function show() {
  emit('open')
  openInbox()
}
</script>

<template>
  <button
    type="button"
    class="inbox-button"
    :class="{ icon: !label }"
    :aria-label="tr('消息中心')"
    aria-haspopup="dialog"
    :aria-expanded="inboxOpen"
    :aria-description="summary"
    @click="show"
  >
    <InboxIcon /><span v-if="label">{{ tr('消息中心') }}</span>
    <span v-if="count" class="inbox-badge" :key="count" aria-hidden="true">{{
      count > 99 ? '99+' : count
    }}</span>
  </button>
</template>
<style scoped>
.inbox-button {
  position: relative;
  flex: none;
}
.inbox-button[aria-expanded='true'] {
  background: var(--active);
  color: var(--accent);
}
.inbox-badge {
  display: grid;
  place-items: center;
  min-width: 1.45em;
  padding: 0 0.36em;
  font-size: 0.6875rem;
  font-weight: var(--strong);
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  border-radius: var(--pill);
  margin-left: auto;
  background: var(--primary);
  color: white;
}
.icon .inbox-badge {
  position: absolute;
  right: -0.24rem;
  top: -0.14rem;
  box-shadow: 0 0 0 1.5px var(--frame);
}
@media (prefers-reduced-motion: no-preference) {
  .inbox-badge {
    animation: inbox-count var(--settle) var(--spring);
  }
  .inbox-button svg {
    transition: translate var(--normal) var(--ease);
  }
  .inbox-button:hover svg {
    translate: 0 -1px;
  }
}
@keyframes inbox-count {
  from {
    scale: 0.75;
    opacity: 0.3;
  }
}
</style>
