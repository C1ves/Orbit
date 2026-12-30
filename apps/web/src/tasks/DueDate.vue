<script setup lang="ts">
import { tr } from '../i18n'

import { ref, useId } from 'vue'
import { X, CalendarDays } from '@lucide/vue'
const props = defineProps<{ modelValue: string | null; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()
const input = ref<HTMLInputElement>()
const hint = useId()
function pick() {
  // Native pickers keep the current locale, keyboard and touch controls.
  try {
    input.value?.showPicker?.()
  } catch {
    input.value?.focus()
  }
}
function change(event: Event) {
  const field = event.target as HTMLInputElement
  const date = field.value
  // Keep the previous value visible until the parent accepts the change.
  field.value = props.modelValue ?? ''
  emit('update:modelValue', date || null)
}
function clear() {
  emit('update:modelValue', null)
  input.value?.focus({ preventScroll: true })
}
</script>
<template>
  <div class="due-picker" :class="{ empty: !modelValue }">
    <div class="date-control">
      <input
        ref="input"
        type="date"
        :aria-label="tr('截止日期')"
        :aria-describedby="!modelValue ? hint : undefined"
        :value="modelValue ?? ''"
        :disabled="disabled"
        @click="pick"
        @change="change"
      />
      <span v-if="!modelValue" class="no-date" :id="hint"
        >{{ tr('不限') }}<CalendarDays aria-hidden="true"
      /></span>
    </div>
    <button
      v-if="modelValue"
      type="button"
      class="icon"
      :title="tr('清除截止日期')"
      :aria-label="tr('清除截止日期')"
      :disabled="disabled"
      @click="clear"
    >
      <X />
    </button>
  </div>
</template>
<style scoped>
.due-picker,
.date-control {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
}
.due-picker {
  border-radius: var(--r1);
  color: var(--ink);
  font-size: var(--body);
  font-weight: var(--regular);
}
input[type='date'] {
  cursor: pointer;
  width: 100%;
  min-width: 0;
}
.no-date {
  position: absolute;
  inset: 0 10px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  pointer-events: none;
}
.no-date svg {
  width: 16px;
  color: var(--sub);
}
.empty input:not(:focus-visible) {
  opacity: 0;
}
.empty input:focus-visible + .no-date {
  visibility: hidden;
}
.due-picker .icon {
  min-width: 32px;
  width: 32px;
  padding: 0;
  flex: none;
  color: var(--sub);
}
.icon svg {
  width: 16px;
}

@media (hover: hover) {
  .due-picker:hover {
    background-color: var(--hover);
  }
}
@media (max-width: 759px) {
  .due-picker .icon {
    min-height: 44px;
    min-width: 36px;
  }
}
</style>
