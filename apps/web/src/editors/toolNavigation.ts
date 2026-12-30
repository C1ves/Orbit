// Keep native Tab order. Arrow keys traverse the visible row or rail,
// skipping disabled buttons and leaving open submenus to useActionPopup.
export function stepTools(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    !(event.target instanceof HTMLButtonElement) ||
    event.target.closest('[popover]')
  )
    return
  const bar = event.currentTarget as HTMLElement
  const horizontal = bar.offsetWidth > bar.offsetHeight
  const previous = event.key === (horizontal ? 'ArrowLeft' : 'ArrowUp')
  const next = event.key === (horizontal ? 'ArrowRight' : 'ArrowDown')
  if (!previous && !next && event.key !== 'Home' && event.key !== 'End') return
  const buttons = [...bar.querySelectorAll<HTMLButtonElement>('button:enabled')].filter(
    (b) => !b.closest('[popover]') && b.getClientRects().length,
  )
  const i = buttons.indexOf(event.target)
  if (i < 0) return
  event.preventDefault()
  event.stopPropagation()
  const target =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (i + (previous ? -1 : 1) + buttons.length) % buttons.length
  buttons[target].focus({ preventScroll: true })
}
