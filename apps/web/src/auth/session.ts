import { computed, shallowRef } from 'vue'
import type { Identity } from '@orbit/contracts'
export const me = shallowRef<Identity>()
export const loginNotice = shallowRef('')
export const user = computed(() => me.value!.user)
