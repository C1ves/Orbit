<script setup lang="ts">
import { tr } from '../i18n'

import { computed, watchEffect, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import {
  ArrowDownToLine,
  ArrowUpRight,
  ChevronDown,
  LoaderCircle,
  LogIn,
  RotateCw,
  SquareTerminal,
} from '@lucide/vue'
import {
  releaseNames,
  supportsDeviceLogin,
  type ReleaseManifest,
  type ReleaseKind,
} from '@orbit/contracts'
import { press } from '../shared/press'
import ThemeToggle from '../shared/ThemeToggle.vue'
import DisplayOptions from '../shared/DisplayOptions.vue'
import OrbitArt from '../shared/OrbitArt.vue'
import LoginCommand from './LoginCommand.vue'

const supportsCli = supportsDeviceLogin(location)
const release = shallowRef<ReleaseManifest>()
const failed = ref(false)
const guideOpen = ref(false)
const cli = [
  { id: 'windows', label: 'Windows', format: 'ZIP' },
  { id: 'linux', label: 'Linux', format: 'TAR.GZ' },
] as const
const mode = ref<ReleaseKind | 'path'>('desktop')
const instruction = computed(() => {
  if (mode.value === 'desktop') return tr('在桌面版解压目录打开 PowerShell。')
  if (mode.value === 'windows') return tr('在 CLI 解压目录打开 PowerShell。')
  if (mode.value === 'linux') return tr('在 CLI 解压目录打开终端。')
  return tr('在终端运行命令。')
})
const methods = [
  {
    id: 'desktop',
    get label() {
      return tr('桌面版')
    },
  },
  { id: 'windows', label: 'Windows CLI' },
  { id: 'linux', label: 'Linux CLI' },
  {
    id: 'path',
    get label() {
      return tr('已加入 PATH')
    },
  },
] as const
const files = computed(() => release.value?.packages ?? {})
const names = computed(() => releaseNames(release.value?.version ?? ''))
const link = (kind: ReleaseKind) => '/downloads/' + names.value[kind]
const size = (kind: ReleaseKind) =>
  ((files.value[kind]?.bytes || 0) / 1024 / 1024).toFixed(1) + '\u00a0MB'
let abort: AbortController | undefined
async function load() {
  abort?.abort()
  abort = new AbortController()
  failed.value = false
  try {
    const res = await fetch('/downloads/manifest.json', {
      credentials: 'omit',
      redirect: 'error',
      signal: abort.signal,
    })
    if (!res.ok) throw Error()
    const info: ReleaseManifest = await res.json()
    if (!/^\d+\.\d+\.\d+$/.test(info.version) || !info.packages) throw Error()
    release.value = info
    const onLinux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)
    const order: ReleaseKind[] = onLinux
      ? ['linux', 'desktop', 'windows']
      : ['desktop', 'windows', 'linux']
    mode.value = order.find((id) => files.value[id]) ?? 'path'
  } catch {
    if (!abort.signal.aborted) failed.value = true
  }
}
const previous = document.title
watchEffect(() => {
  document.title = tr('下载 Orbit')
})
onMounted(() => {
  void load()
})
onBeforeUnmount(() => {
  document.title = previous
  abort?.abort()
})
</script>

