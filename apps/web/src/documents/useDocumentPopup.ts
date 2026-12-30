import { onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { EditorView } from '@codemirror/view'

// Both popups live inside the document. Their actual button widths and wrapped
// selection bounds change as soon as a side panel or the soft keyboard moves.
export function useDocumentPopup(root: Ref<HTMLElement | undefined>, editor: () => EditorView) {
  const popup = ref<HTMLElement>()
  let frame = 0
  function layout() {
    const menu = popup.value
    const page = root.value
    if (!page || !menu) return
    const view = editor()
    const block = menu.classList.contains('block-menu')
    const { from, to, head } = view.state.selection.main
    const box = page.getBoundingClientRect()
    const port = window.visualViewport
    const top = Math.max(box.top, port?.offsetTop || 0)
    const bottom = Math.min(box.bottom, port ? port.height + port.offsetTop : innerHeight)
    const start = view.coordsAtPos(from, 1)
    const end = view.coordsAtPos(to, -1)
    const caret = head === to ? end : start
    const crossesViewport = from <= view.viewport.from && to >= view.viewport.to
    if (
      (!start && !end && !crossesViewport) ||
      (start && start.top >= bottom) ||
      (end && end.bottom <= top)
    ) {
      menu.style.visibility = 'hidden'
      return
    }
    const before = (start?.top ?? top) - top - 12
    const after = bottom - (end?.bottom ?? bottom) - 12
    const height = block ? Math.min(menu.scrollHeight + 2, 560) : menu.offsetHeight
    const above = block ? after < height && before > after : before >= height || before > after
    const room = Math.max(before, after)
    // A selection can span the entire viewport. Reserve a toolbar row outside
    // the scroller in that case, keeping all selected lines available to copy.
    const docked = !block && room < height
    menu.classList.toggle('docked', docked)
    menu.style.visibility = 'visible'
    if (docked) return
    if (block) menu.style.maxHeight = Math.max(44, Math.min(560, room)) + 'px'
    const x = (caret?.left ?? box.left) - box.left - (block ? 0 : menu.offsetWidth / 2)
    const y = above ? (start?.top ?? top) - menu.offsetHeight - 8 : (end?.bottom ?? bottom) + 8
    menu.style.left = Math.max(8, Math.min(x, box.width - menu.offsetWidth - 8)) + 'px'
    menu.style.top = Math.max(4, y - box.top) + 'px'
  }
  function arrange() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(layout)
  }
  watch(
    popup,
    (menu, _, cleanup) => {
      if (!menu || !root.value) return
      const observer = new ResizeObserver(arrange)
      observer.observe(root.value)
      observer.observe(menu)
      const scroll = editor().scrollDOM
      scroll.addEventListener('scroll', arrange)
      window.visualViewport?.addEventListener('resize', arrange)
      window.visualViewport?.addEventListener('scroll', arrange)
      layout()
      cleanup(() => {
        observer.disconnect()
        scroll.removeEventListener('scroll', arrange)
        window.visualViewport?.removeEventListener('resize', arrange)
        window.visualViewport?.removeEventListener('scroll', arrange)
      })
    },
    { flush: 'post' },
  )
  onBeforeUnmount(() => cancelAnimationFrame(frame))
  return { popup, arrange }
}
