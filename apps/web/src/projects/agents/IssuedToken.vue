<script setup lang="ts">
import { tr } from '../../i18n'

import { copyText } from '../../shared/browser'
import { ref } from 'vue'
import { Copy, Check } from '@lucide/vue'
import Dialog from '../../shared/Dialog.vue'
import type { Receipt } from './access'
import { time } from './access'
const props = defineProps<{ issued: Receipt }>()
const emit = defineEmits<{ done: [guide: boolean] }>()
const copied = ref(false)
const failed = ref(false)
const confirm = ref(false)
async function copy() {
  try {
    await copyText(props.issued.token)
    copied.value = true
    failed.value = false
  } catch {
    failed.value = true
  }
}
</script>
<template>
  <Dialog class="agent-dialog" :title="tr('保存访问令牌')" @close="confirm = true">
    <p class="decision-subject">{{ issued.grant.name }} · #{{ issued.grant.id }}</p>
    <p class="agent-impact">
      {{ tr('令牌仅显示这一次。请保存到 Agent 运行环境的') }} <code>ORBIT_API_TOKEN</code
      >{{ tr('，不要发到对话或共享文档。') }}
    </p>
    <code class="agent-token" data-private>{{ issued.token }}</code>
    <p class="agent-impact">{{ time(issued.grant.expires) }} {{ tr('到期') }}</p>
    <p v-if="failed" class="error" role="alert">{{ tr('无法访问剪贴板，请选中上方令牌手动复制。') }}</p>
    <template v-if="confirm">
      <p class="agent-impact" role="alert">{{ tr('关闭后无法再次查看，仍要关闭吗？') }}</p>
      <footer>
        <button @click="confirm = false">{{ tr('继续保存') }}</button>
        <button class="decision-button" @click="emit('done', false)">{{ tr('仍然关闭') }}</button>
      </footer>
    </template>
    <footer v-else>
      <button class="outline" @click="copy">
        <Check v-if="copied" /><Copy v-else />{{ copied ? tr('已复制') : tr('复制令牌') }}
      </button>
      <button class="primary" @click="emit('done', true)">{{ tr('我已保存') }}</button>
    </footer>
  </Dialog>
</template>
