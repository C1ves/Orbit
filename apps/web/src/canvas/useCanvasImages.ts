import { tr } from '../i18n'
import { randomUUID } from '../shared/browser'
import { onBeforeUnmount } from 'vue'
import { canPreview } from '@orbit/contracts'
import { useLibrary } from '../files/library'
import { say } from '../shared/feedback'
import type { ImageShape, Point, Shape, useShapes } from './model'
import type { useViewport } from './useViewport'

type Viewport = ReturnType<typeof useViewport>

// Center in the usable area of the current view. Prefer open space near the
// center when a second image is inserted, keeping existing notes readable.
function place(view: Viewport, shapes: Shape[], image: HTMLImageElement) {
  const { width, height } = view.size
  const left = width > 740 ? 80 : 16
  const top = 84
  const right = width - 16
  const bottom = height - (width > 740 ? 80 : 148)
  const ratio = Math.min(
    Math.max(80, right - left) / image.naturalWidth,
    Math.max(80, bottom - top) / image.naturalHeight,
    400 / image.naturalWidth,
    300 / image.naturalHeight,
  )
  const w = (image.naturalWidth * ratio) / view.scale.value
  const h = (image.naturalHeight * ratio) / view.scale.value
  const a = view.world({ x: left, y: top })
  const b = view.world({ x: right, y: bottom })
  const center = { x: (a.x + b.x - w) / 2, y: (a.y + b.y - h) / 2 }
  const candidates = [center]
  for (const x of [a.x, b.x - w]) {
    for (const y of [center.y, a.y, b.y - h]) candidates.push({ x, y })
  }
  const overlap = ({ x, y }: Point) =>
    shapes.reduce(
      (area, s) =>
        area +
        Math.max(0, Math.min(x + w, s.at.x + s.w + 12) - Math.max(x, s.at.x - 12)) *
          Math.max(0, Math.min(y + h, s.at.y + s.h + 12) - Math.max(y, s.at.y - 12)),
      0,
    )
  const at = candidates.map((p) => ({ p, area: overlap(p) })).sort((u, v) => u.area - v.area)[0].p
  return { at, w, h }
}

export function useCanvasImages(
  viewport: Viewport,
  model: ReturnType<typeof useShapes>,
  select: (id: string) => void,
) {
  const lib = useLibrary()
  let live = true
  onBeforeUnmount(() => {
    live = false
  })
  async function insert({ id: file, version }: { id: number; version: number }) {
    if (!live) return
    const row = lib.entry(file)
    if (
      !row ||
      row.kind !== 'image' ||
      row.trashed ||
      (row.version === version && !canPreview(row.kind, row.mime))
    ) {
      say(tr('请选择可用的共享图片'))
      return
    }
    const image = new Image()
    image.src = lib.content(file, version)
    try {
      await image.decode()
    } catch {
      if (live) say(tr('图片加载失败，请重新插入'))
      return
    }
    if (!live || !lib.entry(file) || lib.entry(file)?.trashed) return
    const id = randomUUID()
    model.add({
      id,
      kind: 'image',
      file,
      version,
      fill: '',
      text: '',
      points: [],
      ...place(viewport, model.shapes.value, image),
    })
    select(id)
  }
  async function chooseImage(upload: boolean) {
    if (upload) {
      lib.uploads.choose({ image: true, single: true, done: insert })
      return
    }
    const picked = await lib.pick({ mode: 'image', title: tr('插入图片') })
    if (picked?.kind === 'image' && picked.version)
      await insert({ id: picked.id, version: picked.version })
  }
  function previewImage({ file, version }: ImageShape) {
    void lib.preview({ file, version })
  }
  function newerImage(image: ImageShape) {
    const row = lib.entry(image.file)
    if (
      row?.kind === 'image' &&
      canPreview(row.kind, row.mime) &&
      !row.trashed &&
      row.version &&
      row.version !== image.version
    )
      return row
  }
  function updateImage(image: ImageShape) {
    const current = newerImage(image)
    if (current?.version) model.updateImage(image, current.version)
  }
  return { chooseImage, previewImage, newerImage, updateImage }
}
