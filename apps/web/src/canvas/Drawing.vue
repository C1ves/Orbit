<script setup lang="ts">
import {
  Group as VGroup,
  Rect as VRect,
  Ellipse as VEllipse,
  Text as VText,
  Line as VLine,
  Arrow as VArrow,
} from 'vue-konva'
import { computed } from 'vue'
import type { Shape } from './model'
import { penTension } from './eraser'
const { s, linked } = defineProps<{
  s: Shape
  selected: boolean
  editing: boolean
  dark: boolean
  linked?: boolean
}>()
const ink = '#283451'
const textBox = computed(() => {
  const centered = s.kind === 'rect' || s.kind === 'ellipse'
  // Constrain an ellipse label to the inscribed rectangle, leaving the
  // curved edges and a possible linked-task badge clear of the text.
  const x = s.kind === 'ellipse' ? Math.max(12, s.w * 0.15) : 12
  const y = s.kind === 'ellipse' ? Math.max(11, s.h * 0.15) : s.kind === 'text' ? 9 : 11
  return {
    x,
    y,
    width: Math.max(1, s.w - 2 * x),
    height: Math.max(1, s.h - 2 * y - (linked ? 30 : 0)),
    align: centered ? 'center' : 'left',
    verticalAlign: centered ? 'middle' : 'top',
  }
})
</script>
<template>
  <VGroup :config="{ x: s.at.x, y: s.at.y, name: s.id }">
    <VRect
      v-if="selected"
      :config="{
        x: -1,
        y: -1,
        width: s.w + 2,
        height: s.h + 2,
        stroke: dark ? '#a8b8ff' : '#4b49c8',
        strokeWidth: 1.5,
        strokeScaleEnabled: false,
        cornerRadius: 4,
        listening: false,
      }"
    />
    <template v-if="s.kind === 'pen'">
      <VLine
        v-for="(path, i) in s.paths ?? [s.points]"
        :key="i"
        :config="{
          points: path,
          stroke: '#535fd5',
          strokeWidth: 3,
          tension: s.paths ? 0 : penTension,
          lineJoin: 'round',
          lineCap: 'round',
          hitStrokeWidth: 15,
        }"
      />
    </template>
    <VArrow
      v-else-if="s.kind === 'arrow'"
      :config="{
        points: s.points,
        stroke: '#6676a0',
        fill: '#6676a0',
        strokeWidth: 2.5,
        pointerLength: 11,
        pointerWidth: 10,
        hitStrokeWidth: 15,
      }"
    />
    <template v-else>
      <VEllipse
        v-if="s.kind === 'ellipse'"
        :config="{
          x: s.w / 2,
          y: s.h / 2,
          radiusX: s.w / 2,
          radiusY: s.h / 2,
          fill: s.fill,
          stroke: '#7886a8',
          strokeWidth: 1.5,
        }"
      />
      <VRect
        v-else
        :config="{
          width: s.w,
          height: s.h,
          fill: s.kind === 'text' ? '#ffffff01' : s.fill,
          cornerRadius: s.kind === 'note' ? 5 : 12,
          stroke: s.kind === 'rect' ? '#7886a8' : undefined,
          strokeWidth: 1.5,
          shadowColor: dark ? '#000' : '#293357',
          shadowOpacity: s.kind === 'note' ? (dark ? 0.36 : 0.14) : 0,
          shadowBlur: 12,
          shadowOffsetY: 4,
        }"
      />
      <VText
        v-if="!editing"
        :config="{
          ...textBox,
          text: s.text,
          fontFamily: 'Microsoft YaHei, sans-serif',
          fontSize: s.kind === 'text' ? 20 : 16,
          fill: s.kind === 'text' && dark ? '#f5f5fa' : s.text ? ink : '#69748a',
          lineHeight: 1.5,
          ellipsis: true,
          wrap: 'char',
          listening: false,
        }"
      />
    </template>
  </VGroup>
</template>
