import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { useRoomMessages } from './room'

// The window may grow in either direction. Keep a visible message anchored
// across prepends, edited quotes and reflow; only follow the live edge.
export function useThreadViewport(room: ReturnType<typeof useRoomMessages>) {
  const frame = ref<HTMLElement>()
  const list = ref<HTMLOListElement>()
  const highlighted = ref(0)
  const arrivals = shallowRef(new Set<number>())
  const atEnd = ref(true)
  const away = computed(
    () => room.ready.value && !!room.items.value.length && (!atEnd.value || room.hasNewer.value),
  )
  let ticket = 0
  let flashTimer: number | undefined, arrivalTimer: number | undefined
  let readFrame = 0
  function row(id: number) {
    return list.value?.querySelector<HTMLElement>('[data-message-id="' + id + '"]')
  }
  function measure() {
    const el = frame.value
    if (!el) return
    atEnd.value = el.scrollHeight - el.clientHeight - el.scrollTop <= 48
    scheduleRead()
  }
  function follow() {
    if (frame.value) frame.value.scrollTop = frame.value.scrollHeight
  }
  function reveal(id: number) {
    const el = frame.value
    const first = row(id)
    if (!el || !first) return follow()
    // Short arrivals stay pinned. Start at the top of a large update, so
    // the first line isn't skipped and the end isn't instantly marked read.
    const top = first.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
    if (el.scrollHeight - top <= el.clientHeight - 16) follow()
    else el.scrollTop = Math.max(0, top - Math.min(48, el.clientHeight * 0.12))
  }
  // Use the last message whose end is in view. A long, partly visible
  // message isn't read just because its first line appeared.
  function visible(end: boolean) {
    const el = frame.value,
      children = list.value?.children
    if (!el || !children?.length) return
    const bounds = el.getBoundingClientRect()
    let low = 0,
      high = children.length
    const edge = end ? bounds.bottom + 1 : bounds.top
    while (low < high) {
      const mid = (low + high) >>> 1
      if (children[mid].getBoundingClientRect().bottom <= edge) low = mid + 1
      else high = mid
    }
    const item = children[end ? low - 1 : low] as HTMLElement | undefined
    if (!item) return
    const box = item.getBoundingClientRect()
    if (box.bottom <= bounds.top || box.top >= bounds.bottom) return
    return { id: Number(item.dataset.messageId), offset: box.top - bounds.top }
  }
  function scheduleRead() {
    if (readFrame) return
    readFrame = requestAnimationFrame(() => {
      readFrame = 0
      const el = frame.value
      if (
        !room.ready.value ||
        room.loading.value ||
        !el?.clientHeight ||
        document.hidden ||
        !document.hasFocus() ||
        el.closest('[inert]') ||
        document.querySelector('dialog[open]')
      )
        return
      const message = visible(true)
      if (message && message.id > room.readThrough.value) room.markRead(message.id)
    })
  }
  function scroll() {
    measure()
  }
  function wheel(event: WheelEvent) {
    const el = frame.value
    if (!el || event.ctrlKey || event.shiftKey || !room.ready.value || room.error.value) return
    if (event.target instanceof Element && event.target.closest('[data-orbit-popup]')) return
    // Only paginate on an explicit scroll towards an edge. A resize or
    // a programmatic jump should never trigger a chain of history requests.
    if (event.deltaY < 0 && el.scrollTop < 100) void room.loadOlder()
    else if (event.deltaY > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < 100)
      void room.loadNewer()
  }
  function resize() {
    if (atEnd.value && !room.hasNewer.value) follow()
    measure()
  }
  const resizeObserver = new ResizeObserver(resize)
  watch(list, (node, previous) => {
    if (previous) resizeObserver.unobserve(previous)
    if (node) resizeObserver.observe(node)
  })
  const activation = new MutationObserver(scheduleRead)
  onMounted(() => {
    if (frame.value) resizeObserver.observe(frame.value)
    for (let parent = frame.value; parent; parent = parent.parentElement ?? undefined)
      activation.observe(parent, { attributes: true, attributeFilter: ['inert'] })
    window.addEventListener('focus', scheduleRead)
    document.addEventListener('visibilitychange', scheduleRead)
    document.addEventListener('close', scheduleRead, true)
  })
  onBeforeUnmount(() => {
    resizeObserver.disconnect()
    activation.disconnect()
    window.clearTimeout(flashTimer)
    window.clearTimeout(arrivalTimer)
    cancelAnimationFrame(readFrame)
    window.removeEventListener('focus', scheduleRead)
    document.removeEventListener('visibilitychange', scheduleRead)
    document.removeEventListener('close', scheduleRead, true)
  })
  watch(
    room.target,
    (position) => {
      window.clearTimeout(flashTimer)
      highlighted.value = 0
      ticket = position?.ticket ?? 0
      const el = frame.value
      if (!position || !el) return
      const target = row(position.id)
      if (!target || position.mode === 'latest') follow()
      else {
        const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top
        const margin =
          position.mode === 'jump'
            ? Math.max(0, (el.clientHeight - target.offsetHeight) / 2)
            : Math.min(64, el.clientHeight * 0.15)
        el.scrollTop += top - margin
        if (position.mode === 'jump') {
          highlighted.value = position.id
          flashTimer = window.setTimeout(() => (highlighted.value = 0), 1900)
        }
      }
      measure()
    },
    { flush: 'post' },
  )
  watch(room.items, (items, previous) => {
    if (!items.length || (!previous.length && !(ticket && items.length === 1))) return
    const last = previous.at(-1)?.id ?? 0
    const incoming = items.at(-1)!.id > last ? items.find((item) => item.id > last) : undefined
    const pinned = atEnd.value && !room.hasNewer.value && !room.newerBusy.value
    if (
      incoming &&
      pinned &&
      (!last || items.some((item) => item.id === last)) &&
      (room.target.value?.mode !== 'jump' || room.target.value.ticket === ticket)
    ) {
      window.clearTimeout(arrivalTimer)
      arrivals.value = new Set(
        items
          .slice(-6)
          .filter((item) => item.id > last)
          .map((item) => item.id),
      )
      arrivalTimer = window.setTimeout(() => (arrivals.value = new Set()), 400)
    }
    const anchor = pinned ? undefined : visible(false)
    const previousTicket = ticket
    void nextTick(() => {
      const el = frame.value
      if (!el || ticket !== previousTicket || !room.ready.value) return
      const next = anchor && row(anchor.id)
      if (pinned && incoming) reveal(incoming.id)
      else if (pinned) follow()
      else if (anchor && next)
        el.scrollTop += next.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset
      measure()
    })
  })
  return { frame, list, highlighted, arrivals, away, scroll, wheel }
}
