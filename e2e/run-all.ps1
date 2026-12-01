<#
  Run the full E2E suite (DEMO-01..07), one scenario at a time, each on a freshly reset
  medflow_e2e database and a freshly started backend.

  Why per-scenario isolation: the specs share the single seeded demo dataset (patient
  PAT-0001, doctor01, room RM-001), and the demo clock is forward-only. Running them in
  one Playwright process collides ("patient already has an active same-day appointment",
  "room RM-001 full 3/2"). Resetting the DB + restarting the backend per scenario restores
  the deterministic seed and rewinds the clock to DemoClock__StartAt.

  Prereqs: built backend (bin/Debug/net10.0/MedFlow.API.exe), medflow-postgres up, and the
  Vite dev server running on http://localhost:5173 (script fails fast if it is down).
#>
[CmdletBinding()]
param(
  [string]$Database  = 'medflow_e2e',
  [int]$Port         = 5168,
  [string]$StartAt   = '2026-12-01T08:30',
  [string]$DbHost    = 'localhost',
  [int]$DbPort       = 5433,
  [string]$DbUser    = 'postgres',
  [string]$DbPassword = 'medflow_dev',
  # Optional: built backend dir (defaults to this checkout). Useful when e2e/ lives in a
  # worktree without bin/ while a sibling checkout holds the build.
  [string]$BackendDir = '',
  [string[]]$Scenarios = @('DEMO-01','DEMO-02','DEMO-03','DEMO-04','DEMO-05','DEMO-06','DEMO-07')
)

$ErrorActionPreference = 'Stop'
$e2e        = $PSScriptRoot
$repo       = Split-Path -Parent $e2e
if ([string]::IsNullOrWhiteSpace($BackendDir)) { $BackendDir = Join-Path $repo 'medflow-ai-backend/src/MedFlow.API' }
$backendDir = $BackendDir
$exe        = Join-Path $backendDir 'bin/Debug/net10.0/MedFlow.API.exe'
$resetPs1   = Join-Path $repo 'database/scripts/reset-dev-db.ps1'
$baseUrl    = "http://localhost:$Port"
$uiUrl      = 'http://localhost:5173'

if ($Database -notmatch '_e2e$') { throw "Database must end in _e2e (got '$Database')." }
foreach ($p in @($exe, $resetPs1)) { if (-not (Test-Path $p)) { throw "Missing: $p (build the backend: dotnet build)" } }

# Backend config shared by every scenario run.
$env:ASPNETCORE_ENVIRONMENT                = 'Development'
$env:ConnectionStrings__DefaultConnection  = "Host=$DbHost;Port=$DbPort;Database=$Database;Username=$DbUser;Password=$DbPassword"
$env:DemoClock__Enabled                    = 'true'
$env:DemoClock__StartAt                    = $StartAt
# E2E issues many logins/booking writes from one IP; lift the limiter (prod defaults stay in appsettings.json).
$env:RateLimiting__WindowSeconds           = '60'
$env:RateLimiting__LoginPermitLimit        = '100000'
$env:RateLimiting__RefreshPermitLimit      = '100000'
$env:RateLimiting__AppointmentWritePermitLimit = '100000'
$env:RateLimiting__PaymentQrGeneratePermitLimit = '100000'
$env:RateLimiting__OtpVerifyPermitLimit    = '100000'
$env:RateLimiting__OtpResendPermitLimit    = '100000'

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
  for ($i = 0; $i -lt 40; $i++) {   # wait for the port to close before the next bind
    try { Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/api/v1/system/clock" -TimeoutSec 1 | Out-Null }
    catch { return }
    Start-Sleep -Milliseconds 250
  }
}

Push-Location $e2e
$results = @()
try {
  Wait-Http $uiUrl 10   # frontend is operator-managed; fail fast if it is not up
  foreach ($s in $Scenarios) {
    Write-Host "`n=== $s :: reset $Database ===" -ForegroundColor Cyan
    # Windows PowerShell 5.1 defaults $OutputEncoding to US-ASCII, so piping the UTF-8 migration
    # SQL into `docker exec -i psql` turns every Vietnamese character into '?'. Set UTF-8 inside
    # the child shell (a new process does not inherit the parent's $OutputEncoding).
    $resetCommand = '$OutputEncoding = [System.Text.UTF8Encoding]::new($false); ' +
        '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ' +
        "& '$resetPs1' -Database '$Database'; exit `$LASTEXITCODE"
    & powershell -NoProfile -ExecutionPolicy Bypass -Command $resetCommand
    if ($LASTEXITCODE -ne 0) { throw "reset-dev-db failed for $Database" }

    Write-Host "=== $s :: start backend on :$Port (clock $StartAt) ===" -ForegroundColor Cyan
    $proc = Start-Process -FilePath $exe -ArgumentList '--urls', $baseUrl -WorkingDirectory $backendDir -PassThru -WindowStyle Hidden
    $code = -1
    try {
      Wait-Http "$baseUrl/api/v1/system/clock" 60
      Write-Host "=== $s :: npx playwright test tests/$s.spec.ts ===" -ForegroundColor Cyan
      & npx playwright test "tests/$s.spec.ts" --project=chromium --reporter=list
      $code = $LASTEXITCODE
    } finally {
      Stop-Backend $proc
    }
    $results += [pscustomobject]@{ Scenario = $s; Exit = $code }
    $c = if ($code -eq 0) { 'Green' } else { 'Red' }
    Write-Host "=== $s :: exit $code ===" -ForegroundColor $c
  }
} finally {
  Pop-Location
}

Write-Host "`n===== SUMMARY =====" -ForegroundColor Cyan
$results | Format-Table -AutoSize | Out-String | Write-Host
$failed = @($results | Where-Object { $_.Exit -ne 0 })
if ($failed.Count -gt 0) {
  Write-Host "$($failed.Count) scenario(s) failed: $($failed.Scenario -join ', ')" -ForegroundColor Red
  exit 1
}
Write-Host "All $($results.Count) scenarios passed." -ForegroundColor Green
