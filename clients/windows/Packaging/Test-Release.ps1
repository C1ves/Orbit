#Requires -Version 5.1
# Verify the public ZIP itself. The original build directory and SDK are optional.
param([Parameter(Mandatory)] [string] $BasePath)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$buildRoot = Join-Path $root '.local\windows-build'
$stage = Join-Path $buildRoot ([guid]::NewGuid().ToString('N'))
$base = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BasePath) -replace '\.zip$', ''
$file = "$base.zip"
$exeBefore = $env:ORBIT_WINDOWS_EXE
$extractBefore = $env:DOTNET_BUNDLE_EXTRACT_BASE_DIR
$archiveLock = $null
Push-Location -LiteralPath $root
try {
  $archiveLock = [IO.File]::OpenRead($file)
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $digest = [BitConverter]::ToString($sha.ComputeHash($archiveLock)).Replace('-', '').ToLowerInvariant()
  } finally { $sha.Dispose() }
  $expected = "$digest  " + [IO.Path]::GetFileName($file) + [char]10
  if ($expected -cne [Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes("$file.sha256"))) {
    throw "Invalid SHA-256 for $file"
  }

  # Allow the two application executables, their notices and local web resources.
  # Reject unknown roots, extra executables, ambiguous names and path traversal.
  $required = @(
    'LICENSE', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.en.md',
    'Orbit.Desktop.exe', 'cli/orbit.exe', 'default-server.txt', 'QuickStart.txt',
    'docs/WINDOWS.md', 'docs/CLI.md', 'docs/AGENT.md',
    'docs/WINDOWS.en.md', 'docs/CLI.en.md', 'docs/AGENT.en.md',
    'licenses/WebView2/LICENSE.txt', 'licenses/WebView2/NOTICE.txt', 'licenses/Web.txt',
    'licenses/Microsoft.NETCore.App.Runtime.win-x64.txt',
    'licenses/Microsoft.WindowsDesktop.App.Runtime.win-x64.txt',
    'web/index.html', 'web/orbit.svg'
  )
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $seen = @{}
  $zip = [IO.Compression.ZipFile]::OpenRead($file)
  try {
    foreach ($entry in $zip.Entries) {
      $name = $entry.FullName
      if ($seen.ContainsKey($name) -or $entry.Length -eq 0 -or
          ($name -cnotin $required -and $name -cnotmatch '^web/assets/[\w.-]+\.(js|mjs|css|woff2|webp|png|svg|wasm)$')) {
        throw "Unexpected portable archive entry: $name"
      }
      $seen[$name] = $true
    }
    foreach ($name in $required) {
      if (-not $seen.ContainsKey($name)) { throw "Missing portable archive entry: $name" }
    }
  } finally { $zip.Dispose() }

  $folder = Join-Path $stage 'Orbit portable'
  [IO.Compression.ZipFile]::ExtractToDirectory($file, $folder)
  $env:DOTNET_BUNDLE_EXTRACT_BASE_DIR = Join-Path $stage 'runtime'
  $env:ORBIT_WINDOWS_EXE = Join-Path $folder 'Orbit.Desktop.exe'
  $version = [version] (Get-Item -LiteralPath $env:ORBIT_WINDOWS_EXE).VersionInfo.FileVersion
  $version = $version.ToString(3)
  if ([IO.Path]::GetFileName($file) -cmatch '^Orbit-(\d+\.\d+\.\d+)-win-x64\.zip$' -and
      $version -cne $Matches[1]) { throw 'Desktop version mismatch.' }
  $cli = & "$folder\cli\orbit.exe" --version
  if ($LASTEXITCODE -or $cli -cne "orbit $version") { throw 'Bundled CLI version mismatch.' }
  Write-Host "Portable ZIP verified: Orbit $version ($($seen.Count) files)."
  & node.exe tests/windows-host.mjs
  if ($LASTEXITCODE) { throw 'Desktop host tests failed.' }
} finally {
  if ($archiveLock) { $archiveLock.Dispose() }
  $env:ORBIT_WINDOWS_EXE = $exeBefore
  $env:DOTNET_BUNDLE_EXTRACT_BASE_DIR = $extractBefore
  Pop-Location
  if (Test-Path -LiteralPath $stage) {
    $path = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $path) -eq $buildRoot -and (Split-Path -Leaf $path) -match '^[a-f0-9]{32}$') {
      Remove-Item -LiteralPath $path -Recurse -Force
    }
  }
}
