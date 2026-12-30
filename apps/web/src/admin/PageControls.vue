<script setup lang="ts">
import { tr } from '../i18n'

import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { computed } from 'vue'
import { useAdmin } from './useAdmin'
import { count } from './format'

const props = defineProps<{ total: number; size: number }>()
const { page, update } = useAdmin()
const pages = computed(() => Math.max(1, Math.ceil(props.total / props.size)))
</script>

<template>
  <div class="row ops-pagination" v-if="total || page > 1">
    <span>{{ tr('共') }} {{ count(total) }} {{ tr('条') }}</span>
    <template v-if="pages > 1 || page > 1">
      <button
        class="icon push"
        :aria-label="tr('上一页')"
        :disabled="page <= 1"
        @click="update({ page: Math.min(page - 1, pages) })"
      >
        <ChevronLeft />
      </button>
      <span>{{ page }} / {{ pages }}</span>
      <button
        class="icon"
        :aria-label="tr('下一页')"
        :disabled="page >= pages"
        @click="update({ page: page + 1 })"
      >
        <ChevronRight />
      </button>
    </template>
  </div>
</template>
