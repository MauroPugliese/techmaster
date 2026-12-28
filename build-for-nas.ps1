<#
.SYNOPSIS
  Builds the SMaRT Angular production bundle locally on this PC and prepares
  docker/prebuilt-frontend for instant Docker image assembly on the Synology NAS.
  Uses Node.js when it is installed on the PC, otherwise Docker.

.USAGE
  .\build-for-nas.ps1
  .\build-for-nas.ps1 -RunTests
  .\build-for-nas.ps1 -ApiUrl https://api.example.com/api
#>
param(
  [string]$ApiUrl = '',
  [switch]$RunTests,
  [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'

$RootDir = $PSScriptRoot
$FrontendDir = Join-Path $RootDir 'frontend'
$BackendDir = Join-Path $RootDir 'backend'
$PrebuiltDir = Join-Path $RootDir 'docker\prebuilt-frontend'
$PrebuiltHtmlDir = Join-Path $PrebuiltDir 'html'
$DistDir = Join-Path $FrontendDir 'dist\smart'
$EnvFile = Join-Path $RootDir '.env'
$ProdEnvPath = Join-Path $FrontendDir 'src\environments\environment.prod.ts'
$NginxConfSrc = Join-Path $FrontendDir 'nginx.conf'
$NginxConfDst = Join-Path $PrebuiltDir 'nginx.conf'

function Resolve-ApiUrl {
  param([string]$ExplicitUrl, [string]$DotEnvPath)
  if ($ExplicitUrl -and $ExplicitUrl.Trim()) {
    return $ExplicitUrl.Trim()
  }
  if (Test-Path $DotEnvPath) {
    $line = Get-Content -Path $DotEnvPath | Where-Object { $_ -match '^\s*FRONTEND_API_URL\s*=' } | Select-Object -First 1
    if ($line) {
      $val = ($line -replace '^\s*FRONTEND_API_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
      if ($val) { return $val }
    }
  }
  return '/api'
}

$ResolvedApiUrl = Resolve-ApiUrl -ExplicitUrl $ApiUrl -DotEnvPath $EnvFile

Write-Host '==> SMaRT PC Prebuild for Synology NAS' -ForegroundColor Cyan
Write-Host "    Project Root : $RootDir"
Write-Host "    API URL      : $ResolvedApiUrl"

$UseDocker = -not (Get-Command node -ErrorAction SilentlyContinue)
if ($UseDocker -and -not (Get-Command docker -ErrorAction SilentlyContinue)) {
  throw 'Neither Node.js nor Docker is available on this PC.'
}
if ($UseDocker -and $RunTests) {
  throw '-RunTests needs Node.js on this PC.'
}

if ($UseDocker) {
  Write-Host "`n[Build] Node.js not found: compiling with Docker..." -ForegroundColor Yellow
  if (Test-Path $DistDir) { Remove-Item -Path $DistDir -Recurse -Force }
  docker build --target static --build-arg "API_URL=$ResolvedApiUrl" --output "type=local,dest=$DistDir" $FrontendDir
  if ($LASTEXITCODE -ne 0) {
    throw "Docker build failed with exit code $LASTEXITCODE."
  }
}

if ($RunTests) {
  Write-Host "`n[1/4] Running backend unit tests..." -ForegroundColor Yellow
  Push-Location $BackendDir
  try {
    npm test
    if ($LASTEXITCODE -ne 0) {
      throw "Backend tests failed with exit code $LASTEXITCODE."
    }
  } finally {
    Pop-Location
  }
}

if (-not $UseDocker) {
  $NodeModulesDir = Join-Path $FrontendDir 'node_modules'
  if (-not (Test-Path $NodeModulesDir)) {
    if ($SkipInstall) {
      throw "frontend/node_modules is missing and -SkipInstall was specified."
    }
    Write-Host "`n[Install] Installing frontend dependencies (npm ci)..." -ForegroundColor Yellow
    Push-Location $FrontendDir
    try {
      npm ci
      if ($LASTEXITCODE -ne 0) {
        throw "npm ci failed with exit code $LASTEXITCODE."
      }
    } finally {
      Pop-Location
    }
  }

  Write-Host "`n[Build] Compiling Angular production bundle on PC..." -ForegroundColor Yellow
  $originalProdBytes = [System.IO.File]::ReadAllBytes($ProdEnvPath)
  $originalProdText = [System.Text.Encoding]::UTF8.GetString($originalProdBytes)
  if (-not $originalProdText.Contains('__API_URL__')) {
    throw "Expected placeholder __API_URL__ in $ProdEnvPath."
  }

  $patchedProdText = $originalProdText.Replace('__API_URL__', $ResolvedApiUrl)
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)

  Push-Location $FrontendDir
  try {
    [System.IO.File]::WriteAllText($ProdEnvPath, $patchedProdText, $utf8NoBom)
    npx ng build --configuration=production
    if ($LASTEXITCODE -ne 0) {
      throw "Angular production build failed with exit code $LASTEXITCODE."
    }
  } finally {
    [System.IO.File]::WriteAllBytes($ProdEnvPath, $originalProdBytes)
    Pop-Location
  }
}

$DistIndex = Join-Path $DistDir 'index.html'
if (-not (Test-Path $DistIndex)) {
  throw "Expected build artifact not found: $DistIndex"
}

$Bundles = Get-ChildItem -Path $DistDir -Filter '*.js' -File
foreach ($bundle in $Bundles) {
  if (Select-String -Path $bundle.FullName -Pattern '__API_URL__' -SimpleMatch -Quiet) {
    throw "Placeholder __API_URL__ was still found in $($bundle.Name)!"
  }
}

Write-Host "`n[Stage] Updating docker/prebuilt-frontend/..." -ForegroundColor Yellow
if (Test-Path $PrebuiltHtmlDir) {
  Remove-Item -Path $PrebuiltHtmlDir -Recurse -Force
}
New-Item -ItemType Directory -Path $PrebuiltHtmlDir -Force | Out-Null
Copy-Item -Path (Join-Path $DistDir '*') -Destination $PrebuiltHtmlDir -Recurse -Force
Copy-Item -Path $NginxConfSrc -Destination $NginxConfDst -Force

$FileCount = (Get-ChildItem -Path $PrebuiltHtmlDir -Recurse -File).Count
Write-Host "`n==> Prebuild complete ($FileCount files staged in docker/prebuilt-frontend/html)." -ForegroundColor Green
Write-Host 'Next step on your Synology NAS (via SSH in the project folder):' -ForegroundColor Cyan
Write-Host '  docker compose -f docker-compose.yml -f docker-compose.prebuilt.yml up -d --build' -ForegroundColor White
