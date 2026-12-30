<script setup lang="ts">
import { tr } from '../../i18n'

import { computed } from 'vue'
import { agentScopes } from '../../labels'
import { type AgentScope } from '@orbit/contracts'

const props = defineProps<{ scopes: AgentScope[]; concise?: boolean }>()
// The resource is already named in the left column of the access preview.
const actions: Record<AgentScope, string> = {
  get 'tasks:read'() {
    return tr('查看')
  },
  get 'comments:write'() {
    return tr('评论')
  },
  get 'tasks:work'() {
    return tr('开始和提交本人任务')
  },
  get 'tasks:create'() {
    return tr('创建')
  },
  get 'tasks:assign'() {
    return tr('指派和调整待处理任务')
  },
  get 'members:read'() {
    return tr('查询在项目中的成员')
  },
  get 'documents:read'() {
    return tr('读取正文和历史')
  },
  get 'documents:create'() {
    return tr('新建')
  },
  get 'documents:propose'() {
    return tr('提出修订')
  },
  get 'canvases:read'() {
    return tr('查看白板对象')
  },
  get 'files:read'() {
    return tr('检索和下载各版本')
  },
  get 'files:upload'() {
    return tr('上传')
  },
  get 'files:revise'() {
    return tr('为可管理的文件发布新版')
  },
}
const areas = [
  ['任务', ['tasks:read', 'comments:write', 'tasks:create', 'tasks:work', 'tasks:assign']],
  ['成员', ['members:read']],
  ['文档', ['documents:read', 'documents:create', 'documents:propose']],
  ['白板', ['canvases:read']],
  ['文件', ['files:read', 'files:upload', 'files:revise']],
] as const satisfies readonly (readonly [string, readonly AgentScope[]])[]
const rows = computed(() =>
  areas.flatMap(([label, keys]) => {
    const names = props.concise ? actions : agentScopes
    const values = keys.filter((key) => props.scopes.includes(key)).map((key) => names[key])
    return values.length ? [{ label: tr(label), value: values.join(props.concise ? '、' : '，') }] : []
  }),
)
</script>
<template>
  <dl class="grant-scopes">
    <template v-for="row in rows" :key="row.label">
      <dt>{{ row.label }}</dt>
      <dd>{{ row.value }}</dd>
    </template>
  </dl>
</template>
