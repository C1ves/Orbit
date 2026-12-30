# Check the shipped Windows binaries even on a runner without a graphical session.
#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$version = (Get-Content -Raw -Encoding UTF8 -LiteralPath "$root/package.json" | ConvertFrom-Json).version
if ($version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'Invalid package version.' }
$dist = Join-Path $root 'dist'
$stage = Join-Path $root ('.local/windows-check-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage -Force | Out-Null
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory("$dist/Orbit-$version-win-x64.zip", "$stage/desktop")
  [IO.Compression.ZipFile]::ExtractToDirectory("$dist/Orbit-$version-cli-win-x64.zip", "$stage/cli")
  $info = (Get-Item -LiteralPath "$stage/desktop/Orbit.Desktop.exe").VersionInfo
  if (([version] $info.FileVersion).ToString(3) -cne $version) { throw 'Desktop version mismatch.' }
  foreach ($exe in @("$stage/desktop/cli/orbit.exe", "$stage/cli/bin/orbit.exe")) {
    $actual = & $exe --version
    if ($LASTEXITCODE -or $actual -cne "orbit $version") { throw "Unexpected CLI version in $exe" }
  }
  Write-Host "Verified Orbit $version desktop and both Windows CLI binaries."
} finally {
  $path = (Resolve-Path -LiteralPath $stage).Path
  if ($path -eq $stage -and (Split-Path -Parent $path) -eq (Join-Path $root '.local') -and
      (Split-Path -Leaf $path) -cmatch '^windows-check-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $path -Recurse -Force
  }
}
