import { extension, type FileKind } from '@orbit/contracts'
import { ArchiveIcon, DocumentIcon, LibraryIcon, TableIcon, mark } from '../shared/productIcons'

const blank = mark(
  'file',
  [
    'M4.5 8Q4.5 2.5 9.5 2.5H13Q14.5 2.5 15.6 3.6L18.4 6.4Q19.5 7.5 19.5 9V16Q19.5 21.5 14.5 21.5H9.5Q4.5 21.5 4.5 16Z',
    'paper',
  ],
  ['M13 2.8V6Q13 9 16 9H19.25', 'tone'],
)
const pdf = mark(
  'pdf',
  ['M4 7Q4 2.75 8.5 2.75H15.5Q20 2.75 20 7V17Q20 21.25 15.5 21.25H8.5Q4 21.25 4 17Z', 'paper'],
  ['M8 3V12L11 9.75L14 12V3Z', 'tone', 'detail'],
  ['M8 16.5H15.75', 'line'],
)
const writer = mark(
  'writer',
  ['M2.5 8Q2.5 3 7.5 3H16.5Q21.5 3 21.5 8V16Q21.5 21 16.5 21H7.5Q2.5 21 2.5 16Z', 'paper'],
  ['M6 8L9 16L12 9.25L15 16L18 8', 'line', 'detail'],
)
const slides = mark(
  'slides',
  ['M2.5 4H21.5M4 4V13Q4 16 7 16H17Q20 16 20 13V4Z', 'paper'],
  ['M12 16V19M8.5 21L12 19L15.5 21', 'line'],
  ['M8 12V10.5M12 12V7.5M16 12V9', 'line', 'detail'],
)
const markdown = mark(
  'markdown',
  [
    'M2 7.75Q2 4.75 5.25 4.75H18.75Q22 4.75 22 7.75V16.25Q22 19.25 18.75 19.25H5.25Q2 19.25 2 16.25Z',
    'paper',
  ],
  ['M5.5 15V9L8.5 13L11.5 9V15', 'line'],
  ['M16.75 9V15M14.75 13L16.75 15L18.75 13', 'line', 'detail'],
)
const image = mark(
  'photo',
  ['M2.5 8Q2.5 3 7.5 3H16.5Q21.5 3 21.5 8V16Q21.5 21 16.5 21H7.5Q2.5 21 2.5 16Z', 'paper'],
  ['M3.5 19L8 14.5Q9 13.5 10 14.5L11.5 16L15.5 11.5Q16.5 10.4 17.5 11.5L21.5 15.5', 'line'],
  ['M10.5 8.75A1.75 1.75 0 1 1 7 8.75A1.75 1.75 0 1 1 10.5 8.75Z', 'tone', 'detail'],
)
const movie = mark(
  'movie',
  ['M2 9Q2 4 7 4H17Q22 4 22 9V15Q22 20 17 20H7Q2 20 2 15Z', 'paper'],
  ['M10 9Q10 8 11 8.5L16 11.5Q16.75 12 16 12.5L11 15.5Q10 16 10 15Z', 'tone', 'detail'],
)
const audio = mark(
  'wave',
  ['M2.5 11V13M12 3.5V20.5M21.5 10.5V13.5', 'line'],
  ['M7.25 7V17M16.75 6V18', 'line', 'detail'],
)
const code = mark(
  'code',
  ['M7 7L2.5 12L7 17M17 7L21.5 12L17 17', 'line'],
  ['M14 4L10 20', 'line', 'detail'],
)
const design = mark(
  'nib',
  [
    'M3 3L14.5 6L18 12L12 18L6 14.5Z M13 17L16.75 20.75Q17.5 21.5 18.25 20.75L20.75 18.25Q21.5 17.5 20.75 16.75L17 13',
    'paper',
  ],
  ['M3 3L8.5 8.5M11.5 10A1.75 1.75 0 1 1 8 10A1.75 1.75 0 1 1 11.5 10Z', 'tone'],
)
const model = mark(
  'model',
  [
    'M3.5 8.5Q3.5 7 5 6.25L10.5 3.25Q12 2.5 13.5 3.25L19 6.25Q20.5 7 20.5 8.5V15.5Q20.5 17 19 17.75L13.5 20.75Q12 21.5 10.5 20.75L5 17.75Q3.5 17 3.5 15.5Z',
    'paper',
  ],
  ['M4 7.5L12 12L20 7.5M12 12V21', 'line'],
)

const accent = 'var(--accent)'
const amber = 'color-mix(in srgb, var(--chart-2) 66%, var(--ink))'
const base = {
  folder: { icon: LibraryIcon, color: accent },
  pdf: { icon: pdf, color: 'var(--red)' },
  image: { icon: image, color: accent },
  markdown: { icon: markdown, color: accent },
  text: { icon: DocumentIcon, color: 'var(--sub)' },
  office: { icon: writer, color: accent },
  video: { icon: movie, color: accent },
  audio: { icon: audio, color: 'color-mix(in srgb, var(--chart-1) 73%, var(--ink))' },
  archive: { icon: ArchiveIcon, color: amber },
  other: { icon: blank, color: 'var(--sub)' },
} satisfies Record<FileKind, { icon: typeof blank; color: string }>

// Extensions only refine the illustration. The server's kind and MIME still govern preview.
export function fileGlyph(kind: FileKind, name = '') {
  const ext = extension(name)
  if ((kind === 'text' && ext === 'csv') || (kind === 'office' && /^xlsx?$/.test(ext)))
    return { icon: TableIcon, color: 'var(--green)' }
  if (kind === 'office' && /^pptx?$/.test(ext)) return { icon: slides, color: amber }
  if (kind === 'other') {
    if (/^(ts|tsx|js|jsx|vue|html|css|py|java|cpp|rs|go|json|xml|yaml|yml)$/.test(ext))
      return { icon: code, color: accent }
    if (/^(svg|ai|psd|fig|sketch)$/.test(ext)) return { icon: design, color: accent }
    if (/^(obj|stl|step|dwg|glb|gltf|fbx|blend)$/.test(ext))
      return { icon: model, color: base.other.color }
  }
  return base[kind]
}
