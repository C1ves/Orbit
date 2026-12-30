#Requires -Version 5.1
param(
  [string] $DefaultServer = '',
  [string] $OutputDir,
  [switch] $DesktopOnly
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$Version = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
if ($Version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'Invalid Orbit release version in package.json.' }
$dotnet = Join-Path $root '.local\windows-tools\dotnet\dotnet.exe'
if (-not (Test-Path -LiteralPath $dotnet)) { $dotnet = (Get-Command dotnet.exe).Source }
$server = $null
if ($DefaultServer -and (
    $DefaultServer -notmatch '^https?://[^\s\\/?#@%]+/?$' -or
    -not [Uri]::TryCreate($DefaultServer, [UriKind]::Absolute, [ref]$server) -or
    $server.Port -lt 1 -or ($server.Scheme -eq 'http' -and -not $server.IsLoopback))) {
  throw 'DefaultServer must be an HTTPS origin or a loopback HTTP origin.'
}
$defaultOutput = -not $OutputDir
if ($defaultOutput) {
  $name = if ($DesktopOnly) { 'desktop-test' } else { "Orbit-$Version-win-x64" }
  $OutputDir = Join-Path $root ".local\$name"
}
$destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir).TrimEnd('\')
if ((Test-Path -LiteralPath $destination) -and
    (Get-ChildItem -LiteralPath $destination -Force | Select-Object -First 1) -and
    -not (Test-Path -LiteralPath "$destination\Orbit.Desktop.exe")) {
  throw 'Choose an empty directory or a previous Orbit desktop build.'
}
$buildRoot = Join-Path $root '.local\windows-build'
$stage = Join-Path $buildRoot ([Guid]::NewGuid().ToString('N'))
$package = Join-Path $stage 'package'
$artifacts = Join-Path $stage 'artifacts'
$icon = Join-Path $stage 'orbit.ico'
$packaging = Join-Path $PSScriptRoot 'Packaging'
$publish = @('-c', 'Release', '-r', 'win-x64', '--self-contained', 'true',
  '--source', 'https://api.nuget.org/v3/index.json', '--artifacts-path', $artifacts,
  '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true',
  '-p:DebugType=None', "-p:Version=$Version", "-p:ApplicationIcon=$icon")

# With a fresh DOTNET_CLI_HOME the SDK would normally modify the user's
# persistent PATH and HTTPS development certificates on first use.
$sdkHomeBefore = $env:DOTNET_CLI_HOME
$toolsPathBefore = $env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH
$certificateBefore = $env:DOTNET_GENERATE_ASPNET_CERTIFICATE
$updatesBefore = $env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE
Push-Location -LiteralPath $root
try {
  if (-not $sdkHomeBefore) { $env:DOTNET_CLI_HOME = Join-Path $buildRoot 'dotnet-home' }
  $env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = 'false'
  $env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
  $env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = 'true'
  New-Item -ItemType Directory -Path $package -Force | Out-Null
  & npm.cmd run build -w '@orbit/web' -- --mode desktop --outDir "$package\web" --emptyOutDir
  if ($LASTEXITCODE) { throw 'Vite desktop build failed.' }
  & node.exe "$packaging\icon.mjs" $icon "$stage\logo.png"
  if ($LASTEXITCODE) { throw 'Icon generation failed.' }

  & $dotnet publish 'clients/windows/Desktop/Orbit.Desktop.csproj' @publish "-p:OrbitLogo=$stage\logo.png" -o "$stage\desktop"
  if ($LASTEXITCODE) { throw 'Desktop publish failed.' }
  Copy-Item -LiteralPath "$stage\desktop\Orbit.Desktop.exe" -Destination $package
  Copy-Item -LiteralPath "$stage\desktop\licenses" -Destination $package -Recurse
  [IO.File]::WriteAllText("$package\default-server.txt", $DefaultServer + [Environment]::NewLine)
  if (-not $DesktopOnly) {
    & $dotnet publish 'clients/windows/Cli/Orbit.Cli.csproj' @publish -o "$stage\cli"
    if ($LASTEXITCODE) { throw 'CLI publish failed.' }
    New-Item -ItemType Directory -Path "$package\cli", "$package\docs" | Out-Null
    Copy-Item -LiteralPath "$stage\cli\orbit.exe" -Destination "$package\cli"
    Copy-Item -LiteralPath 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.en.md' -Destination $package
    $guides = @(
      'docs\CLI.md', 'docs\CLI.en.md', 'docs\AGENT.md', 'docs\AGENT.en.md',
      'docs\WINDOWS.md', 'docs\WINDOWS.en.md'
    )
    Copy-Item -LiteralPath $guides -Destination "$package\docs"
    Copy-Item -LiteralPath "$packaging\QuickStart.txt" -Destination $package
    & node.exe "$packaging\notices.mjs" "$artifacts\obj\Orbit.Desktop\project.assets.json" "$package\licenses" "$artifacts\obj\Orbit.Cli\project.assets.json"
    if ($LASTEXITCODE) { throw 'Third-party notices could not be generated.' }
    & "$package\cli\orbit.exe" --version
    if ($LASTEXITCODE) { throw 'CLI failed its startup check.' }

    # Only fresh output enters the archive, even if the destination was reused.
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    # Windows PowerShell 5.1 may emit backslashes for CreateFromDirectory.
    # Preserve the folder structure for every ZIP reader, including on Linux.
    $archive = [IO.Compression.ZipFile]::Open("$stage\portable.zip", [IO.Compression.ZipArchiveMode]::Create)
    try {
      foreach ($path in [IO.Directory]::EnumerateFiles($package, '*', [IO.SearchOption]::AllDirectories)) {
        $relative = $path.Substring($package.Length + 1).Replace('\', '/')
        [void] [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $path, $relative)
      }
    } finally { $archive.Dispose() }
  }

  New-Item -ItemType Directory -Path $destination -Force | Out-Null
  Get-ChildItem -LiteralPath $package | Copy-Item -Destination $destination -Recurse -Force
  Write-Host "Desktop  $destination\Orbit.Desktop.exe"
  if (-not $DesktopOnly) {
    $file = "$destination.zip"
    Copy-Item -LiteralPath "$stage\portable.zip" -Destination $file -Force
    # npm launched from PowerShell 7 can leave Windows PowerShell unable
    # to import Get-FileHash. Use the same built-in SHA-256 implementation.
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($file)
    try {
      $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
    } finally {
      $stream.Dispose()
      $sha.Dispose()
    }
    # LF only, so sha256sum -c can verify the same file on the cloud host.
    $line = "$digest  " + [IO.Path]::GetFileName($file) + "`n"
    [IO.File]::WriteAllText("$file.sha256", $line, [Text.UTF8Encoding]::new($false))
    if ($defaultOutput) {
      $dist = Join-Path $root 'dist'
      New-Item -ItemType Directory -Path $dist -Force | Out-Null
      Copy-Item -LiteralPath $file, "$file.sha256" -Destination $dist -Force
    }
    Write-Host "Package  $file"
    Write-Host "SHA256   $digest"
  }
} finally {
  $env:DOTNET_CLI_HOME = $sdkHomeBefore
  $env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = $toolsPathBefore
  $env:DOTNET_GENERATE_ASPNET_CERTIFICATE = $certificateBefore
  $env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = $updatesBefore
  Pop-Location
  if (Test-Path -LiteralPath $stage) {
    $path = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $path) -eq $buildRoot -and (Split-Path -Leaf $path) -match '^[a-f0-9]{32}$') {
      Remove-Item -LiteralPath $path -Recurse -Force
    }
  }
}
