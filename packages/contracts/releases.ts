export function releaseNames(version: string) {
  const prefix = 'Orbit-' + version
  return {
    desktop: prefix + '-win-x64.zip',
    windows: prefix + '-cli-win-x64.zip',
    linux: prefix + '-cli-linux-x64.tar.gz',
  }
}
export type ReleaseKind = keyof ReturnType<typeof releaseNames>
export type ReleaseFile = { bytes: number; sha256: string }
export type ReleaseManifest = { version: string; packages: Partial<Record<ReleaseKind, ReleaseFile>> }
