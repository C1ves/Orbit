<script setup lang="ts">
import { tr } from '../i18n'

import { skills } from '../labels'
import { type Mode } from '@orbit/contracts'
import { ArrowUpRight } from '@lucide/vue'
import { modes, useProjectPi } from '../assistant/useProjectPi'
const {
  data,
  settings,
  live,
  current,
  models,
  modelName,
  pending,
  success,
  save,
  enableOpen,
  destinations,
  show,
  canEnable,
} = useProjectPi()
function setMode(value: Mode) {
  if (value === settings.value.mode) return
  if (value === 'live') enableOpen.value = true
  else void save('mode', value)
}
function feedback(key: string) {
  return pending.value.has(key) ? tr('保存中…') : success.value === key ? tr('已保存') : ''
}
</script>
<template>
  <div class="preferences">
    <section class="admin-panel">
      <div class="panel-title">
        <h2>{{ tr('运行模式') }}</h2>
        <small class="push" role="status">{{ feedback('mode') }}</small>
      </div>
      <div class="segments mode" role="group" :aria-label="tr('运行模式')">
        <button
          v-for="(label, k) in modes"
          :key="k"
          :disabled="data!.archived || pending.has('mode') || (k === 'live' && !canEnable)"
          :aria-pressed="settings.mode === k"
          @click="setMode(k)"
        >
          {{ label }}
        </button>
      </div>
      <div class="service-config">
        <button class="setting target" @click="show('models', current?.id)">
          <span>{{ tr('默认模型') }}</span>
          <b class="push">{{
            current ? modelName(current.id) : models.length ? tr('选择模型') : tr('添加模型')
          }}</b>
          <ArrowUpRight />
        </button>
        <p v-if="live && destinations">
          <span>{{ tr('接收方') }}</span><span>{{ destinations }}</span>
        </p>
        <button
          class="setting"
          role="switch"
          :aria-label="tr('允许成员切换模型')"
          :aria-checked="settings.selectable"
          :disabled="data!.archived || pending.has('selectable')"
          @click="save('selectable', !settings.selectable)"
        >
          {{ tr('允许成员切换模型') }}
          <small class="push" role="status">{{ feedback('selectable') }}</small>
          <span class="switch-track" aria-hidden="true"></span>
        </button>
      </div>
    </section>
    <section class="admin-panel">
      <div class="panel-title">
        <h2>{{ tr('技能') }}</h2>
      </div>
      <button
        v-for="(name, k) in skills"
        :key="k"
        class="setting"
        role="switch"
        :aria-label="name"
        :aria-checked="settings.skills.includes(k)"
        :disabled="data!.archived || pending.has('skill-' + k)"
        @click="save('skill-' + k, { name: k, enabled: !settings.skills.includes(k) })"
      >
        {{ name }}<small class="push" role="status">{{ feedback('skill-' + k) }}</small>
        <span class="switch-track" aria-hidden="true"></span>
      </button>
    </section>
  </div>
</template>
<style scoped>
.preferences {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: var(--s6);
}
.panel-title {
  margin-bottom: var(--s3);
}
.mode {
  width: 100%;
}
.mode button {
  flex: 1;
  min-height: var(--s10);
}
.service-config {
  margin-top: var(--s4);
}
.setting,
.service-config p {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-height: 52px;
  margin-inline: calc(-1 * var(--s2));
  width: calc(100% + 16px);
  font-weight: var(--regular);
  padding-inline: var(--s2);
  text-align: left;
  white-space: normal;
}
.service-config p {
  justify-content: space-between;
  margin-block: var(--s1);
  color: var(--muted-ink);
  min-height: 32px;
}
.service-config p span:first-child,
.target span {
  flex: none;
}
.service-config p span:last-child,
.target b {
  text-align: right;
  overflow-wrap: anywhere;
}
.target b {
  font-weight: var(--medium);
}
.target svg {
  color: var(--sub);
  width: 16px;
  height: 16px;
}
@container (max-width: 720px) {
  .preferences {
    grid-template-columns: 1fr;
    gap: var(--s4);
  }
  .setting {
    min-height: 48px;
  }
  .mode button {
    min-height: var(--touch);
  }
  .setting small {
    min-width: 0;
    flex-shrink: 0;
  }
}
</style>
