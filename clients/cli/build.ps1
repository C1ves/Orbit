#Requires -Version 5.1
param(
  [ValidateSet('win-x64', 'linux-x64')] [string[]] $Runtime = @('win-x64', 'linux-x64'),
  [string] $OutputDir
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$Version = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
if ($Version -cnotmatch '^\d+\.\d+\.\d+$') { throw 'Invalid Orbit release version in package.json.' }
$dotnet = Join-Path $root '.local/windows-tools/dotnet/dotnet.exe'
if (-not (Test-Path -LiteralPath $dotnet) -or $env:OS -ne 'Windows_NT') {
  $dotnet = (Get-Command dotnet -CommandType Application | Select-Object -First 1).Source
}
if (-not $OutputDir) { $OutputDir = Join-Path $root 'dist' }
$destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir)
$buildRoot = Join-Path $root '.local/cli-build'
$stage = Join-Path $buildRoot ([Guid]::NewGuid().ToString('N'))
$source = 'https://api.nuget.org/v3/index.json'
$project = Join-Path $root 'clients/windows/Cli/Orbit.Cli.csproj'
$packager = Join-Path $PSScriptRoot 'Packaging/Orbit.Package.csproj'
$previousTools = $env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH
$previousCertificate = $env:DOTNET_GENERATE_ASPNET_CERTIFICATE
$previousUpdates = $env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE
try {
  $env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = 'false'
  $env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
  $env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = 'true'
  [void][System.IO.Directory]::CreateDirectory($stage)
  $tools = Join-Path $stage 'tools'
  & $dotnet build $packager -c Release --artifacts-path $tools --source $source
  if ($LASTEXITCODE) { throw 'CLI packager build failed.' }
  $tool = Join-Path $tools 'bin/Orbit.Package/release/Orbit.Package.dll'

  foreach ($target in $Runtime) {
    $rid = $target.ToLowerInvariant()
    $work = Join-Path $stage $rid
    $publish = @('-c', 'Release', '-r', $rid, '--self-contained', 'true',
      '--source', $source, '--artifacts-path', (Join-Path $work 'artifacts'),
      '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true',
      '-p:DebugType=None', "-p:Version=$Version", '-o', (Join-Path $work 'publish'))
    & $dotnet publish $project @publish
    if ($LASTEXITCODE) { throw "CLI publish failed for $rid." }
    & $dotnet $tool $root $work $rid $Version $destination
    if ($LASTEXITCODE) { throw "CLI packaging failed for $rid." }
  }
} finally {
  $env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = $previousTools
  $env:DOTNET_GENERATE_ASPNET_CERTIFICATE = $previousCertificate
  $env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = $previousUpdates
  if (Test-Path -LiteralPath $stage) {
    $path = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $path) -eq $buildRoot -and (Split-Path -Leaf $path) -match '^[a-f0-9]{32}$') {
      Remove-Item -LiteralPath $path -Recurse -Force
    }
  }
}
