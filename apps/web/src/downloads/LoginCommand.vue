<script setup lang="ts">
import { tr } from '../i18n'

import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Check, Copy } from '@lucide/vue'
import { copyText } from '../shared/browser'

const props = defineProps<{ mode: 'desktop' | 'windows' | 'linux' | 'path' }>()
const executables = {
  desktop: '.\\cli\\orbit.exe',
  windows: '.\\bin\\orbit.exe',
  linux: './bin/orbit',
  path: 'orbit',
}
const origin = location.origin
const command = computed(() => executables[props.mode] + ' login --server ' + origin)
const copied = ref(false),
  failed = ref(false)
let timer: number | undefined
function reset() {
  window.clearTimeout(timer)
  copied.value = false
  failed.value = false
}
watch(command, reset)
onBeforeUnmount(reset)
async function copy() {
  reset()
  const value = command.value
  try {
    await copyText(value)
    if (value !== command.value) return
    copied.value = true
    timer = window.setTimeout(reset, 2000)
  } catch {
    if (value === command.value) failed.value = true
  }
}
</script>

<template>
  <div class="login-command">
    <code>{{ executables[mode] }} login <span>--server</span> {{ origin }}</code>
    <button
      type="button"
      class="icon"
      :aria-label="copied ? tr('登录命令已复制') : tr('复制登录命令')"
      :title="copied ? tr('已复制') : tr('复制登录命令')"
      @click="copy"
    >
      <Check v-if="copied" class="success" /><Copy v-else />
    </button>
    <small v-if="failed" role="status">{{ tr('无法访问剪贴板，请手动复制命令。') }}</small>
  </div>
</template>

<style scoped>
.login-command {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--s1) var(--s3);
  background: color-mix(in srgb, var(--ink) 4.5%, var(--surface));
  padding: var(--s2) var(--s2) var(--s2) var(--s4);
  box-shadow: var(--field-inset);
  border: 1px solid var(--line);
  border-radius: var(--r2);
}
.login-command code {
  background: none;
  color: var(--ink);
  overflow-wrap: anywhere;
  font:
    var(--caption)/1.6 'Cascadia Mono',
    Consolas,
    monospace;
  user-select: all;
}
.login-command small {
  grid-column: 1/-1;
  color: var(--red);
  font-size: var(--caption);
}
.login-command code span {
  color: var(--accent);
  white-space: nowrap;
}
.login-command button {
  color: var(--muted-ink);
}
.login-command .success {
  color: var(--green);
}
.login-command button svg {
  width: 16px;
  height: 16px;
}
@container (max-width: 21rem) {
  .login-command {
    column-gap: var(--s1);
    padding-left: var(--s3);
  }
  .login-command code {
    font-size: var(--tiny);
  }
}
</style>
