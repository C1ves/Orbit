import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useChat } from './chat'

export function useFeed() {
  const { historyPages, messages, thread, progress } = useChat()
  const feed = ref<HTMLElement>()
  let following = true,
    paging = false,
    pendingRestore = false
  function remember() {
    const el = feed.value,
      id = thread.value
    if (!el?.clientHeight || !id || pendingRestore) return
    if (following) return historyPages.position.delete(id)
    const top = el.getBoundingClientRect().top
    for (const node of el.querySelectorAll<HTMLElement>('[data-message]')) {
      const bounds = node.getBoundingClientRect()
      if (bounds.bottom > top) {
        historyPages.position.set(id, { id: Number(node.dataset.message), offset: bounds.top - top })
        break
      }
    }
  }
  function restore() {
    const el = feed.value,
      id = thread.value
    // On back navigation the inspector mounts while its parent is still display:none.
    // Applying scrollTop at that moment silently drops the user's reading position.
    pendingRestore = !el?.clientHeight
    if (pendingRestore) return
    const anchor = id && historyPages.position.get(id)
    if (el && anchor) {
      const node = el.querySelector<HTMLElement>('[data-message="' + anchor.id + '"]')
      if (node) {
        following = false
        el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.offset
        return
      }
    }
    following = true
    bottom()
  }
  async function older() {
    const el = feed.value,
      id = thread.value
    if (!el || paging || !historyPages.earlier.value) return
    paging = true
    const first = el.querySelector<HTMLElement>('[data-message]')
    const before = first?.offsetTop
    try {
      await historyPages.older()
      await nextTick()
      if (first && first.isConnected && before !== undefined && id === thread.value) {
        el.scrollTop += first.offsetTop - before
      }
    } finally {
      paging = false
    }
  }
  function scroll() {
    const el = feed.value
    if (!el || paging || pendingRestore) return
    following = el.scrollHeight - el.scrollTop - el.clientHeight < 36
    if (!following && el.scrollTop < 48) void older()
  }
  function bottom() {
    nextTick(() => {
      if (following && !paging && !pendingRestore && feed.value)
        feed.value.scrollTop = feed.value.scrollHeight
    })
  }
  watch(() => [messages.value.at(-1)?.id, messages.value.at(-1)?.body, progress.value], bottom)
  watch(thread, () => nextTick(restore))
  const viewport = new ResizeObserver(() => (pendingRestore ? restore() : bottom()))
  onMounted(() => {
    if (feed.value) viewport.observe(feed.value)
    restore()
  })
  onBeforeUnmount(() => {
    remember()
    viewport.disconnect()
  })
  return { feed, scroll, older, earlier: historyPages.earlier, fetching: historyPages.fetching }
}
