<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { homeTabs } from './homeTabs'
import { unreadTotal, mentionTotal } from '../messages/inbox'
import { directUnread } from '../direct/direct'
import { friendCount } from '../friends/friends'
import { useNavigationMotion } from '../shared/navigationMotion'

const props = defineProps<{ tab: keyof typeof homeTabs }>()
const router = useRouter()
const navigationEl = useNavigationMotion(() => props.tab)
const navigation = computed(() => {
  const counters = new Map([
    ['direct', directUnread.value],
    ['inbox', unreadTotal.value],
    ['friends', friendCount.value],
  ])
  return Object.entries(homeTabs).map(([id, item]) => {
    const count = counters.get(id)
    const mentions =
      id === 'inbox' && mentionTotal.value ? '，' + mentionTotal.value + tr(' 条提到我') : ''
    const description = count
      ? count + (id === 'friends' ? tr(' 条好友申请') : tr(' 条未读') + mentions)
      : undefined
    return { ...item, id, count, description }
  })
})
</script>
<template>
  <nav ref="navigationEl" class="home-navigation" :aria-label="tr('个人空间')">
    <div class="home-links">
      <button
        v-for="item in navigation"
        :key="item.id"
        type="button"
        :aria-current="tab === item.id ? 'page' : undefined"
        :aria-label="item.label"
        :aria-description="item.description"
        :data-section="item.id"
        @click="router.push({ name: 'home', query: item.id === 'projects' ? {} : { tab: item.id } })"
      >
        <component :is="item.icon" /><span class="nav-full" data-nav-label>{{ item.label }}</span
        ><span class="nav-short" data-nav-label>{{ item.short }}</span>
        <b v-if="item.count" :key="item.count">{{ item.count > 99 ? '99+' : item.count }}</b>
      </button>
    </div>
  </nav>
</template>
