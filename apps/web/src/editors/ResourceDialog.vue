<script setup lang="ts">
import { tr } from '../i18n'

import { randomUUID } from '../shared/browser'
import { ref } from 'vue'
import type { Resource } from '@orbit/contracts'
import { board, write } from '../projects/data'
import { errorMessage } from '../shared/feedback'
import Dialog from '../shared/Dialog.vue'
const props = defineProps<{ kind: Resource['kind']; original?: Resource }>()
const emit = defineEmits<{ close: []; created: [id: number] }>()
const project = board.value!.project.id
const name = ref(props.original?.name ?? '')
const busy = ref(false)
const error = ref('')
const requestKey = randomUUID()
async function save() {
  if (busy.value || !name.value.trim() || board.value?.project.id !== project) return
  busy.value = true
  error.value = ''
  try {
    if (props.original)
      await write('/resources/' + props.original.id, { name: name.value.trim() }, 'PATCH')
    else {
      const result = await write('/resources', {
        key: requestKey,
        kind: props.kind,
        name: name.value.trim(),
      })
      if (board.value?.project.id === project) emit('created', result.id)
    }
    emit('close')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <Dialog
    :title="(original ? tr('重命名') : tr('新建')) + (kind === 'doc' ? tr('文档') : tr('白板'))"
    @close="!busy && emit('close')"
  >
    <form @submit.prevent="save">
      <label
        >{{ tr('名称') }}<input autofocus v-model.trim="name" maxlength="100" required :disabled="busy"
      /></label>
      <p class="error" role="alert" v-if="error">{{ error }}</p>
      <footer>
        <button class="primary" :disabled="busy || !name.trim()">
          {{ busy ? tr('保存中…') : tr('保存') }}
        </button>
      </footer>
    </form>
  </Dialog>
</template>
