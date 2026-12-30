<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref, watch } from 'vue'
import type { PlatformPi } from '@orbit/contracts'
import { ChevronDown, ShieldCheck } from '@lucide/vue'
import Decision from '../projects/settings/Decision.vue'
import { api } from '../shared/api'
import { say } from '../shared/feedback'
import { useResource } from './useResource'
import LoadState from './LoadState.vue'

const { data, error, loading, reload } = useResource<PlatformPi>(() => '/admin')
const live = computed(() => data.value?.mode === 'live' && !data.value.forced)
const mode = ref<'on' | 'off' | 'hosts'>()
const hosts = ref<string[]>([])
const inherit = ref(false)
const expanded = ref(false)
const permitted = computed(
  () =>
    data.value?.trustedHosts.filter(
      (h) => data.value?.allowedHosts === null || data.value?.allowedHosts.includes(h),
    ) || [],
)
const changed = computed(
  () =>
    !!data.value &&
    (inherit.value !== (data.value.allowedHosts === null) ||
      (!inherit.value &&
        (permitted.value.length !== hosts.value.length ||
          hosts.value.some((h) => !permitted.value.includes(h))))),
)
function reset() {
  hosts.value = [...permitted.value]
  inherit.value = data.value?.allowedHosts === null
}
watch(data, reset, { immediate: true })
const decision = computed(() => {
  if (mode.value === 'hosts')
    return {
      title: tr('更新接收方范围'),
      action: tr('保存范围'),
      subject: inherit.value
        ? tr('使用部署者允许的全部主机')
        : hosts.value.length
          ? hosts.value.join('、')
          : tr('不允许任何主机'),
      impact: tr('所有项目将立即采用这个范围，未获允许的模型将停止调用和测试。现有配置和密钥保留。'),
    }
  return mode.value === 'on'
    ? {
        title: tr('允许全站使用 Pi'),
        action: tr('允许使用'),
        subject: tr('所有项目'),
        impact: tr('已启用 Pi 的项目可恢复对外调用，项目管理者可以测试模型。尚未开启的项目保持关闭。'),
      }
    : {
        title: tr('关闭全站 Pi'),
        action: tr('关闭 Pi'),
        subject: tr('所有项目'),
        impact: tr('所有项目将停止对外调用和模型测试。项目设置、密钥和本人历史对话保留。'),
      }
})
async function save(proof: { password?: string; factor?: string }) {
  if (proof.password) await api('/account/reauth', proof)
  await api(
    '/admin/settings',
    mode.value === 'hosts'
      ? { allowedHosts: inherit.value ? null : hosts.value }
      : { mode: mode.value === 'on' ? 'live' : 'off' },
  )
  say(tr('平台策略已更新'))
  reload()
}
</script>
<template>
  <LoadState v-if="!data" :loading="loading" :error="error" @retry="reload" />
  <section v-else class="ops-card platform-policy">
    <div class="panel-title">
      <h2>{{ tr('全站 Pi') }}</h2>
      <button
        role="switch"
        :aria-label="tr('全站 Pi')"
        :aria-checked="live"
        :disabled="data.forced || loading"
        @click="mode = live ? 'off' : 'on'"
      >
        {{ data.forced ? tr('部署者已停用') : live ? tr('允许项目使用') : tr('已关闭') }}
        <span class="track" />
      </button>
    </div>
    <div class="policy-status">
      <div>
        <span>{{ tr('已配置项目') }}</span><strong>{{ data.configuredProjects }}</strong>
      </div>
      <div>
        <span>{{ tr('已启用项目') }}</span><strong>{{ data.enabledProjects }}</strong>
      </div>
      <div>
        <span>{{ tr('主密钥') }}</span><strong :class="{ error: !data.keyReady }">{{
          data.keyReady ? tr('已就绪') : tr('未配置')
        }}</strong>
      </div>
    </div>
    <p class="error" role="status" v-if="live && !data.keyReady">
      {{ tr('请部署者配置 PI_MASTER_KEY 后再调用模型。') }}
    </p>
    <button class="policy-toggle" :aria-expanded="expanded" @click="expanded = !expanded">
      <ShieldCheck />{{ tr('模型接收方') }}
      <span class="push">{{ permitted.length }} / {{ data.trustedHosts.length }} {{ tr('个主机') }}</span
      ><ChevronDown />
    </button>
    <div v-if="expanded">
      <p v-if="!data.trustedHosts.length" class="muted">
        {{ tr('暂无受信任主机，请部署者检查 PI_TRUSTED_HOSTS。') }}
      </p>
      <template v-else>
        <label class="check"
          ><input type="checkbox" v-model="inherit" />{{ tr('沿用部署者允许的全部主机') }}</label
        >
        <div class="hosts">
          <label class="check" v-for="host in data.trustedHosts" :key="host">
            <input v-if="inherit" type="checkbox" checked disabled />
            <input v-else type="checkbox" :value="host" v-model="hosts" />
            <span>{{ host }}</span>
          </label>
        </div>
        <div class="row" v-if="changed">
          <button class="push" @click="reset">{{ tr('还原') }}</button>
          <button class="primary" @click="mode = 'hosts'">{{ tr('应用范围') }}</button>
        </div>
      </template>
    </div>
    <Decision
      v-if="mode"
      v-bind="decision"
      :danger="mode === 'off'"
      :commit="save"
      @close="mode = undefined"
    />
  </section>
</template>

<style scoped>
.platform-policy {
  max-width: 800px;
}
.platform-policy [role='switch'] {
  color: var(--ink);
  gap: var(--s3);
}
.track {
  width: 38px;
  height: 22px;
  display: block;
  border-radius: var(--pill);
  padding: 3px;
  background: var(--sub);
}
.track::before {
  content: '';
  display: block;
  background: white;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  transition: transform var(--fast);
}
[aria-checked='true'] .track {
  background: var(--green);
}
[aria-checked='true'] .track::before {
  transform: translateX(16px);
}
.policy-status {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--s2);
  padding: var(--s4) 0;
}
.policy-status strong {
  font-weight: var(--strong);
  font-size: 1.06rem;
  display: block;
  margin-top: var(--s1);
}
.policy-status span,
.policy-toggle span {
  color: var(--sub);
  font-weight: var(--regular);
}
.policy-toggle {
  width: 100%;
  padding-inline: 0;
  min-height: 44px;
  white-space: normal;
  margin-top: var(--s3);
}
.policy-toggle[aria-expanded='true'] svg:last-child {
  transform: rotate(180deg);
}
.hosts {
  padding: var(--s2) var(--s4);
  background: var(--frame);
  border-radius: var(--r2);
  margin-block: var(--s3);
}
.platform-policy .check {
  margin: 0;
  min-height: 44px;
  overflow-wrap: anywhere;
}
@container (max-width:400px) {
  .policy-status {
    grid-template-columns: 100%;
    gap: var(--s3);
  }
  .policy-status div {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .policy-status strong {
    margin-top: 0;
    font-size: var(--reading);
  }
}
</style>
