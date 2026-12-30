import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { useConversation } from './conversation'

export function useDirectViewport(thread: ReturnType<typeof useConversation>) {
  const frame = ref<HTMLElement>()
  const list = ref<HTMLOListElement>()
  const pinned = ref(true)
  const arrived = ref(0)
  const away = computed(
    () => thread.ready.value && thread.items.value.length && (!pinned.value || thread.hasNewer.value),
  )
  let timer: number | undefined, pulse: number | undefined
  let placed: typeof thread.placement.value

  function locate(id: number) {
    return list.value?.querySelector<HTMLElement>('[data-direct-id="' + id + '"]')
  }
  function follow() {
    const el = frame.value
    if (el) el.scrollTop = el.scrollHeight
  }
  function show(id: number) {
    const el = frame.value,
      target = locate(id)
    if (!el || !target) return follow()
    const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
    el.scrollTop = Math.max(0, top - Math.min(42, el.clientHeight / 7))
  }
  function measure() {
    const el = frame.value
    if (!el) return
    pinned.value = el.scrollHeight - el.scrollTop - el.clientHeight <= 28
    consider()
  }
  async function onward() {
    const fresh = thread.items.value.find(
      (item) => item.sender === thread.peer && !item.withdrawn && item.id > thread.readThrough.value,
    )
    if (fresh) {
      const el = frame.value,
        target = locate(fresh.id)
      if (!el || !target) return
      const bounds = el.getBoundingClientRect(),
        box = target.getBoundingClientRect()
      // Step through a long unread text instead of skipping to another page.
      if (box.top <= bounds.top + 44 && box.bottom > bounds.bottom)
        el.scrollTop += Math.min(el.clientHeight * 0.85, box.bottom - bounds.bottom + 12)
      else show(fresh.id)
    } else if (thread.hasNewer.value) {
      if (thread.unread.value) await thread.newer()
      else await thread.latest()
    } else follow()
    measure()
  }
  function wheel(event: WheelEvent) {
    if (
      event.ctrlKey ||
      event.shiftKey ||
      thread.loading.value ||
      thread.error.value ||
      !thread.ready.value
    )
      return
    if (event.deltaY < 0 && frame.value && frame.value.scrollTop < 72) void thread.older()
    if (event.deltaY > 0 && pinned.value && thread.hasNewer.value) void thread.newer()
  }
  function consider() {
    window.clearTimeout(timer)
    timer = window.setTimeout(read, 180)
  }
  function read() {
    const el = frame.value
    if (
      !el?.clientHeight ||
      !thread.ready.value ||
      document.hidden ||
      !document.hasFocus() ||
      el.closest('[inert]') ||
      document.querySelector('dialog[open]') ||
      !list.value
    )
      return
    const bounds = el.getBoundingClientRect()
    const top = Math.max(bounds.top, 0),
      bottom = Math.min(bounds.bottom, window.innerHeight)
    // Require the message's end, not just a few visible pixels of a long text.
    const entries = list.value.children
    for (let i = entries.length - 1; i >= 0; i--) {
      const message = thread.items.value[i]
      if (!message || message.id <= thread.readThrough.value) break
      if (message.sender !== thread.peer || message.withdrawn) continue
      const end = entries[i].getBoundingClientRect().bottom
      if (end <= top) break
      if (end > bottom + 1) continue
      const under = document.elementFromPoint(bounds.left + bounds.width / 2, Math.ceil(end) - 2)
      if (under && el.contains(under)) {
        void thread.markRead(message.id)
        break
      }
    }
  }

  watch([thread.readThrough, thread.ready], consider, { flush: 'post' })
  watch(
    thread.placement,
    (position) => {
      if (!position) return
      placed = position
      if (position.align === 'edge') follow()
      else if (position.id) show(position.id)
      else if (frame.value) frame.value.scrollTop = 0
      measure()
    },
    { flush: 'post' },
  )
  watch(
    thread.items,
    (next, previous) => {
      const el = frame.value,
        entries = list.value?.children
      if (!el || !entries || !previous.length || !next.length || thread.placement.value !== placed)
        return
      const top = el.getBoundingClientRect().top
      const anchor = Array.from(entries).find((node) => node.getBoundingClientRect().bottom > top) as
        HTMLElement | undefined
      const offset = anchor ? anchor.getBoundingClientRect().top - top : 0
      const id = Number(anchor?.dataset.directId)
      const first = next.find((message) => message.id > previous.at(-1)!.id)
      const position = thread.placement.value
      const stick = pinned.value && !thread.hasNewer.value
      if (first && position?.id !== first.id) {
        arrived.value = first.id
        window.clearTimeout(pulse)
        pulse = window.setTimeout(() => (arrived.value = 0), 400)
      }
      void nextTick(() => {
        if (!el.isConnected || thread.items.value !== next || thread.placement.value !== position) return
        const target = locate(id)
        if (stick && first) show(first.id)
        else if (stick) follow()
        else if (target) el.scrollTop += target.getBoundingClientRect().top - top - offset
        measure()
      })
    },
    { flush: 'pre' },
  )

  const resize = new ResizeObserver(() => {
    if (pinned.value && !thread.hasNewer.value) follow()
    measure()
  })
  const modal = new MutationObserver(consider)
  onMounted(() => {
    if (frame.value) resize.observe(frame.value)
    if (list.value) resize.observe(list.value)
    for (let node = frame.value; node; node = node.parentElement ?? undefined)
      modal.observe(node, { attributes: true, attributeFilter: ['inert'], childList: node.id === 'app' })
    document.addEventListener('visibilitychange', consider)
    window.addEventListener('focus', consider)
    document.addEventListener('focusin', consider)
    document.addEventListener('close', consider, true)
  })
  onBeforeUnmount(() => {
    resize.disconnect()
    modal.disconnect()
    window.clearTimeout(timer)
    window.clearTimeout(pulse)
    document.removeEventListener('visibilitychange', consider)
    window.removeEventListener('focus', consider)
    document.removeEventListener('focusin', consider)
    document.removeEventListener('close', consider, true)
  })
  return { frame, list, away, arrived, measure, wheel, onward, consider }
}
