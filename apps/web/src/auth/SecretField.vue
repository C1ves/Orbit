<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref } from 'vue'
import { passwordLength, passwordLengthLabel } from '@orbit/contracts'
import { Eye, EyeOff } from '@lucide/vue'

const props = defineProps<{
  id: string
  label: string
  autocomplete: 'current-password' | 'new-password' | 'one-time-code' | 'off'
  invalid?: boolean
  describedby?: string
  readonly?: boolean
  autofocus?: boolean
  numeric?: boolean
}>()
const value = defineModel<string>({ required: true })
const input = ref<HTMLInputElement>()
const visible = ref(false)
const isNew = computed(() => props.autocomplete === 'new-password')
const toggle = computed(() => (visible.value ? tr('隐藏{0}', props.label) : tr('显示{0}', props.label)))
defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <div class="secret-label">
    <label :for="id">{{ label }}</label>
    <span v-if="isNew" :id="id + '-length'">{{ tr(passwordLengthLabel) }}</span>
    <slot />
  </div>
  <div class="field secret-field" data-private>
    <input
      ref="input"
      :id="id"
      v-model="value"
      :type="visible ? 'text' : 'password'"
      :inputmode="numeric ? 'numeric' : 'text'"
      :autocomplete="autocomplete"
      autocapitalize="none"
      :autofocus="autofocus"
      :spellcheck="false"
      :aria-invalid="invalid"
      :aria-describedby="describedby || (isNew ? id + '-length' : undefined)"
      required
      :minlength="isNew ? passwordLength.min : numeric ? 6 : undefined"
      :readonly="readonly"
    />
    <button class="icon" type="button" :aria-label="toggle" :title="toggle" @click="visible = !visible">
      <EyeOff v-if="visible" /><Eye v-else />
    </button>
  </div>
</template>
