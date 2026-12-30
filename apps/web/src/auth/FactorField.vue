<script setup lang="ts">
import { tr } from '../i18n'

import { nextTick, ref } from 'vue'
import SecretField from './SecretField.vue'
defineProps<{ id: string; busy?: boolean; autofocus?: boolean; describe?: boolean }>()
const factor = defineModel<string>({ required: true })
const backup = ref(false)
const input = ref<InstanceType<typeof SecretField>>()
function switchMethod() {
  factor.value = ''
  backup.value = !backup.value
  nextTick(() => input.value?.focus())
}
</script>

<template>
  <p v-if="describe" class="security-copy">
    {{ backup ? tr('请输入一枚未使用的验证器备用码。') : tr('请输入验证器中的 6 位验证码。') }}
  </p>
  <SecretField
    :key="id + backup"
    :id="id"
    ref="input"
    v-model="factor"
    :label="backup ? tr('备用码') : tr('验证码')"
    :autocomplete="backup ? 'off' : 'one-time-code'"
    :numeric="!backup"
    :readonly="busy"
    :autofocus="autofocus"
  >
    <button type="button" class="text" :disabled="busy" @click="switchMethod">
      {{ backup ? tr('使用验证器') : tr('使用备用码') }}
    </button>
  </SecretField>
</template>
