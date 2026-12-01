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
  # Local VNPT eKYC mock (e2e fixtures start it; the backend is pointed here). Never real VNPT.
  # 0 = pick a free loopback port (avoids collisions with other worktrees/workers).
  [int]$VnptMockPort  = 0,
  [string[]]$Scenarios = @('DEMO-01','DEMO-02','DEMO-03','DEMO-04','DEMO-05','DEMO-06','DEMO-07','DEMO-11','DEMO-12')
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

# --- eKYC scenarios (DEMO-11 / DEMO-12) ------------------------------------------------
# VNPT is a REAL external service: point Ekyc:BackendUrl at the local mock that the spec starts
# (fixtures/ekyc-mock/server.ts). Key material is generated per run — never committed, never real.
$ekycScenarios = @($Scenarios | Where-Object { $_ -in @('DEMO-11','DEMO-12') })
if ($ekycScenarios.Count -gt 0) {
  if ($VnptMockPort -le 0) {
    $probe = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
    $probe.Start()
    $VnptMockPort = ([System.Net.IPEndPoint]$probe.LocalEndpoint).Port
    $probe.Stop()
  }

  $keyGen  = Join-Path $e2e 'fixtures/ekyc-mock/generate-keys.mjs'
  $keyJson = & node $keyGen
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($keyJson)) { throw "eKYC key generation failed: $keyGen" }
  $keys = $keyJson | ConvertFrom-Json

  # Consumed by the mock server + OTP simulation inside the specs.
  $env:E2E_EKYC_PRIVATE_KEY_B64 = $keys.privateKeyB64
  $env:E2E_VNPT_MOCK_PORT       = "$VnptMockPort"
  $env:E2E_OTP_SECRET           = 'e2e-simulated-otp-secret'

  # Backend eKYC configuration (env override; appsettings defaults stay untouched).
  $env:Ekyc__BackendUrl              = "http://127.0.0.1:$VnptMockPort"
  $env:Ekyc__PublicKeyCa             = $keys.publicKeyB64
  $env:Ekyc__EncryptionKeyBase64     = $keys.encryptionKeyB64
  $env:Ekyc__HmacKey                 = 'e2e-ekyc-hmac-key'
  $env:Ekyc__TokenId                 = 'e2e-token-id'
  $env:Ekyc__TokenKey                = 'e2e-token-key'
  $env:Ekyc__AccessToken             = 'e2e-access-token'
  $env:Ekyc__MandatoryRegistration   = 'true'
  # Pin the quota so DEMO-11 asserts the documented default regardless of operator user-secrets.
  $env:Ekyc__DailySessionQuotaPerSubject = '3'
  $env:Ekyc__DailySessionQuotaPerStaff   = '20'
  # Deterministic keys for simulated OTP delivery + family CCCD HMAC on the throwaway DB.
  $env:Auth__OtpSecret               = 'e2e-simulated-otp-secret'
  $env:Identity__HashKey             = 'e2e-identity-hash-key'
  # OTP delivery is simulated through the DB fixture; never let registration touch a real SMTP
  # server (override any operator user-secrets). Connection-refused fails fast and is audited.
  $env:Smtp__Host                    = '127.0.0.1'
  $env:Smtp__Port                    = '1'
  $env:Smtp__Username                = 'e2e@example.invalid'
  $env:Smtp__Password                = 'e2e-no-send'
  $env:RateLimiting__RegisterPermitLimit        = '100000'
  $env:RateLimiting__EkycSessionCreatePermitLimit = '100000'
  $env:RateLimiting__EkycProxyPermitLimit       = '100000'
}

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
    # Keep backend stdout/stderr for post-mortems (gitignored). The hidden window otherwise loses them.
    $logDir = Join-Path $e2e 'logs'
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $outLog = Join-Path $logDir "backend-$s.out.log"
    $errLog = Join-Path $logDir "backend-$s.err.log"
    $proc = Start-Process -FilePath $exe -ArgumentList '--urls', $baseUrl -WorkingDirectory $backendDir -PassThru -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog
    $code = -1
    try {
      Wait-Http "$baseUrl/api/v1/system/clock" 60
      # Fail fast if :Port is held by a backend we did not start (leaked process / another worker).
      # Otherwise the specs silently test a backend with different env (e.g. another OTP secret).
      $owners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess)
      $ownsPort = @($owners | Where-Object { [int]$_ -eq $proc.Id }).Count -gt 0
      if ($proc.HasExited -or -not $ownsPort) {
        if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
        throw "Port $Port is not served by the backend this run started (listener PID $($owners -join ','), expected $($proc.Id)). " +
              'Stop the stale backend or use -Port with a matching Vite proxy.'
      }
      # Resolve the spec file: exact DEMO-0X.spec.ts first, else a single DEMO-XX-<slug>.spec.ts.
      $spec = "tests/$s.spec.ts"
      if (-not (Test-Path (Join-Path $e2e $spec))) {
        $candidates = @(Get-ChildItem (Join-Path $e2e 'tests') -Filter "$s*.spec.ts" -File |
          ForEach-Object { "tests/$($_.Name)" })
        if ($candidates.Count -ne 1) {
          throw "Cannot resolve a unique spec for scenario '$s' (found $($candidates.Count))."
        }
        $spec = $candidates[0]
      }
      Write-Host "=== $s :: npx playwright test $spec ===" -ForegroundColor Cyan
      & npx playwright test $spec --project=chromium --reporter=list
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
