import { nextTick, ref, useId, type Ref } from 'vue'
import { useFloatingPanel } from './floating'

// A group of actions keeps native button/Tab semantics. Arrows are an additional shortcut.
export function useActionPopup(
  open: Ref<boolean>,
  placement: 'top' | 'bottom' = 'bottom',
  options: { align?: 'start' | 'end'; minWidth?: number; maxHeight?: number } = {},
) {
  const trigger = ref<HTMLButtonElement>(),
    panel = ref<HTMLElement>()
  const id = useId()
  useFloatingPanel(
    trigger,
    panel,
    { placement, minWidth: placement === 'top' ? 216 : 264, maxHeight: 456, ...options },
    () => {
      open.value = false
    },
  )
  async function key(event: KeyboardEvent) {
    if (event.isComposing || event.defaultPrevented) return
    if (event.key === 'Escape' && open.value) {
      event.stopPropagation()
      event.preventDefault()
      open.value = false
      trigger.value?.focus({ preventScroll: true })
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    if (event.target instanceof HTMLSelectElement) return
    event.preventDefault()
    event.stopPropagation()
    if (!open.value) {
      open.value = true
      await nextTick()
    }
    const buttons = [
      ...(panel.value?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? []),
    ].filter((button) => button.getClientRects().length > 0 && !button.closest('[inert]'))
    if (!buttons.length) return
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : event.key === 'ArrowUp'
            ? i <= 0
              ? buttons.length - 1
              : i - 1
            : (i + 1) % buttons.length
    buttons[next].focus()
  }
  return { trigger, panel, key, id }
}
