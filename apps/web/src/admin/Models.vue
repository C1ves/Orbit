<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, onMounted, ref } from 'vue'
import { Plus, Check, ChevronRight, ArrowUpRight } from '@lucide/vue'
import { protocols, type ModelEntry } from '@orbit/contracts'
import { useProjectPi, status } from '../assistant/useProjectPi'
import { errorMessage } from '../shared/feedback'
import { dateTime } from './time'
import ConfigForm from './ConfigForm.vue'
import ConfirmAction from './ConfirmAction.vue'

type Probe = { id: number; revision: number }
const {
  route,
  router,
  data,
  models,
  settings,
  pending,
  save,
  reload,
  error,
  retry,
  live,
  destination,
  enableOpen,
  post,
  show,
  canEnable,
  blocker,
  current,
  undoDefault,
} = useProjectPi()
const probeRequest = ref<Probe & { name: string; destination: string }>()
const dialog = ref<{ action: 'add' | 'edit' | 'reuse' | 'rotate' | 'clear'; entry?: ModelEntry }>()
const expanded = ref(Number(route.query.model) || 0)
const testing = ref(new Set<number>())
const blocked = computed(() => !!blocker.value)
const disableDefault = ref<ModelEntry>()
const configured = (m: ModelEntry) =>
  data.value!.connections.find((c) => c.id === m.connection)?.configured
const modelState = (m: ModelEntry) =>
  !configured(m)
    ? tr('缺少密钥')
    : !data.value!.trustedHosts.includes(new URL(destination(m)!).host)
      ? tr('地址未获准')
      : status(m)
const capabilities = {
  get basic() {
    return tr('基础响应')
  },
  get stream() {
    return tr('流式')
  },
  get tools() {
    return tr('工具')
  },
  get vision() {
    return tr('识图')
  },
} as const
function result(m: ModelEntry, key: keyof typeof capabilities) {
  const value = m.capabilities?.[key]
  if (value === undefined || (key === 'tools' && (!m.capabilities?.basic || !m.capabilities?.stream)))
    return tr('未验证')
  return value ? tr('通过') : tr('未通过')
}
const shared = (id: number) => models.value.filter((m) => m.connection === id)

