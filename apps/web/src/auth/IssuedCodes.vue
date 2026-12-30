<script setup lang="ts">
import { tr } from '../i18n'

import { copyText } from '../shared/browser'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Check, Copy } from '@lucide/vue'
import Dialog from '../shared/Dialog.vue'
import { issued } from './reauth'

const result = issued.value!
const recovery = result.kind === 'recovery'
const confirmClose = ref(false)
const copied = ref(false)
const error = ref('')
function dismiss() {
  issued.value = undefined
}
async function copy() {
  try {
    await copyText(result.codes.join('\n'))
    copied.value = true
    error.value = ''
  } catch {
    error.value = tr('无法访问剪贴板，请选中后手动复制。')
  }
}
onMounted(() => window.addEventListener('pagehide', dismiss))
onBeforeUnmount(() => window.removeEventListener('pagehide', dismiss))
</script>

<template>
  <Dialog
    :title="recovery ? tr('保存密码恢复码') : tr('保存验证器备用码')"
    class="security-dialog"
    @close="confirmClose = true"
  >
    <p class="security-copy">
      {{
        recovery
          ? tr('忘记密码时，用这枚恢复码完成限时重置。')
          : tr('无法使用验证器时，每枚备用码可代替一次验证码。')
      }}
      {{ tr('仅显示这一次，请保存在密码管理器中。') }}
    </p>
    <div class="issued-codes" :class="{ single: recovery }" data-private>
      <code v-for="(code, index) in result.codes" :key="index">{{ code }}</code>
    </div>
    <p v-if="result.kind === 'enrollment'" class="security-copy">
      {{ tr('验证器已绑定。请重新登录，并等待下一组验证码。') }}
    </p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <template v-if="confirmClose">
      <p class="security-copy" role="alert">{{ tr('关闭后无法再次查看，仍要关闭吗？') }}</p>
      <footer>
        <button type="button" @click="confirmClose = false">{{ tr('继续保存') }}</button>
        <button class="decision-button" type="button" @click="dismiss">{{ tr('仍然关闭') }}</button>
      </footer>
    </template>
    <footer v-else>
      <button class="outline" type="button" @click="copy">
        <Check v-if="copied" /><Copy v-else />{{
          copied ? tr('已复制') : recovery ? tr('复制') : tr('复制全部')
        }}
      </button>
      <button type="button" class="primary" @click="dismiss">{{ tr('我已保存') }}</button>
    </footer>
  </Dialog>
</template>
