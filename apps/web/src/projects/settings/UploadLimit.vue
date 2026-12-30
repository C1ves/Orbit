<script setup lang="ts">
import { computed, ref } from 'vue'
import { Pencil } from '@lucide/vue'
import { MiB, type UploadLimits } from '@orbit/contracts'
import { tr } from '../../i18n'
import { bytes } from '../../admin/format'
import Dialog from '../../shared/Dialog.vue'
import { api, HttpError } from '../../shared/api'
import { errorMessage, say } from '../../shared/feedback'
import { mine, project } from '../data'

const props = defineProps<{ limits: UploadLimits }>()
const emit = defineEmits<{ reload: [] }>()
const current = computed(() => props.limits.uploadLimitMiB ?? props.limits.defaultUploadMiB)
const ceiling = computed(() => Math.floor(props.limits.quota / MiB))
const draft = ref<number | ''>('')
const original = ref<number | null>()
const saving = ref(false)
const error = ref('')
const valid = computed(
  () =>
    typeof draft.value === 'number' &&
    Number.isInteger(draft.value) &&
    draft.value >= 1 &&
    draft.value <= ceiling.value,
)
const next = computed(() => (draft.value === props.limits.defaultUploadMiB ? null : draft.value))

function edit() {
  original.value = props.limits.uploadLimitMiB
  draft.value = current.value
  error.value = ''
}
async function save() {
  if (saving.value || !mine.value || !valid.value || next.value === original.value) return
  saving.value = true
  try {
    await api(project.value + '/upload-limit', { expectedMiB: original.value, limitMiB: next.value })
    original.value = undefined
    emit('reload')
    say(tr('单文件上限已更新'))
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) {
      original.value = undefined
      emit('reload')
      say(errorMessage(e))
    } else error.value = errorMessage(e)
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <button class="outline" :disabled="!mine" @click="edit">
    {{ tr('单文件上限') }} {{ bytes(current * MiB) }}<Pencil v-if="mine" />
  </button>
  <Dialog
    v-if="original !== undefined && mine"
    :title="tr('调整单文件上限')"
    @close="!saving && (original = undefined)"
  >
    <form @submit.prevent="save">
      <label>
        {{ tr('单文件上限（MB）') }}
        <input
          v-model.number="draft"
          type="number"
          inputmode="numeric"
          min="1"
          :max="ceiling"
          step="1"
          required
          autofocus
          :readonly="saving"
          :aria-invalid="!valid"
        />
      </label>
      <div class="presets">
        <button type="button" :disabled="saving" @click="draft = limits.defaultUploadMiB">
          {{ tr('默认值') }} {{ bytes(limits.defaultUploadMiB * MiB) }}
        </button>
        <button type="button" :disabled="saving" @click="draft = ceiling">
          {{ tr('项目上限') }} {{ bytes(ceiling * MiB) }}
        </button>
      </div>
      <p v-if="!valid" class="error" role="alert">{{ tr('请输入 1 到 {0} 之间的整数', ceiling) }}</p>
      <p v-else-if="error" class="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" :disabled="saving" @click="original = undefined">{{ tr('取消') }}</button>
        <button class="primary" :disabled="saving || !valid || next === original">
          {{ saving ? tr('保存中…') : tr('保存更改') }}
        </button>
      </footer>
    </form>
  </Dialog>
</template>
<style scoped>
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s2);
  margin-top: var(--s3);
}
.presets button {
  background: var(--choice-track);
}
.presets button:hover:not(:disabled) {
  background: var(--active);
}
</style>
