<script setup lang="ts">
import { language, setLanguage, tr } from '../i18n'

import { ref, nextTick } from 'vue'
import { CaseSensitive, Activity, Check } from '@lucide/vue'
import { useActionPopup } from './actionPopup'
import { size, sizes, minimal, setDisplay, reducedMotion } from './display'
const open = ref(false)
const { trigger, panel, key, id } = useActionPopup(open, 'bottom', {
  align: 'end',
  minWidth: 300,
  maxHeight: 390,
})
async function reset() {
  setDisplay('normal', false)
  await nextTick()
  panel.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
}
function move(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll('button')]
  const i = buttons.indexOf(event.target as HTMLButtonElement)
  if (i < 0) return
  event.preventDefault()
  buttons[(i + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length].focus()
}
</script>
<template>
  <div class="display-options" @keydown="key" @click.stop>
    <button
      type="button"
      ref="trigger"
      class="icon"
      :aria-label="tr('显示设置')"
      :title="tr('显示设置')"
      :aria-controls="open ? id : undefined"
      :aria-expanded="open"
      @click="open = !open"
    >
      <CaseSensitive />
    </button>
    <section
      v-if="open"
      ref="panel"
      :id="id"
      class="popover display-pop"
      role="group"
      :aria-label="tr('显示设置')"
      data-orbit-popup
      popover="manual"
    >
      <label class="row language">
        <strong>{{ tr('语言') }}</strong>
        <select
          class="push"
          :value="language"
          @change="setLanguage(($event.target as HTMLSelectElement).value as typeof language)"
        >
          <option value="system">{{ tr('跟随系统') }}</option>
          <option value="zh-CN" lang="zh-CN">简体中文</option>
          <option value="en" lang="en">English</option>
        </select>
      </label>
      <div class="row">
        <strong>{{ tr('界面字号') }}</strong>
        <button
          type="button"
          class="push text restore"
          :disabled="size === 'normal' && !minimal"
          @click="reset"
        >
          {{ tr('恢复默认') }}
        </button>
      </div>
      <div
        class="font-presets"
        role="group"
        :aria-label="tr('界面字号')"
        :style="{ '--selected': sizes.findIndex((s) => s.value === size) }"
        @keydown="move"
      >
        <button
          v-for="option in sizes"
          :key="option.value"
          type="button"
          :aria-pressed="option.value === size"
          @click="setDisplay(option.value, minimal)"
          :title="option.name + ' · ' + option.percent + '%'"
        >
          <span aria-hidden="true" :style="{ fontSize: option.percent / 5 + 'px' }">A</span
          >{{ option.name }}
        </button>
      </div>
      <button
        type="button"
        class="motion-toggle"
        role="switch"
        :aria-checked="minimal"
        :aria-label="tr('减少动态效果')"
        @click="setDisplay(size, !minimal)"
      >
        <Activity />{{ tr('减少动态效果')
        }}<span class="switch push"
          ><i><Check v-if="minimal" /></i
        ></span>
      </button>
      <small>{{
        reducedMotion && !minimal ? tr('已跟随系统减少动态效果') : tr('仅影响此设备，不改变文档原始格式')
      }}</small>
    </section>
  </div>
</template>
<style scoped>
.language select {
  width: auto;
  padding: 5px 8px;
  font: inherit;
  color: inherit;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 8px;
}
.display-options {
  display: flex;
  align-items: center;
  flex: none;
}
.display-options > button[aria-expanded='true'] {
  color: var(--accent);
  background: var(--active);
}
.display-options > button > svg {
  width: 20px;
  height: 20px;
}
.display-options .display-pop {
  padding: 12px 16px 16px;
  display: grid;
  gap: 10px;
  color: var(--ink);
  font-size: var(--body);
  overflow: auto;
}
.display-pop strong {
  font-weight: 600;
}
.display-options .display-pop .restore {
  flex: none;
  width: auto;
  padding: 2px;
  min-height: 26px;
  font-size: var(--caption);
}
.font-presets {
  position: relative;
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  background: var(--choice-track);
  padding: 4px;
  border-radius: 12px;
  gap: 2px;
}
.font-presets::before {
  content: '';
  position: absolute;
  inset: 4px auto 4px 4px;
  width: calc((100% - 14px) / 4);
  border-radius: 8px;
  background: var(--choice);
  box-shadow: var(--choice-shadow);
  translate: calc(var(--selected) * (100% + 2px)) 0;
  pointer-events: none;
}
@media (prefers-reduced-motion: no-preference) {
  .font-presets::before {
    transition: translate 210ms var(--ease);
  }
}
.display-pop .font-presets button {
  position: relative;
  display: grid;
  justify-content: center;
  margin: 0;
  gap: 3px;
  min-width: 0;
  padding: 7px 2px;
  font-size: var(--tiny);
  color: var(--muted-ink);
  border-radius: 8px;
}
.font-presets button span {
  line-height: 27px;
  letter-spacing: -0.04em;
  font-weight: 500;
}
.display-pop .font-presets button[aria-pressed='true'] {
  background: transparent;
  color: var(--accent);
  font-weight: 600;
}
.display-pop .motion-toggle {
  padding: 3px 0;
  gap: 8px;
  font-size: var(--body);
  justify-content: flex-start;
}
.display-pop .motion-toggle:hover {
  background: transparent;
  color: var(--accent);
}
.switch {
  display: flex;
  align-items: center;
  width: 32px;
  height: 19px;
  border-radius: 20px;
  background: var(--focus-ink);
  padding: 3px;
  transition: background var(--normal);
}
.switch i {
  border-radius: 50%;
  background: var(--surface);
  width: 13px;
  height: 13px;
  box-shadow: var(--card-shadow);
  display: grid;
  place-items: center;
  transition: translate var(--normal) var(--ease);
}
.switch svg {
  width: 10px;
  height: 10px;
  color: var(--accent);
  stroke-width: 3;
}
[aria-checked='true'] .switch {
  background: var(--accent);
}
[aria-checked='true'] .switch i {
  translate: 13px 0;
}
.display-pop small {
  font-size: var(--tiny);
  line-height: 1.55;
  color: var(--muted-ink);
}
</style>
