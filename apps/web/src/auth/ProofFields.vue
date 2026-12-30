<script setup lang="ts">
import { tr } from '../i18n'

import SecretField from './SecretField.vue'
import FactorField from './FactorField.vue'
defineProps<{ prefix: string; mfa: boolean; busy: boolean }>()
const password = defineModel<string>('password', { required: true })
const factor = defineModel<string>('factor', { required: true })
</script>

<template>
  <SecretField
    :id="prefix + '-password'"
    v-model="password"
    :label="tr('当前密码')"
    autocomplete="current-password"
    :readonly="busy"
    autofocus
  />
  <FactorField v-if="mfa" :id="prefix + '-factor'" v-model="factor" :busy="busy" />
</template>
