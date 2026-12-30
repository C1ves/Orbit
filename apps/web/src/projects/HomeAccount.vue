<script setup lang="ts">
import { tr } from '../i18n'

import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronDown, LogOut, UserRound } from '@lucide/vue'
import { me, user } from '../auth/session'
import { useProfile } from '../auth/profile'
import { openSecurity } from '../auth/reauth'
import { ShieldIcon, OverviewIcon } from '../shared/productIcons'
import PersonMark from '../shared/PersonMark.vue'
import { useActionPopup } from '../shared/actionPopup'

defineEmits<{ logout: [] }>()
const { openProfile } = useProfile()
const router = useRouter()
const open = ref(false)
const { trigger, panel, key, id } = useActionPopup(open, 'bottom', { align: 'end', minWidth: 178 })

// Return focus to a persistent element before an account dialog takes it.
function close(event: MouseEvent) {
  if (!(event.target instanceof Element) || !event.target.closest('button')) return
  trigger.value?.focus({ preventScroll: true })
  open.value = false
}
</script>
<template>
  <div class="personal-account" @keydown="key">
    <button
      ref="trigger"
      class="home-profile"
      :aria-label="tr('账号菜单')"
      :aria-description="user.nickname"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click="open = !open"
    >
      <PersonMark :id="user.id" /><span class="ellipsis">{{ user.nickname }}</span
      ><ChevronDown aria-hidden="true" />
    </button>
    <div
      v-if="open"
      ref="panel"
      :id="id"
      role="group"
      :aria-label="tr('账号操作')"
      class="popover actions-card"
      popover="manual"
      data-orbit-popup
      @click.capture="close"
    >
      <button @click="openProfile(user.id)"><UserRound />{{ tr('个人主页') }}</button>
      <button @click="openSecurity"><ShieldIcon />{{ tr('账号安全') }}</button>
      <button v-if="me?.admin" @click="router.push('/admin')">
        <OverviewIcon />{{ tr('平台管理') }}
      </button>
      <button @click="$emit('logout')"><LogOut />{{ tr('退出登录') }}</button>
    </div>
  </div>
</template>
<style scoped>
.personal-account {
  min-width: 0;
}
.home-profile {
  --portrait-size: 28px;
  min-width: 0;
  max-width: min(12rem, 15vw);
  padding: 4px 6px;
  gap: var(--s2);
}
.home-profile .ellipsis {
  min-width: 0;
}
.home-profile svg {
  width: 14px;
  height: 14px;
  color: var(--sub);
  transition: rotate var(--normal) var(--ease);
}
.home-profile[aria-expanded='true'] {
  background: var(--hover);
}
.home-profile[aria-expanded='true'] svg {
  rotate: 180deg;
}
.actions-card {
  width: max-content;
}
.actions-card > button + button:last-child {
  margin-top: var(--s3);
  position: relative;
}
.actions-card > button:last-child::before {
  content: '';
  position: absolute;
  inset: -6px var(--s2) auto;
  border-top: 1px solid var(--line);
}
@media (max-width: 76rem) {
  .home-profile .ellipsis {
    display: none;
  }
}
@media (max-width: 35rem) {
  .home-profile {
    gap: 0;
    padding: 0;
    width: 38px;
    min-height: var(--touch);
  }
  .home-profile svg {
    display: none;
  }
}
</style>
