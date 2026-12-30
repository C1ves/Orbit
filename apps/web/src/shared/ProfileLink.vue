<script setup lang="ts">
import { tr } from '../i18n'

import { computed } from 'vue'
import { useProfile } from '../auth/profile'
import { who, person, identityOf } from '../projects/data'
import PersonMark from './PersonMark.vue'
const props = defineProps<{ id: number; agent?: string }>()
const { openProfile } = useProfile()
const available = computed(() => {
  const member = person(props.id)
  return member && !member.disabled
})
</script>
<template>
  <button
    class="profile-link"
    v-if="available"
    :title="identityOf(id)"
    :aria-label="tr('查看 ') + identityOf(id) + tr(' 的主页')"
    type="button"
    @click="openProfile(id)"
  >
    <PersonMark :id="id" /><b>{{ who(id) }}{{ agent ? ' · ' + agent : '' }}</b>
  </button>
  <span v-else class="profile-link"
    ><PersonMark :id="id" /><b>{{ who(id) }}{{ agent ? ' · ' + agent : '' }}</b></span
  >
</template>
<style scoped>
.profile-link {
  padding: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  max-width: 100%;
  white-space: normal;
  text-align: left;
  min-height: 32px;
  border: 0;
}
.profile-link b {
  font-weight: var(--medium);
  overflow-wrap: anywhere;
}
button.profile-link:hover {
  background: none;
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
