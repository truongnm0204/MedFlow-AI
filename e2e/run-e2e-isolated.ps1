<#
  Run ONE scenario against its own freshly reset medflow_e2e database and backend port.

  It is the single-scenario twin of run-all.ps1: same env, same reset, same port-isolated
  apphost copy. Use it while iterating on a spec, on a port that no other lane uses
  (e.g. 5430/5431). The UI is only probed when -UiUrl is passed; API-only specs need no
  Vite server.

.EXAMPLE
  .\run-e2e-isolated.ps1 -Scenario B-pricing -Port 5430
  .\run-e2e-isolated.ps1 -Scenario B-capacity-kpi -Port 5431
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Scenario,
  [int]$Port = 5430,
  [string]$Database = 'medflow_e2e',
  [string]$StartAt = '2026-12-01T08:30',
  [string]$UiUrl = '',
  [string]$DbHost = 'localhost',
  [int]$DbPort = 5433,
  [string]$DbUser = 'postgres',
  [string]$DbPassword = 'medflow_dev',
  [string]$BackendDir = ''
)

$ErrorActionPreference = 'Stop'
$e2e = $PSScriptRoot
$repo = Split-Path -Parent $e2e
if ([string]::IsNullOrWhiteSpace($BackendDir)) { $BackendDir = Join-Path $repo 'medflow-ai-backend/src/MedFlow.API' }
$backendDir = $BackendDir
$exeSource = Join-Path $backendDir 'bin/Debug/net10.0/MedFlow.API.exe'
$exe = Join-Path (Split-Path -Parent $exeSource) "MedFlow.API-e2e-$Port.exe"
$resetPs1 = Join-Path $repo 'database/scripts/reset-dev-db.ps1'
$baseUrl = "http://localhost:$Port"

if ($Database -notmatch '_e2e$') { throw "Database must end in _e2e (got '$Database')." }
foreach ($p in @($exeSource, $resetPs1)) { if (-not (Test-Path $p)) { throw "Missing: $p (build the backend: dotnet build)" } }
Copy-Item -Path $exeSource -Destination $exe -Force

$env:ASPNETCORE_ENVIRONMENT = 'Development'
$env:ConnectionStrings__DefaultConnection = "Host=$DbHost;Port=$DbPort;Database=$Database;Username=$DbUser;Password=$DbPassword"
$env:DemoClock__Enabled = 'true'
$env:DemoClock__StartAt = $StartAt
$env:RateLimiting__WindowSeconds = '60'
$env:RateLimiting__LoginPermitLimit = '100000'
$env:RateLimiting__RefreshPermitLimit = '100000'
$env:RateLimiting__AppointmentWritePermitLimit = '100000'
$env:RateLimiting__PaymentQrGeneratePermitLimit = '100000'
$env:RateLimiting__OtpVerifyPermitLimit = '100000'
$env:RateLimiting__OtpResendPermitLimit = '100000'
$env:SePay__WebhookApiKey = 'e2e-sepay-key'
$env:E2E_SEPAY_KEY = 'e2e-sepay-key'
$env:E2E_API_URL = $baseUrl
$env:E2E_DB_NAME = $Database
$env:E2E_DB_HOST = $DbHost
$env:E2E_DB_PORT = "$DbPort"
$env:E2E_DB_USER = $DbUser
$env:E2E_DB_PASSWORD = $DbPassword
if ($UiUrl) { $env:E2E_BASE_URL = $UiUrl }

function Wait-Http([string]$Url, [int]$Seconds = 60) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    try { $r = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 2; if ($r.StatusCode -eq 200) { return } } catch {}
    Start-Sleep -Milliseconds 500
  }
  throw "Timed out waiting for $Url"
}

function Stop-Backend($proc) {
  if ($proc -and -not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  for ($i = 0; $i -lt 40; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/api/v1/system/clock" -TimeoutSec 1 | Out-Null }
    catch { return }
    Start-Sleep -Milliseconds 250
  }
}

Push-Location $e2e
try {
  Write-Host "=== $Scenario :: reset $Database ===" -ForegroundColor Cyan
  $resetCommand = '$OutputEncoding = [System.Text.UTF8Encoding]::new($false); ' +
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ' +
      "& '$resetPs1' -Database '$Database'; exit `$LASTEXITCODE"
  & powershell -NoProfile -ExecutionPolicy Bypass -Command $resetCommand
  if ($LASTEXITCODE -ne 0) { throw "reset-dev-db failed for $Database" }

  if ($UiUrl) { Wait-Http $UiUrl 10 }

  Write-Host "=== $Scenario :: start backend on :$Port (clock $StartAt) ===" -ForegroundColor Cyan
  $apiLog = Join-Path $env:TEMP "medflow-e2e-api-$Port.log"
  $proc = Start-Process -FilePath $exe -ArgumentList '--urls', $baseUrl -WorkingDirectory $backendDir -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput $apiLog -RedirectStandardError "$apiLog.err"
  $code = -1
  try {
    Wait-Http "$baseUrl/api/v1/system/clock" 60
    $spec = "tests/$Scenario.spec.ts"
    if (-not (Test-Path (Join-Path $e2e $spec))) {
      $variant = Get-ChildItem -Path (Join-Path $e2e "tests/$Scenario-*.spec.ts") -ErrorAction SilentlyContinue |
        Sort-Object Name | Select-Object -First 1
      if (-not $variant) { throw "No spec file for scenario '$Scenario'." }
      $spec = "tests/$($variant.Name)"
    }
    Write-Host "=== $Scenario :: npx playwright test $spec ===" -ForegroundColor Cyan
    & npx playwright test $spec --project=chromium --reporter=list
    $code = $LASTEXITCODE
  } finally {
    Stop-Backend $proc
  }
} finally {
  Pop-Location
}

if ($code -ne 0) { exit $code }
Write-Host "=== $Scenario :: PASS ===" -ForegroundColor Green