async function reveal(id: number) {
  await nextTick()
  document.getElementById('model-' + id)?.scrollIntoView({ block: 'nearest' })
}
onMounted(() => {
  if (route.query.add) {
    dialog.value = { action: 'add' }
    void router.replace({ query: { ...route.query, add: undefined } })
  } else if (expanded.value) void reveal(expanded.value)
})
function requestTest(m: ModelEntry) {
  const url = destination(m)
  if (!url) {
    error.value = tr('接口未配置')
    return
  }
  probeRequest.value = { id: m.id, revision: m.revision, name: m.name, destination: url }
}
async function test({ id, revision }: Probe) {
  probeRequest.value = undefined
  if (testing.value.has(id)) return
  if (blocked.value || !models.value.some((m) => m.id === id && m.enabled && m.revision === revision)) {
    error.value = tr('模型配置已更改，请刷新后重新确认接收方')
    return
  }
  testing.value.add(id)
  error.value = ''
  retry.value = undefined
  try {
    await post('test', { model: id, revision, vision: true })
    expanded.value = id
    if (await reload()) await reveal(id)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    testing.value.delete(id)
  }
}
async function saved(record: Probe) {
  dialog.value = undefined
  if (!(await reload())) return
  expanded.value = 0
  await reveal(record.id)
}
function toggle(m: ModelEntry, disableProject = false) {
  if (live.value && settings.value.defaultModel === m.id && m.enabled && !disableProject) {
    disableDefault.value = m
    return
  }
  disableDefault.value = undefined
  void save(
    'enable' + m.id,
    { id: m.id, enabled: !m.enabled, revision: m.revision, disableProject },
    'enable',
  )
}
</script>
<template>
  <div class="row setup">
    <span :class="{ running: live && !blocked && canEnable }">{{
      live ? (blocked || !canEnable ? tr('服务暂停') : tr('Pi 已开启')) : tr('Pi 已关闭')
    }}</span>
    <button v-if="!data!.archived && live" :disabled="pending.has('mode')" @click="save('mode', 'off')">
      {{ tr('关闭 Pi') }}
    </button>
    <button
      v-else-if="canEnable"
      class="outline"
      :disabled="pending.has('mode')"
      @click="enableOpen = true"
    >
      {{ tr('开启 Pi') }}
    </button>
    <button v-if="!data!.archived" class="primary push" @click="dialog = { action: 'add' }">
      <Plus />{{ tr('添加模型') }}
    </button>
  </div>
  <div class="admin-empty" v-if="!models.length">{{ tr('尚未接入模型') }}</div>
  <p v-else-if="!blocked && current && !configured(current)" class="no-key">
    {{ tr('请重新配置默认模型的密钥') }}
  </p>
  <div class="model-stack" v-if="models.length">
    <article class="admin-panel model" v-for="m in models" :key="m.id" :id="'model-' + m.id">
      <div class="model-row">
        <button
          class="model-title"
          :aria-controls="expanded === m.id ? 'model-details-' + m.id : undefined"
          :aria-expanded="expanded === m.id"
          @click="expanded = expanded === m.id ? 0 : m.id"
        >
          <ChevronRight /><b>{{ m.name }}</b>
        </button>
        <span class="protocol">{{ protocols[m.protocol] }}</span>
        <span class="model-state" role="status" :data-status="testing.has(m.id) ? '' : modelState(m)">
          {{ testing.has(m.id) ? tr('测试中…') : modelState(m) }}
        </span>
        <button
          class="model-switch"
          role="switch"
          :aria-label="tr('启用 ') + m.name"
          :aria-checked="m.enabled"
          :disabled="data!.archived || testing.has(m.id) || pending.has('enable' + m.id)"
          :title="m.enabled ? tr('停用模型') : tr('启用模型')"
          @click="toggle(m)"
        >
          <span class="switch-track" aria-hidden="true"></span>
        </button>
        <span class="default" v-if="settings.defaultModel === m.id" role="status">
          <Check v-if="undoDefault?.id !== m.id" />{{ tr('默认') }}
          <button
            v-if="undoDefault?.id === m.id && (!live || undoDefault.prior)"
            @click="save('defaultModel', undoDefault.prior, 'settings', true)"
          >
            {{ tr('撤销') }}
          </button>
        </span>
        <button
          v-else
          class="set-default"
          :disabled="
            data!.archived || !data!.availableModels.includes(m.id) || pending.has('defaultModel')
          "
          :title="
            !m.enabled
              ? tr('先启用模型')
              : !m.capabilities?.basic
                ? tr('通过基础测试后可设为默认')
                : undefined
          "
          @click="save('defaultModel', m.id)"
        >
          {{ tr('设为默认') }}
        </button>
      </div>
      <div v-if="expanded === m.id" class="model-detail" :id="'model-details-' + m.id">
        <dl>
          <dt>{{ tr('模型 ID') }}</dt>
          <dd>{{ m.upstream }}</dd>
          <dt>{{ tr('接口地址') }}</dt>
          <dd>{{ destination(m) }}</dd>
          <template v-if="m.tested"
            ><dt>{{ tr('最近测试') }}</dt>
            <dd>{{ dateTime(m.tested) }}</dd></template
          >
          <dt>{{ tr('密钥') }}</dt>
          <dd>{{ configured(m) ? tr('已配置') : tr('未配置') }}</dd>
          <template v-if="m.features">
            <dt>{{ tr('默认能力') }}</dt>
            <dd class="capabilities">
              <span>{{ tr('深度思考') }}{{ m.features.thinking ? tr('开') : tr('关') }}</span>
              <span>{{ tr('联网搜索') }}{{ m.features.webSearch ? tr('开') : tr('关') }}</span>
            </dd>
          </template>
          <template v-if="m.capabilities?.basic">
            <dt>{{ tr('测试结果') }}</dt>
            <dd class="capabilities">
              <span v-for="(name, key) in capabilities" :key="key">{{ name }}{{ result(m, key) }}</span>
            </dd>
          </template>
          <template v-else>
            <dt>{{ tr('模型能力') }}</dt>
            <dd>{{ tr('未验证') }}</dd>
          </template>
        </dl>
        <p v-if="m.failure" class="error" role="status">{{ tr(m.failure) }}</p>
        <button class="history" @click="show('calls', m.id)">
          {{ tr('调用记录') }}<ArrowUpRight />
        </button>
      </div>
      <div v-if="!data!.archived" class="commands-row">
        <button @click="dialog = { action: 'edit', entry: m }">{{ tr('编辑') }}</button>
        <button @click="dialog = { action: 'reuse', entry: m }">{{ tr('复用配置添加') }}</button>
        <button
          v-if="configured(m) && expanded === m.id"
          @click="dialog = { action: 'clear', entry: m }"
        >
          {{ tr('清除密钥') }}
        </button>
        <button v-if="shared(m.connection).length > 1" @click="dialog = { action: 'rotate', entry: m }">
          {{ tr('更换共用密钥') }}
        </button>
        <button
          class="outline test-model"
          :disabled="
            blocked ||
            testing.has(m.id) ||
            !m.enabled ||
            !configured(m) ||
            modelState(m) === tr('地址未获准')
          "
          @click="requestTest(m)"
        >
          {{ tr('测试模型') }}
        </button>
      </div>
    </article>
  </div>
  <ConfirmAction
    v-if="disableDefault"
    :title="tr('停用默认模型？')"
    :action="tr('停用并关闭 Pi')"
    @confirm="toggle(disableDefault, true)"
    @close="disableDefault = undefined"
  >
    {{ tr('本项目 Pi 会一并关闭。如需保留服务，请先选择其他默认模型。') }}
  </ConfirmAction>
  <ConfigForm
    v-if="dialog && !data!.archived"
    v-bind="dialog"
    @close="dialog = undefined"
    @saved="saved"
  />
  <ConfirmAction
    v-if="probeRequest"
    :title="tr('测试 {0}？', probeRequest.name)"
    :action="tr('发送测试')"
    @close="probeRequest = undefined"
    @confirm="test(probeRequest)"
  >
    {{ tr('仅向') }}
    {{ probeRequest.destination }} {{ tr('发送合成样例，测试基础响应、流式、工具和识图能力。') }}
  </ConfirmAction>
