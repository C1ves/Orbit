import { onBeforeUnmount, watch, type Ref } from 'vue'

type Position = {
  align?: 'start' | 'end'
  placement?: 'top' | 'bottom' | 'auto'
  minWidth?: number
  maxHeight?: number
}

// The top layer avoids clipping by scroll panels while keeping DOM ancestry (including dialogs).
export function useFloatingPanel(
  trigger: Ref<HTMLElement | undefined>,
  panel: Ref<HTMLElement | undefined>,
  position: Position,
  dismiss: () => void,
) {
  let frame = 0
  function layout() {
    const anchor = trigger.value,
      card = panel.value
    if (!card || !anchor) return
    const viewport = window.visualViewport
    const x = viewport?.offsetLeft ?? 0,
      y = viewport?.offsetTop ?? 0
    const w = viewport?.width ?? document.documentElement.clientWidth
    const h = viewport?.height ?? innerHeight
    const bounds = anchor.getBoundingClientRect()
    const edge = parseFloat(getComputedStyle(card).getPropertyValue('--menu-edge')) || 12
    const gap = 6
    const above = bounds.top - gap - y - edge
    const below = y + h - edge - bounds.bottom - gap
    const limit = Math.max(1, w - edge * 2)
    card.style.maxWidth = Math.min(limit, 384) + 'px'
    card.style.minWidth =
      Math.min(limit, Math.max(position.minWidth ?? 208, Math.min(bounds.width, 384))) + 'px'
    const maxHeight = position.maxHeight ?? 396
    const height = Math.min(card.scrollHeight + 2, maxHeight)
    const top =
      position.placement === 'top' ? above >= height || above > below : below < height && above > below
    card.style.maxHeight = Math.max(1, Math.min(maxHeight, top ? above : below)) + 'px'
    const left = position.align === 'end' ? bounds.right - card.offsetWidth : bounds.left
    const desired = top ? bounds.top - gap - card.offsetHeight : bounds.bottom + gap
    card.style.top = Math.max(y + edge, Math.min(desired, y + h - edge - card.offsetHeight)) + 'px'
    const clamped = Math.max(x + edge, Math.min(left, x + w - edge - card.offsetWidth))
    card.style.left = clamped + 'px'
    // Use the final, clamped placement (including a flip above the button).
    // Keep the point nearest the trigger still while the far edge opens.
    const pivot = Math.max(0, Math.min(card.offsetWidth, bounds.left + bounds.width / 2 - clamped))
    card.style.setProperty('--menu-origin', Math.round(pivot) + 'px ' + (top ? 'bottom' : 'top'))
    // Top-layer popovers do not inherit the transform of an opening dialog,
    // drawer or parent popup. ResizeObserver cannot see those transforms.
    const carrier = anchor.closest('dialog[open], [data-orbit-popup]')
    const opening = carrier
      ?.getAnimations()
      .some(
        (a) =>
          a instanceof CSSAnimation &&
          a.playState === 'running' &&
          (a.animationName === 'dialog-in' || a.animationName === 'menu-in'),
      )
    if (opening || anchor.closest('.nav-enter-active, .inspector-enter-active')) schedule()
  }
  function schedule(event?: Event) {
    if (event?.target instanceof Node && panel.value?.contains(event.target)) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(layout)
  }
  function outside(event: Event) {
    const path = event.composedPath()
    if (panel.value && !path.includes(panel.value) && trigger.value && !path.includes(trigger.value))
      dismiss()
  }
  watch(
    panel,
    (node, _, cleanup) => {
      if (!node || !trigger.value) return
      node.showPopover?.()
      layout()
      const resize = new ResizeObserver(() => schedule())
      resize.observe(trigger.value)
      resize.observe(node)
      // A fixed-size action can change grid columns as the sidebar collapses.
      const workspace = trigger.value.closest('.workspace')
      if (workspace) resize.observe(workspace)
      const controller = new AbortController()
      const options = { signal: controller.signal, capture: true }
      document.addEventListener('pointerdown', outside, options)
      document.addEventListener('focusin', outside, options)
      window.addEventListener('resize', schedule, options)
      window.addEventListener('scroll', schedule, options)
      window.visualViewport?.addEventListener('resize', schedule, options)
      window.visualViewport?.addEventListener('scroll', schedule, options)
      cleanup(() => {
        controller.abort()
        resize.disconnect()
        cancelAnimationFrame(frame)
        if (node.isConnected) node.hidePopover?.()
      })
    },
    { flush: 'post' },
  )
  onBeforeUnmount(() => cancelAnimationFrame(frame))
  return layout
}
