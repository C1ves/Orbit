import { tr } from '../i18n'
export { randomUUID } from './uuid.ts'

export async function copyText(text: string) {
  // Respect a browser's explicit permission denial. The fallback is only
  // for browsers where the Clipboard API is unavailable.
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)

  // Use the active click without moving the selection or putting a second
  // copy of credentials into the DOM. Only handle this synchronous event.
  let copied = false
  function copy(event: ClipboardEvent) {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.clipboardData) return
    event.clipboardData.setData('text/plain', text)
    copied = true
  }
  document.addEventListener('copy', copy, true)
  try {
    if (!document.execCommand?.('copy') || !copied) throw Error(tr('无法访问剪贴板，请手动复制。'))
  } finally {
    document.removeEventListener('copy', copy, true)
  }
}
