import { reducedMotion } from './display'
import { watch } from 'vue'

// CSS cannot cancel Web Animations that were started before a preference
// change. Limit cancellation to this app's brief, nonessential feedback.
watch(reducedMotion, (reduce) => {
  if (reduce)
    for (const animation of document.getAnimations())
      if (animation.id === 'orbit-press' || animation.id === 'orbit-current') animation.cancel()
})

// Quick taps (and Enter) can finish between paints. Rebound the glyph on
// activation, leaving button bounds, drag targets and popover anchors in place.
export function press(event: MouseEvent) {
  if (reducedMotion.value || !(event.target instanceof Element)) return
  const button = event.target.closest('button')
  if (!button?.matches(':enabled:not(.theme-toggle)')) return
  const icon = button.querySelector<SVGElement>(
    ':scope > svg:is(.lucide, .product-icon):first-child:not(.spinner)',
  )
  // The sidebar icon and select chevrons already express open/closed state.
  if (!icon || icon.matches('.glyph-side, .select-chevron')) return
  const playing = icon.getAnimations().find((animation) => animation.id === 'orbit-press')
  const frames: Keyframe[] = []
  if (playing) {
    frames.push({ scale: getComputedStyle(icon).scale })
    playing.cancel()
  }
  frames.push(
    { scale: '0.9', offset: playing ? 0.15 : 0 },
    { scale: '1.045', offset: 0.55 },
    { scale: '1' },
  )
  icon.animate(frames, {
    id: 'orbit-press',
    duration: 190,
    easing: 'ease-out',
  })
}
