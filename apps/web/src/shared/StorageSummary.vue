<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref } from 'vue'
import type { OpsStorage } from '@orbit/contracts'
import { bytes } from '../admin/format'
import UsageRing from './UsageRing.vue'

const props = defineProps<{ stats: OpsStorage; quota: number }>()
const free = computed(() => Math.max(0, props.quota - props.stats.bytes))
const values = computed(() => [props.stats.current, props.stats.history, props.stats.trash, free.value])
const labels = ['当前版本', '历史版本', '回收站', '可用空间']
const active = ref<number>()
const used = computed(() => {
  const n = (props.stats.bytes / props.quota) * 100
  if (n > 0 && n < 1) return '<1%'
  if (n > 99 && n < 100) return '>99%'
  return Math.round(n) + '%'
})
</script>
<template>
  <section class="storage" :aria-label="tr('项目存储')">
    <div class="storage-top">
      <div class="capacity">
        <strong>{{ bytes(stats.bytes) }}</strong><span> / {{ bytes(quota) }}</span>
      </div>
      <slot />
    </div>
    <div class="distribution">
      <div
        role="progressbar"
        :aria-label="tr('文件占用')"
        :aria-valuemax="quota"
        aria-valuemin="0"
        :aria-valuenow="Math.min(stats.bytes, quota)"
        :aria-valuetext="bytes(stats.bytes) + ' / ' + bytes(quota)"
      >
        <UsageRing :values="values" :active="active"
          ><strong>{{ used }}</strong
          ><span>{{ tr('已使用') }}</span></UsageRing
        >
      </div>
      <ul class="breakdown" @mouseleave="active = undefined">
        <li
          v-for="(label, i) of labels"
          :key="label"
          @mouseenter="active = i"
          :title="values[i].toLocaleString() + ' B'"
        >
          <i :style="{ backgroundColor: 'var(--chart-' + i + ')' }"></i>
          <span>{{ tr(label) }}</span>
          <b>{{ bytes(values[i]) }}</b>
        </li>
      </ul>
    </div>
  </section>
</template>
<style scoped>
.storage {
  container: storage/inline-size;
  width: 100%;
  color: var(--ink);
  font-size: var(--body);
  font-variant-numeric: tabular-nums;
  margin: var(--s3) 0 var(--s6);
}
.storage-top,
.distribution {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s3);
}
.storage-top {
  flex-wrap: wrap;
}
.capacity {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
}
.storage strong {
  font-weight: var(--strong);
  font-size: 1.375rem;
  line-height: 1.4;
  letter-spacing: -0.035em;
}
.capacity span,
.usage-ring span {
  color: var(--sub);
}
.distribution {
  --ring-size: clamp(124px, 27cqi, 156px);
  margin-top: var(--s4);
  gap: clamp(24px, 6cqi, 60px);
  background: var(--canvas);
  border-radius: var(--r3);
  justify-content: flex-start;
  padding: var(--s5) clamp(20px, 5cqi, 40px);
}
.usage-ring strong {
  font-size: clamp(1.45rem, 5cqi, 1.75rem);
  line-height: 1.15;
}
.breakdown {
  margin: 0;
  padding: 0;
  list-style: none;
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 4px;
}
.breakdown li {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-height: 30px;
}
.breakdown i {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: none;
}
.breakdown li:last-child i {
  box-shadow: inset 0 0 0 1px var(--control);
}
.breakdown b {
  margin-left: auto;
  font-weight: var(--medium);
}
@container storage (min-width:760px) {
  .breakdown {
    grid-template-columns: 1fr 1fr;
    gap: var(--s5) 9%;
  }
  .breakdown li {
    display: grid;
    grid-template-columns: auto 1fr;
    row-gap: var(--s1);
  }
  .breakdown b {
    margin: 0;
    grid-column: 2;
    font-size: var(--title);
  }
  .breakdown span {
    color: var(--sub);
  }
}
@container storage (max-width:420px) {
  .distribution {
    --ring-size: 112px;
    padding: var(--s4);
    gap: var(--s4);
  }
  .breakdown {
    font-size: var(--caption);
  }
  .breakdown li {
    gap: 6px;
  }
}
@container storage (max-width:330px) {
  .distribution {
    flex-direction: column;
    gap: var(--s2);
  }
  .breakdown {
    width: 100%;
    font-size: var(--body);
  }
  .storage strong {
    font-size: 1.25rem;
  }
  .usage-ring strong {
    font-size: 1.375rem;
  }
  .breakdown li {
    min-height: 26px;
  }
}
</style>
