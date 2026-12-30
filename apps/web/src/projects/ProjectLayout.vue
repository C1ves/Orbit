<script setup lang="ts">
import { tr } from '../i18n'

import { useProject } from './useProject'
import Workspace from './Workspace.vue'
import { board } from './data'
useProject()
</script>
<template>
  <Workspace
    v-if="board"
    :key="board.project.epoch + ':' + board.project.access_epoch"
    v-bind="$attrs"
  />
  <div v-else class="center">{{ tr('正在载入项目…') }}</div>
</template>
