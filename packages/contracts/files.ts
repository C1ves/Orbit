export const MiB = 1024 ** 2
export const defaultFileMiB = 512
export type UploadLimits = {
  quota: number
  defaultUploadMiB: number
  uploadLimitMiB: number | null
}

export const fileKinds = {
  folder: '文件夹',
  pdf: 'PDF',
  image: '图片',
  markdown: 'Markdown',
  text: '文本',
  audio: '音频',
  video: '视频',
  office: 'Office',
  archive: '压缩包',
  other: '其他文件',
} as const
export type FileKind = keyof typeof fileKinds
export type FileEntry = {
  id: number
  publicId: string
  parent: number | null
  name: string
  kind: FileKind
  owner: number
  created: string
  updated: string
  trashed: string | null
  trashRoot: number | null
  version: number | null
  number: number | null
  bytes: number | null
  mime: string | null
  author: number | null
  conflict: boolean
}
export type FileRevision = {
  id: number
  number: number
  author: number
  created: string
  bytes: number
  mime: string
  agentName?: string | null
  restoredFrom: number | null
  conflict: boolean
}
export type TaskFile = {
  task: number
  file: number
  author: number
  sourceVersion?: number | null
  sourceNumber?: number | null
  sourcePage?: number | null
  submittedVersion?: number | null
  submittedNumber?: number | null
  acceptedVersion: number | null
  acceptedNumber: number | null
}
export type FileLibrary = { entries: FileEntry[]; links: TaskFile[]; maxBytes: number }
export type FileReceipt = { id: number; version: number; number: number; conflict: boolean }
export type FilePlace = { file: number; version?: number; page?: number; line?: number }
export type FileAccess = FilePlace | { folder: number }
export type FileImpact = {
  count: number
  tasks: { id: number; num: number; title: string }[]
  resources: { id: number; name: string; kind: 'doc' | 'canvas' }[]
  privateRefs: boolean
}
// Extensions classify files for browsing. They never grant permission to preview.
export const fileExtensions = {
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  markdown: ['md', 'markdown'],
  text: ['txt', 'csv'],
  audio: ['mp3', 'wav', 'flac', 'ogg', 'm4a'],
  video: ['mp4', 'webm', 'mov', 'ogv'],
  office: ['doc', 'xls', 'ppt', 'docx', 'xlsx', 'pptx'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst'],
} as const

// The server determines MIME per revision. Unknown or unchecked bytes stay download-only.
const previewTypes: Partial<Record<FileKind, readonly string[]>> = {
  pdf: ['application/pdf'],
  image: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  markdown: ['text/plain'],
  text: ['text/plain'],
  audio: [
    'audio/mpeg',
    'audio/wav',
    'audio/flac',
    'audio/ogg',
    'audio/ogg; codecs=opus',
    'audio/x-m4a',
    'audio/mp4',
    'video/mp4',
  ],
  video: ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'],
}
export function canPreview(kind: FileKind, mime?: string | null) {
  return !!mime && previewTypes[kind]?.includes(mime) === true
}
export function extension(name: string) {
  return name.match(/\.([^.\s]+)$/u)?.[1]?.toLowerCase() || ''
}
export function fileLink(project: number, place: FilePlace) {
  const params = new URLSearchParams({ file: String(place.file) })
  if (place.version) params.set('v', String(place.version))
  if (place.page) params.set('page', String(place.page))
  if (place.line) params.set('line', String(place.line))
  return '#/' + project + '/files?' + params
}
export function ancestors(entries: FileEntry[], parent: number | null) {
  const result: FileEntry[] = []
  const byId = new Map(entries.map((e) => [e.id, e]))
  while (parent) {
    const e = byId.get(parent)
    if (!e || e.trashed || e.kind !== 'folder' || result.includes(e)) break
    result.unshift(e)
    parent = e.parent
  }
  return result
}
export function within(entries: FileEntry[], roots: number[]) {
  const children = new Map<number, number[]>()
  for (const entry of entries)
    if (entry.parent !== null) {
      const values = children.get(entry.parent) || []
      values.push(entry.id)
      children.set(entry.parent, values)
    }
  const ids = new Set(roots)
  for (const id of ids) for (const child of children.get(id) || []) ids.add(child)
  return ids
}
