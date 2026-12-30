<script setup lang="ts">
import { tr } from '../i18n'

import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { deepSeekService, protocols, type ModelEntry, type Protocol } from '@orbit/contracts'
import Dialog from '../shared/Dialog.vue'
import HttpNotice from '../shared/HttpNotice.vue'
import SingleSelect from '../shared/SingleSelect.vue'
import ConfirmAction from './ConfirmAction.vue'
import { errorMessage } from '../shared/feedback'

import { useProjectPi } from '../assistant/useProjectPi'
const { action, entry } = defineProps<{
  action: 'add' | 'edit' | 'reuse' | 'rotate' | 'clear'
  entry?: ModelEntry
}>()
const emit = defineEmits<{
  close: []
  saved: [record: { id: number; revision: number }]
}>()
const { data, models, settings, post } = useProjectPi()
const edit = action === 'edit',
  clear = action === 'clear',
  group = action === 'rotate' || clear
const title = clear
  ? tr('清除密钥')
  : edit
    ? tr('编辑模型')
    : group
      ? tr('更换共用密钥')
      : tr('添加模型')
const original = data.value!.connections.find((c) => c.id === entry?.connection)
const affected = models.value.filter((m) => m.connection === entry?.connection)
const upstream = ref(edit ? entry!.upstream : ''),
  name = ref(edit && entry!.name !== entry!.upstream ? entry!.name : '')
const protocol = ref<Protocol>(entry?.protocol || 'openai-completions')
const choices = (Object.keys(protocols) as Protocol[]).map((value) => ({
  value,
  label: protocols[value],
}))

const prior = computed(() =>
  protocol.value === 'openai-completions' ? original?.chat : original?.messages,
)
const url = ref(prior.value || ''),
  secret = ref(''),
  busy = ref(false),
  error = ref(''),
  dirty = ref(false)
const reuse = computed(
  () =>
    original?.configured &&
    prior.value &&
    url.value.replace(/\/+$/, '') === prior.value &&
    protocol.value === entry?.protocol,
)
const replace = ref(false),
  disableProject = ref(false)
const official = computed(
  () => !!upstream.value && deepSeekService(url.value, protocol.value, upstream.value),
)
const thinking = ref(entry?.features?.thinking ?? true),
  webSearch = ref(entry?.features?.webSearch ?? true)
const permitted = computed(() => {
  try {
    const address = new URL(url.value)
    return (
      address.protocol === 'https:' &&
      !address.username &&
      !address.password &&
      !address.search &&
      !address.hash &&
      data.value!.trustedHosts.includes(address.host)
    )
  } catch {
    return false
  }
})
function useOfficial() {
  url.value =
    protocol.value === 'anthropic-messages'
      ? 'https://api.deepseek.com/anthropic'
      : 'https://api.deepseek.com'
  if (!upstream.value) upstream.value = 'deepseek-flash'
}
function replaceKey() {
  replace.value = !replace.value
  secret.value = ''
}

