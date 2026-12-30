import { computed, ref, watchEffect } from 'vue'
import ui from './en.json'
import server from './server.en.json'

const english: Record<string, string> = { ...ui, ...server }

type Preference = 'system' | 'zh-CN' | 'en'
const key = 'orbit-language'
function read(): Preference {
  try {
    const value = document.documentElement.dataset.orbitLanguage ?? localStorage.getItem(key)
    if (value === 'zh-CN' || value === 'en') return value
  } catch {
    /* Private browsing may disable storage. */
  }
  return 'system'
}
function systemLanguage() {
  const tag =
    typeof document === 'undefined'
      ? 'zh'
      : document.documentElement.dataset.systemLanguage || navigator.language
  return /^zh(?:-|$)/i.test(tag) ? 'zh-CN' : 'en'
}
export const language = ref<Preference>(read())
const system = ref(systemLanguage())
export const locale = computed(() => (language.value === 'system' ? system.value : language.value))

export function dateFormatter(options: Intl.DateTimeFormatOptions) {
  const formatter = computed(() => new Intl.DateTimeFormat(locale.value, options))
  return { format: (date: number | Date) => formatter.value.format(date) }
}

export function setLanguage(value: Preference) {
  language.value = value
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Keep the in-memory preference. */
  }
  if (import.meta.env.MODE === 'desktop') {
    document.documentElement.dataset.orbitLanguage = value
    void fetch('/__orbit/language/' + value, { method: 'POST' }).catch(() => {})
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('languagechange', () => {
    system.value = systemLanguage()
  })
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === key) language.value = read()
  })
  watchEffect(() => {
    document.documentElement.lang = locale.value
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute(
        'content',
        locale.value === 'en'
          ? 'A reliable, elegant workspace for small teams.'
          : '让每一个小团队，都能拥有专业、可靠且优雅的协作空间。',
      )
  })
}

// Translate only application strings, never text entered by users.
export function tr(source: string, ...args: unknown[]): string {
  if (!source) return ''
  let value = source
  if (locale.value === 'en') {
    if (Object.hasOwn(english, source)) value = english[source]
    else if (source.startsWith('初始化平台管理员 #'))
      value = english['初始化平台管理员 #'] + source.slice('初始化平台管理员 #'.length)
    else if (source.startsWith('单个文件不能超过 '))
      value = english['单个文件不能超过 '] + source.slice('单个文件不能超过 '.length)
  }
  return args.length ? value.replace(/\{(\d+)\}/g, (_, i) => String(args[i])) : value
}
