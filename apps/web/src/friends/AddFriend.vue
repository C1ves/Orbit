<script setup lang="ts">
import { tr } from '../i18n'

import { nextTick, ref, watch } from 'vue'
import { UserPlus } from '@lucide/vue'
import { changeFriend, friendName, friendSaving } from './friends'
const props = defineProps<{ focus?: boolean }>()
const emit = defineEmits<{ sent: [] }>()
const nameField = ref<HTMLInputElement>()
const username = ref('')
const error = ref('')
watch(
  [() => props.focus, nameField],
  ([add, el]) => {
    if (add && el) el.focus()
  },
  { flush: 'post' },
)
async function add() {
  const target = username.value
  const message = await changeFriend('request', target)
  if (target !== username.value || message === undefined) return
  error.value = message
  if (!message) {
    username.value = ''
    emit('sent')
  }
  await nextTick()
  nameField.value?.focus()
}
</script>
<template>
  <form class="add-form" @submit.prevent="add">
    <div class="add-line">
      <label class="name-field">
        <span aria-hidden="true">@</span
        ><input
          ref="nameField"
          v-model="username"
          :placeholder="tr('好友的完整用户名')"
          :aria-label="tr('好友用户名')"
          autocomplete="off"
          autocapitalize="none"
          :spellcheck="false"
          :aria-invalid="!!error"
          :aria-describedby="error ? 'add-error' : undefined"
          :disabled="friendSaving"
          @input="error = ''"
        />
      </label>
      <button class="primary" :disabled="friendSaving || !friendName(username)">
        <UserPlus />{{ tr('发送申请') }}
      </button>
    </div>
    <p v-if="error" id="add-error" role="alert">{{ error }}</p>
  </form>
</template>
<style scoped>
.add-form {
  container: form / inline-size;
  min-width: 0;
  width: 100%;
}
.add-line,
.name-field {
  display: flex;
  align-items: center;
  min-width: 0;
}
.add-line {
  gap: var(--s2);
}
.add-line .primary {
  min-height: 40px;
  padding-inline: 12px;
}
.name-field {
  flex: 1;
  min-height: 40px;
  gap: 5px;
  margin: 0;
  background: var(--surface);
  border: 1px solid var(--control);
  border-radius: 8px;
  padding: 0 var(--s3);
  color: var(--sub);
  font-size: var(--body);
  box-shadow: var(--field-inset);
  transition:
    border-color var(--fast),
    box-shadow var(--fast);
}
.name-field:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 12%, transparent);
}
.name-field input {
  min-width: 0;
  width: 0;
  flex: 1;
  border: 0;
  box-shadow: none;
  padding: 0;
  font-size: var(--body);
  background: transparent;
  color: var(--ink);
  min-height: 32px;
  outline: none;
}
#add-error {
  color: var(--red);
  font-size: var(--caption);
  margin-top: var(--s2);
}
@container form (max-width:17rem) {
  .add-line {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