<template>
  <div class="download-page" @click.capture="press">
    <header class="row">
      <a href="/" class="brand"><img src="/orbit.svg" alt="" />Orbit</a>
      <span class="push"></span>
      <DisplayOptions /><ThemeToggle />
      <a class="open-web" href="/">{{ tr('进入网页版') }}<ArrowUpRight /></a>
    </header>
    <main>
      <div :class="{ packages: release }">
        <section class="desktop-release" aria-labelledby="desktop-heading">
          <div class="desktop-body">
            <div class="showcase" aria-hidden="true">
              <svg viewBox="0 -125 460 500" fill="none" class="orbits">
                <g transform="rotate(-24 255 124)" stroke="currentColor">
                  <ellipse cx="255" cy="124" rx="180" ry="81" />
                  <ellipse cx="255" cy="124" rx="243" ry="121" />
                  <ellipse cx="255" cy="124" rx="310" ry="164" />
                </g>
                <g fill="currentColor">
                  <circle cx="104" cy="134" r="3" />
                  <circle cx="395" cy="138" r="4" />
                  <circle cx="143" cy="66" r="2" />
                  <circle cx="358" cy="207" r="2" />
                </g>
              </svg>
              <OrbitArt compact />
            </div>
            <div class="intro">
              <h1 id="desktop-heading">{{ tr('下载 Orbit') }}</h1>
              <span v-if="release" class="version">v{{ release.version }}</span>
            </div>
            <div v-if="failed" class="notice" role="alert">
              {{ tr('暂时无法获取下载信息') }}
              <button class="outline" @click="load"><RotateCw />{{ tr('重试') }}</button>
            </div>
            <p v-else-if="!release" role="status" class="notice">
              <LoaderCircle class="spinner" />{{ tr('正在获取可用版本…') }}
            </p>
            <template v-else-if="files.desktop">
              <p class="feature">
                Windows 10/11 x64 <span>{{ tr('免安装 ZIP ·') }} {{ size('desktop') }}</span>
              </p>
              <div class="primary-action">
                <a
                  class="portable-download"
                  :href="link('desktop')"
                  :download="names.desktop"
                  :aria-label="tr('下载 Windows 客户端')"
                  @click="mode = 'desktop'"
                >
                  <ArrowDownToLine />{{ tr('下载 Windows 版') }}
                </a>
                <div class="file-info">
                  <a
                    class="checksum"
                    :href="link('desktop') + '.sha256'"
                    :download="names.desktop + '.sha256'"
                    :aria-label="tr('下载 Windows 客户端 SHA-256 校验文件')"
                    >SHA-256</a
                  >
                  <button
                    type="button"
                    class="guide-toggle"
                    :aria-expanded="guideOpen"
                    aria-controls="portable-guide"
                    @click="guideOpen = !guideOpen"
                  >
                    {{ tr('使用说明') }}<ChevronDown />
                  </button>
                </div>
              </div>
            </template>
            <p v-else class="unavailable">{{ tr('此服务暂未提供 Windows 便携版。') }}</p>
          </div>
          <div v-if="files.desktop" v-show="guideOpen" id="portable-guide" class="portable-guide">
            <div>
              <p>
                <strong>{{ tr('启动') }}</strong><span
                  >{{ tr('完整解压 ZIP，双击') }} <code>Orbit.Desktop.exe</code>{{ tr('。') }}</span
                >
              </p>
              <p>
                <strong>{{ tr('升级') }}</strong><span>{{
                  tr('关闭旧版，将新版解压到新文件夹。')
                }}</span>
              </p>
            </div>
            <div>
              <p>
                <strong>{{ tr('命令行') }}</strong><span
                  >{{ tr('桌面版自带') }} <code>.\cli\orbit.exe</code>{{ tr('。') }}</span
                >
              </p>
              <p>
                <strong>{{ tr('运行时') }}</strong><span
                  >{{ tr('如有需要，')
                  }}<a
                    href="https://developer.microsoft.com/microsoft-edge/webview2/"
                    target="_blank"
                    rel="noopener noreferrer"
                    >{{ tr('从微软获取 WebView2') }}<ArrowUpRight /></a
                ></span>
              </p>
            </div>
          </div>
        </section>
        <div v-if="release" class="terminal">
          <section class="cli-release" aria-labelledby="cli-heading">
            <h2 id="cli-heading"><SquareTerminal />{{ tr('独立 CLI') }}</h2>
            <div class="builds">
              <template v-for="item in cli" :key="item.id">
                <div v-if="files[item.id]" class="cli-build">
                  <a
                    class="cli-file"
                    :href="link(item.id)"
                    :download="names[item.id]"
                    :aria-label="tr('下载 {0} CLI', item.label)"
                    @click="mode = item.id"
                  >
                    <span>{{ item.label }} <span>x64</span></span>
                    <small>{{ item.format }} · {{ size(item.id) }}</small>
                    <span class="get-file"><ArrowDownToLine />{{ tr('下载') }}</span>
                  </a>
                  <a
                    class="checksum"
                    :href="link(item.id) + '.sha256'"
                    :download="names[item.id] + '.sha256'"
                    :aria-label="tr('下载 {0} CLI SHA-256 校验文件', item.label)"
                    >SHA-256</a
                  >
                </div>
                <div v-else class="cli-missing">
                  <span>{{ item.label }} x64</span>{{ tr('本站暂未提供') }}
                </div>
              </template>
            </div>
          </section>
          <section class="cli-login" aria-labelledby="login-heading">
            <h2 id="login-heading"><LogIn />{{ tr('CLI 登录命令') }}</h2>
            <p v-if="!supportsCli" class="instruction" role="note">
              {{ tr('请使用 HTTPS 或本机回环地址访问 Orbit，再登录 CLI。') }}
            </p>
            <template v-else>
              <div class="methods segments" role="group" :aria-label="tr('选择命令运行环境')">
                <button
                  v-for="method in methods"
                  :key="method.id"
                  type="button"
                  :aria-pressed="mode === method.id"
                  @click="mode = method.id"
                >
                  {{ method.label }}
                </button>
              </div>
              <LoginCommand :mode="mode" />
              <p class="instruction">{{ instruction }} {{ tr('登录时核对项目和权限。') }}</p>
            </template>
          </section>
        </div>
      </div>
    </main>
  </div>
</template>
<style scoped src="./download.css"></style>
