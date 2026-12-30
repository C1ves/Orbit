<script setup lang="ts">
import { useId } from 'vue'
const id = useId()
</script>

<template>
  <svg class="folder-art" viewBox="0 0 240 166" fill="none" aria-hidden="true">
    <defs>
      <linearGradient :id="id + '-front'" x1="0" y1="0" x2="0.7" y2="1">
        <stop stop-color="#a8adff" />
        <stop offset="1" stop-color="#5452cf" />
      </linearGradient>
      <linearGradient :id="id + '-orbit'">
        <stop stop-color="#898cda" />
        <stop offset=".46" stop-color="#e0e4ff" />
        <stop offset="1" stop-color="#797bd9" />
      </linearGradient>
    </defs>
    <ellipse cx="120" cy="147" rx="54" ry="5" fill="currentColor" opacity=".08" />
    <path
      d="M12 87a108 33 0 0 1 216 0"
      transform="rotate(-19 120 87)"
      stroke="#8484df"
      stroke-width="1.5"
    />
    <path
      d="M60 62a10 10 0 0 1 10-10h30q5 0 9 5l7 7h52a10 10 0 0 1 10 10v47a10 10 0 0 1-10 10H72a10 10 0 0 1-10-10Z"
      fill="#4344ad"
    />
    <g class="papers">
      <rect x="79" y="43" width="68" height="76" rx="6" transform="rotate(-12 79 43)" fill="#c3ccff" />
      <g transform="rotate(10 137 73)">
        <rect x="104" y="24" width="63" height="85" rx="6" fill="#fbfbff" stroke="#d0d6fb" />
        <rect x="115" y="39" width="18" height="4" rx="2" fill="#7273d9" />
        <path d="M116 52h36m-36 9h28" stroke="#c1c9ee" stroke-width="3" stroke-linecap="round" />
      </g>
    </g>
    <path
      d="M56 84q-1-9 8-9h112q9 0 8 9l-6 39q-1 9-11 9H73q-10 0-11-9Z"
      :fill="'url(#' + id + '-front)'"
      stroke="#abafff"
    />
    <path
      d="M228 87a108 33 0 0 1-216 0"
      transform="rotate(-19 120 87)"
      :stroke="'url(#' + id + '-orbit)'"
      stroke-width="2.5"
    />
    <circle cx="204" cy="83" r="7" :fill="'url(#' + id + '-front)'" />
  </svg>
</template>

<style scoped>
.folder-art {
  width: clamp(168px, 28cqw, 224px);
  height: auto;
  color: var(--accent);
  flex: none;
}
@media (prefers-reduced-motion: no-preference) {
  .papers {
    transform-origin: 120px 105px;
    transition: transform var(--settle) var(--spring);
  }
  :root:not([data-motion='reduce']) .library-empty:has(button:is(:hover, :focus-visible)) .papers {
    transform: translateY(-7px) rotate(3deg);
  }
  .drop-overlay .papers {
    animation: file-arrival var(--settle) var(--ease);
  }
  @keyframes file-arrival {
    from {
      opacity: 0.6;
      transform: translateY(-12px) rotate(5deg);
    }
  }
}
</style>
