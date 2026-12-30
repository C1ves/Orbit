<script setup lang="ts">
import { tr } from '../../i18n'

import { computed, ref, watch } from 'vue'
import { roles } from '../../labels'

import { board, mine, who, write } from '../data'
import { errorMessage, say } from '../../shared/feedback'
import SingleSelect from '../../shared/SingleSelect.vue'
import ProfileLink from '../../shared/ProfileLink.vue'
const project = computed(() => board.value!.project)
const original = ref(project.value)
const name = ref(project.value.name),
  zone = ref(project.value.timezone),
  busy = ref(false),
  error = ref('')
const dirty = computed(
  () => name.value !== original.value.name || zone.value !== original.value.timezone,
)
function revert() {
  original.value = project.value
  name.value = project.value.name
  zone.value = project.value.timezone
  error.value = ''
}
watch(
  () => project.value.version,
  () => {
    if (!dirty.value) revert()
  },
)
const areas = [...new Set(['Asia/Shanghai', 'UTC', ...Intl.supportedValuesOf('timeZone')])].map(
  (value) => ({ value, label: value.replaceAll('_', ' ') }),
)
async function save() {
  if (busy.value || !dirty.value || !name.value.trim()) return
  busy.value = true
  try {
    await write('', { name: name.value, timezone: zone.value, version: original.value.version }, 'PATCH')
    revert()
    say(tr('项目信息已保存'))
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <form class="project-form" @submit.prevent="save">
    <div class="row profile">
      <div>
        <span>{{ tr('所有者') }}</span>
        <ProfileLink :id="project.owner" />
      </div>
      <div>
        <span>{{ tr('我的角色') }}</span
        >{{ roles[project.role] }}
      </div>
    </div>
    <label
      >{{ tr('项目名称')
      }}<input v-if="mine" v-model="name" required maxlength="100" :readonly="busy" /><span v-else>{{
        project.name
      }}</span></label
    >
    <label
      >{{ tr('项目时区')
      }}<SingleSelect
        v-if="mine"
        :label="tr('项目时区')"
        v-model="zone"
        searchable
        :options="areas"
        :disabled="busy"
      /><span v-else>{{ project.timezone }}</span></label
    >
    <p class="muted" v-if="project.creator !== project.owner">
      {{ tr('由') }} {{ who(project.creator) }} {{ tr('创建') }}
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div v-if="mine" class="row">
      <button class="primary" :disabled="!dirty || !name.trim() || busy">
        {{ busy ? tr('保存中…') : tr('保存更改') }}
      </button>
      <button type="button" v-if="dirty" @click="revert">{{ tr('撤销更改') }}</button>
    </div>
  </form>
</template>
<style scoped>
.project-form {
  max-width: 560px;
  gap: 24px;
  display: grid;
}
.project-form label {
  display: grid;
  gap: 8px;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: var(--body);
}
.profile {
  padding: 20px;
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: 16px;
  background: var(--canvas);
  border-radius: var(--r3);
}
.profile > div {
  display: grid;
  align-content: baseline;
  gap: 8px;
  overflow-wrap: anywhere;
}
.profile span {
  color: var(--sub);
  font-size: var(--body);
}
</style>
