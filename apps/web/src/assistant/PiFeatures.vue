<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, ref } from 'vue'
import { Brain, Globe, Check } from '@lucide/vue'
import type { PiFeatures } from '@orbit/contracts'
import { useFloatingPanel } from '../shared/floating'
const props = defineProps<{ features: PiFeatures; tools: boolean; busy: boolean }>()
defineEmits<{ toggle: [name: keyof PiFeatures] }>()
const open = ref(false),
  trigger = ref<HTMLButtonElement>(),
  panel = ref<HTMLDivElement>()
useFloatingPanel(trigger, panel, { placement: 'top', minWidth: 224 }, () => {
  open.value = false
})
const items = computed(() => [
  {
    id: 'thinking' as const,
    label: tr('深度思考'),
    icon: Brain,
    enabled: props.features.thinking,
    available: true,
  },
  {
    id: 'webSearch' as const,
    label: tr('联网搜索'),
    icon: Globe,
    enabled: props.tools && props.features.webSearch,
    available: props.tools,
  },
])
const summary = computed(() =>
  items.value
    .map((i) => i.label + (!i.available ? tr('不可用') : i.enabled ? tr('已开启') : tr('已关闭')))
    .join('，'),
)
function close() {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}
async function show() {
  if (open.value) return close()
  open.value = true
  await nextTick()
  panel.value?.querySelector('button')?.focus({ preventScroll: true })
}
function move(direction: number) {
  const list = Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])
  const i = list.findIndex((b) => b === document.activeElement)
  list[(i + direction + list.length) % list.length]?.focus({ preventScroll: true })
}
</script>
<template>
  <div class="capabilities">
    <button
      v-for="item of items"
      :key="item.id"
      class="feature"
      :disabled="busy || !item.available"
      :aria-pressed="item.enabled"
      :title="item.available ? item.label : tr('模型未通过工具测试')"
      @click="$emit('toggle', item.id)"
    >
      <component :is="item.icon" />{{ item.label }}
    </button>
    <button
      class="compact"
      ref="trigger"
      :title="summary"
      :aria-label="summary"
      :aria-expanded="open"
      @click="show"
      @keydown.up.prevent="show"
      @keydown.down.prevent="show"
      :disabled="busy"
    >
      <component v-for="item in items" :key="item.id" :is="item.icon" :class="{ on: item.enabled }" />
    </button>
    <div
      v-if="open"
      class="feature-menu"
      popover="manual"
      ref="panel"
      role="group"
      :aria-label="tr('思考与联网')"
      @keydown.esc.stop.prevent="close"
      @keydown.down.prevent="move(1)"
      @keydown.up.prevent="move(-1)"
    >
      <button
        v-for="item of items"
        :key="item.id"
        role="switch"
        :aria-checked="item.enabled"
        :disabled="busy || !item.available"
        @click="$emit('toggle', item.id)"
      >
        <component :is="item.icon" />{{ item.label }} <Check v-if="item.enabled" class="push" /><span
          v-if="!item.available"
          class="push"
          >{{ tr('不可用') }}</span
        >
      </button>
    </div>
  </div>
</template>
<style scoped>
.capabilities {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.feature,
.compact {
  min-height: 32px;
  border-radius: var(--r2);
  gap: 6px;
  padding-inline: var(--s2);
  font-weight: var(--regular);
  color: var(--sub);
  font-size: var(--caption);
}
.feature[aria-pressed='true'],
.compact[aria-expanded='true'] {
  background: var(--choice-track);
  color: var(--ink);
}
.compact {
  display: none;
}
.capabilities svg {
  width: 16px;
  height: 16px;
}
.feature-menu {
  position: fixed;
  inset: auto;
  margin: 0;
  overflow: auto;
  background: var(--surface);
  color: var(--ink);
  padding: var(--menu-inset);
  border: 1px solid var(--line);
  border-radius: var(--r3);
  box-shadow: var(--shadow-popover);
}
.feature-menu button {
  justify-content: flex-start;
  width: 100%;
  gap: 12px;
  min-height: max(var(--menu-item), 44px);
  font-weight: var(--regular);
}
.feature-menu button + button {
  margin-top: 4px;
}
.feature-menu button[aria-checked='true'] {
  color: var(--ink);
}
@container (max-width:700px) {
  .feature {
    display: none;
  }
  .compact {
    display: flex;
    padding-inline: 6px;
    gap: 4px;
  }
  .compact svg {
    opacity: 0.55;
  }
  .compact .on {
    color: var(--accent);
    opacity: 1;
  }
}
@container (max-width:350px) {
  .compact {
    padding-inline: 4px;
    gap: 2px;
  }
  .compact svg {
    width: 15px;
    height: 15px;
  }
}
@media (max-width: 759px), (pointer: coarse) {
  .compact,
  .feature {
    min-height: var(--touch);
  }
}
</style>