</template>
<style scoped>
.setup {
  margin-bottom: var(--s4);
  flex-wrap: wrap;
  gap: var(--s3);
  color: var(--muted-ink);
}
.no-key {
  margin-bottom: var(--s4);
  color: var(--muted-ink);
}
.running {
  color: var(--green);
}
.setup button:not(.primary) {
  color: var(--ink);
}
.model-stack {
  display: grid;
  gap: var(--s4);
}
.model {
  padding-block: var(--s4);
  scroll-margin-block: var(--s4);
}
.model-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(188px, 24%) 98px 60px 96px;
  gap: var(--s4);
  align-items: center;
}
.model-title {
  justify-content: start;
  text-align: left;
  white-space: normal;
  padding-inline: var(--s2);
  margin-left: calc(-1 * var(--s2));
  min-width: 0;
}
.model-title b {
  overflow-wrap: anywhere;
  font-size: var(--reading);
  font-weight: var(--strong);
}
.model-title svg {
  color: var(--sub);
  width: 16px;
  height: 16px;
  transition: transform var(--fast);
}
.model-title[aria-expanded='true'] svg {
  transform: rotate(90deg);
}
.protocol {
  color: var(--sub);
  overflow-wrap: anywhere;
}
.default {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--s1);
  font-weight: var(--medium);
}
.default button {
  color: var(--accent);
  padding-inline: var(--s1);
  min-width: var(--touch);
}
.default svg,
.history svg {
  width: 16px;
  height: 16px;
  color: var(--sub);
}
.set-default {
  padding-inline: var(--s2);
}
.model-switch {
  padding: var(--s2);
}
.model-detail {
  margin-block: var(--s3);
  padding: var(--s4) var(--s4) var(--s2);
  border-radius: var(--r2);
  background: var(--sidebar);
}
dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--s2) var(--s4);
  margin: 0;
}
dt {
  color: var(--sub);
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.capabilities {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s1) var(--s4);
}
.history {
  margin: var(--s2) 0 0 calc(-1 * var(--s2));
  padding-inline: var(--s2);
  font-weight: var(--regular);
}
@container (min-width: 820px) {
  .model-detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    padding-block: var(--s4);
  }
  dl {
    grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr);
    padding-right: var(--s4);
  }
  .model-detail .error {
    grid-column: 1 / -1;
  }
  .history {
    grid-area: 1 / 2 / 2 / 3;
    margin: 0;
  }
}
.commands-row {
  margin-top: var(--s3);
  margin-left: calc(-1 * var(--s2));
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--s1) var(--s2);
}
.commands-row button {
  font-weight: var(--regular);
  padding-inline: var(--s2);
  color: var(--muted-ink);
}
.commands-row .test-model {
  margin-left: auto;
  padding-inline: var(--s4);
  color: var(--ink);
  font-weight: var(--medium);
}
@container (max-width:760px) {
  .model-row {
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: var(--s1) var(--s3);
  }
  .model-title {
    grid-column: 1 / 3;
  }
  .model-switch {
    grid-column: 3;
    grid-row: 1;
    justify-self: end;
    padding-inline: 0;
    min-width: var(--touch);
  }
  .default,
  .set-default {
    justify-self: end;
  }
  .set-default {
    padding-inline: 0;
  }
}
@container (max-width:540px) {
  .model-row {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0 var(--s2);
  }
  .model-title {
    grid-column: 1;
  }
  .model-switch {
    grid-column: 2;
  }
  .protocol {
    grid-column: 1 / -1;
    padding-block: var(--s1) var(--s2);
  }
  .commands-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    margin-inline: 0;
    gap: var(--s1) var(--s2);
  }
  .commands-row button {
    background: var(--sidebar);
    min-height: var(--touch);
    padding-inline: var(--s1);
  }
  .commands-row .test-model {
    width: 100%;
    padding-inline: var(--s1);
  }
  .commands-row .test-model:nth-child(odd) {
    grid-column: 1 / -1;
  }
  .model-detail {
    padding-inline: var(--s3);
  }
  dl {
    gap: var(--s2) var(--s3);
  }
}
</style>