const resetTest = computed(
  () =>
    edit &&
    (!!secret.value ||
      !reuse.value ||
      upstream.value !== entry!.upstream ||
      protocol.value !== entry!.protocol),
)
const requiresShutdown = computed(
  () =>
    settings.value.mode === 'live' &&
    (group
      ? affected.some((m) => m.id === settings.value.defaultModel)
      : resetTest.value && settings.value.defaultModel === entry?.id),
)
watch(requiresShutdown, () => (disableProject.value = false))
watch(protocol, () => {
  url.value = prior.value || ''
  secret.value = ''
})
watch(url, () => {
  replace.value = false
  secret.value = ''
})
watch([upstream, name, url, secret, protocol, thinking, webSearch], () => (dirty.value = true))
const discarding = ref(false)
let decide: ((discard: boolean) => void) | undefined
async function leave() {
  if (busy.value || discarding.value) return false
  if (!dirty.value) return true
  discarding.value = true
  return new Promise<boolean>((resolve) => {
    decide = resolve
  })
}
function finishDiscard(discard: boolean) {
  discarding.value = false
  decide?.(discard)
  decide = undefined
}
async function close() {
  if (await leave()) emit('close')
}
function warn(e: BeforeUnloadEvent) {
  if (dirty.value) {
    e.preventDefault()
    e.returnValue = true
  }
}
window.addEventListener('beforeunload', warn)
onBeforeUnmount(() => {
  secret.value = ''
  window.removeEventListener('beforeunload', warn)
  finishDiscard(false)
})
onBeforeRouteLeave(leave)
async function submit() {
  if (busy.value || (requiresShutdown.value && !disableProject.value)) return
  busy.value = true
  error.value = ''
  try {
    const result = await post<{ id: number; revision: number }>(
      clear ? 'clear' : group ? 'rotate' : 'model',
      group
        ? {
            connection: original!.id,
            secret: clear ? undefined : secret.value,
            disableProject: disableProject.value,
            models: affected.map((m) => m.id),
            revisions: affected.map((m) => m.revision),
          }
        : {
            id: edit ? entry!.id : undefined,
            revision: edit ? entry!.revision : undefined,
            reuse: action === 'reuse' ? original!.id : undefined,
            upstream: upstream.value,
            name: name.value,
            protocol: protocol.value,
            url: url.value,
            secret: secret.value || undefined,
            disableProject: disableProject.value,
            ...(official.value ? { thinking: thinking.value, webSearch: webSearch.value } : {}),
          },
    )
    dirty.value = false
    secret.value = ''
    emit('saved', group ? entry! : result)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <Dialog :title="title" @close="close">
    <form @submit.prevent="submit" autocomplete="off">
      <template v-if="group">
        <p>
          {{ tr('以下') }} {{ affected.length }} {{ tr('个模型将')
          }}{{ clear ? tr('清除密钥') : tr('更换共用密钥') }}{{ tr('，重新通过测试后才可使用。') }}
        </p>
        <ul>
          <li v-for="item in affected" :key="item.id">{{ item.name }} · #{{ item.id }}</li>
        </ul>
      </template>
      <template v-else>
        <div class="identity">
          <label
            >{{ tr('模型 ID') }}<input autofocus required v-model.trim="upstream" maxlength="180"
          /></label>
          <label
            >{{ tr('显示名称')
            }}<input :placeholder="upstream || tr('同模型 ID')" maxlength="180" v-model.trim="name"
          /></label>
        </div>
        <div class="protocol">
          <span>{{ tr('协议') }}</span>
          <SingleSelect :label="tr('协议')" :options="choices" v-model="protocol" :min-width="276" />
        </div>
        <div class="endpoint">
          <label for="pi-base">{{ tr('接口地址（Base URL）') }}</label>
          <button
            type="button"
            v-if="data!.trustedHosts.includes('api.deepseek.com')"
            @click="useOfficial"
          >
            {{ tr('填入 DeepSeek 地址') }}
          </button>
        </div>
        <input id="pi-base" type="url" required placeholder="https://" v-model.trim="url" />
        <p v-if="url && !permitted" class="error">
          {{ tr('受信地址') }} {{ data!.trustedHosts.join('、') || tr('未配置') }}
        </p>
      </template>
      <div class="key-line" v-if="!group && reuse">
        <span>{{ edit ? tr('API Key 已配置') : tr('沿用已保存的密钥') }}</span>
        <button type="button" @click="replaceKey">
          {{ replace ? tr('保留原密钥') : edit ? tr('仅更换此模型密钥') : tr('使用独立密钥') }}
        </button>
      </div>
      <template v-if="!clear && (group || !reuse || replace)">
        <label
          >API Key<input
            type="password"
            autocomplete="new-password"
            required
            maxlength="2000"
            v-model.trim="secret"
        /></label>
        <HttpNotice>{{ tr('模型密钥') }}</HttpNotice>
      </template>
      <div v-if="!group && official" class="features">
        <label><input type="checkbox" v-model="thinking" />{{ tr('默认开启深度思考') }}</label>
        <label><input type="checkbox" v-model="webSearch" />{{ tr('默认开启联网搜索') }}</label>
        <p>{{ tr('搜索词发往 api.deepseek.com，成功返回结果的搜索按次独立计费。') }}</p>
      </div>
      <p class="muted" v-if="resetTest">{{ tr('仅更改当前模型，重新通过测试后才可使用。') }}</p>
      <div class="shutdown" v-if="requiresShutdown">
        <label
          ><input type="checkbox" required v-model="disableProject" />{{
            tr('同时关闭本项目 Pi')
          }}</label
        >
        <p>{{ tr('此操作影响默认模型。如需保留服务，请先选择其他默认模型。') }}</p>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <footer>
        <button
          :class="clear ? 'danger' : 'primary'"
          type="submit"
          :disabled="busy || (!group && !permitted) || (requiresShutdown && !disableProject)"
        >
          {{ busy ? tr('保存中…') : edit ? tr('保存修改') : title }}
        </button>
        <button type="button" :disabled="busy" @click="close">{{ tr('取消') }}</button>
      </footer>
    </form>
  </Dialog>
  <ConfirmAction
    v-if="discarding"
    :title="tr('放弃模型修改？')"
    :action="tr('放弃修改')"
    @close="finishDiscard(false)"
    @confirm="finishDiscard(true)"
  >
    {{ tr('尚未保存的模型修改将丢失。') }}
  </ConfirmAction>
</template>
<style scoped>
.features,
.shutdown {
  display: grid;
  gap: var(--s2);
  margin-top: var(--s4);
}
.features label,
.shutdown label {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin: 0;
  min-height: 32px;
}
.features input,
.shutdown input {
  width: 18px;
  height: 18px;
  min-height: 18px;
  flex: none;
  accent-color: var(--accent);
  margin: 0;
}
.features p,
.shutdown p {
  margin: 0;
  color: var(--muted-ink);
  overflow-wrap: anywhere;
}
.endpoint,
.key-line {
  display: flex;
  gap: var(--s1) var(--s3);
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  margin-top: var(--s4);
  margin-bottom: var(--s1);
}
.endpoint label {
  margin: 0;
}
.endpoint button,
.key-line button {
  padding-inline: var(--s1);
  color: var(--accent);
}

.identity {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s3);
}
.identity label {
  margin: 0;
  min-width: 0;
}
.protocol {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--s2);
  margin-top: var(--s4);
  font-size: var(--body);
  font-weight: var(--medium);
}
ul {
  list-style: none;
  margin: var(--s3) 0;
  padding: var(--s3);
  background: var(--sidebar);
  border-radius: var(--r2);
}
li {
  overflow-wrap: anywhere;
}
li + li {
  margin-top: var(--s2);
}
footer {
  flex-direction: row-reverse;
}
@media (max-width: 460px) {
  .features,
  .shutdown,
  .protocol,
  .endpoint,
  form > label {
    margin-top: var(--s3);
  }
  .features,
  .shutdown {
    gap: 4px;
  }
  form footer {
    margin-top: var(--s4);
  }
  .identity {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--s3);
  }
  footer button {
    flex: 1;
  }
  .protocol :deep(.single-select) {
    font-size: var(--body);
  }
}
</style>
