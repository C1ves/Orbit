import { nextTick, ref, watch } from 'vue'
import { reducedMotion } from './display'

const main = '.sidebar:not(.drawer, .nav-leave-active) > nav:not(.quick), .rail, .home-links'
const section = '.setup-side nav'

// Animate only the indicator. Neither the current link nor the next page
// is translated, so editor measurements, focus rings and hit targets stay put.
function marker(host: HTMLElement, selector: string) {
  const button = host.querySelector<HTMLElement>(selector)?.querySelector('button[aria-current="page"]')
  if (!button || button.closest('.tree-children, .folder-list, [inert]')) return
  const rect = button.getBoundingClientRect()
  if (!rect.height) return
  const transform = getComputedStyle(button, '::before').transform
  // A fast second navigation starts from the visible position, not the
  // previous destination. The pseudo-element has its own animation matrix.
  const matrix = transform === 'none' ? undefined : new DOMMatrixReadOnly(transform)
  const horizontal = !!button.closest('.home-links')
  const animations = button.getAnimations({ subtree: true })
  return {
    button,
    animations,
    horizontal,
    axis: horizontal
      ? rect.left + rect.width / 2 + (matrix?.m41 ?? 0)
      : rect.top + rect.height / 2 + (matrix?.m42 ?? 0),
    line: horizontal ? rect.top : rect.left,
  }
}

export function useNavigationMotion(path: () => string) {
  const desk = ref<HTMLElement>()
  watch(path, async (_, __, cleanup) => {
    if (
      !desk.value ||
      reducedMotion.value ||
      typeof KeyframeEffect === 'undefined' ||
      !('pseudoElement' in KeyframeEffect.prototype)
    )
      return
    const host = desk.value
    const before = marker(host, main)
    const subsection = marker(host, section)
    let current = true
    cleanup(() => (current = false))
    await nextTick()
    if (!current || !host.isConnected || reducedMotion.value) return
    const after = marker(host, main)
    const inside = before?.button === after?.button
    const from = inside ? subsection : before
    const to = inside ? marker(host, section) : after
    if (!from || from.button === to?.button) return
    // A detached pseudo-element can keep playing on its host. A second
    // or third click should take over, even before the first frame ran.
    from.animations.find((a) => a.id === 'orbit-current')?.cancel()
    if (!to || to.horizontal !== from.horizontal || Math.abs(to.line - from.line) > 2) return
    const delta = from.axis - to.axis
    // Long folders can separate two primary choices by hundreds of pixels.
    // Keep a local reveal for those cases instead of traversing unrelated rows.
    if (!to.horizontal && Math.abs(delta) > 235) return
    to.animations.find((a) => a instanceof CSSAnimation && a.animationName === 'mark-current')?.cancel()
    if (Math.abs(delta) < 1) return
    const move = (distance: number, scale: number) =>
      to.horizontal
        ? 'translateX(' + distance + 'px) scaleX(' + scale + ')'
        : 'translateY(' + distance + 'px) scaleY(' + scale + ')'
    to.button.animate(
      [
        { transform: move(delta, 0.9) },
        { transform: move(delta * 0.48, 1.28), offset: 0.52 },
        { transform: 'none' },
      ],
      {
        id: 'orbit-current',
        pseudoElement: '::before',
        duration: Math.abs(delta) > 96 ? 210 : 175,
        easing: 'cubic-bezier(0.26, 0.72, 0.22, 1)',
      },
    )
  })
  return desk
}
