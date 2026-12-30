<script setup lang="ts">
import { tr } from '../i18n'

defineProps<{ loading: boolean; error: string; empty?: boolean; message?: string }>()
defineEmits<{ retry: [] }>()
</script>
<template>
  <div v-if="error" role="alert" class="admin-alert">
    {{ error }}<button @click="$emit('retry')">{{ tr('重试') }}</button>
  </div>
  <p v-else-if="loading" role="status" class="admin-placeholder">{{ tr('正在加载…') }}</p>
  <p v-else-if="empty" class="admin-placeholder">{{ message || tr('没有匹配的记录') }}</p>
</template>
