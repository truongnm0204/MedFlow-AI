<#
.SYNOPSIS
  Apply the realistic demo dataset for 2026-12-03 to medflow_db (default) or medflow_e2e.

.DESCRIPTION
  Run AFTER database/scripts/reset-dev-db.ps1, before demo day. The script is idempotent: if
  PAT-0011 already exists it reports the seed as applied and exits 0. It refuses any database
  name other than medflow_db or medflow_e2e so a typo cannot mutate the wrong database.

.EXAMPLE
  .\seed-demo-day.ps1
  .\seed-demo-day.ps1 -Database medflow_e2e
#>
param(
    [ValidateSet("medflow_db", "medflow_e2e")]
    [string]$Database = "medflow_db",
    [string]$Container = "medflow-postgres",
    [string]$User = "postgres",
    [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path,
    [switch]$VerifyOnly
)
$ErrorActionPreference = "Stop"

if ($Database -notin @("medflow_db", "medflow_e2e")) {
    throw "Refusing to seed '$Database': only medflow_db (demo) and medflow_e2e (test) are allowed."
}
if (-not (docker ps --format "{{.Names}}" | Select-String -SimpleMatch $Container)) {
    throw "Container '$Container' is not running. Start it with: docker compose up -d postgres"
}

$sqlFile = Join-Path $Repo "database/seed/demo_2026-12-03.sql"
if (-not (Test-Path $sqlFile)) { throw "Missing seed SQL: $sqlFile" }

function Invoke-Psql([string]$db, [string]$sql) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $result = $sql | docker exec -i $Container psql -U $User -d $db -v ON_ERROR_STOP=1 -q -X -t -A 2>$null
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($code -ne 0) { throw "psql failed on database '$db'" }
    return $result
}

$state = (Invoke-Psql $Database "SELECT COALESCE((SELECT count(*) FROM patients WHERE patient_code = 'PAT-0011'), 0);").Trim()
if ($state -eq "1") {
    Write-Host "Seed already applied to '$Database' (PAT-0011 exists). Nothing to do."
    return
}
if ($state -ne "0") { throw "Unexpected pre-check result '$state' for '$Database'." }

$hasDoc3 = (Invoke-Psql $Database "SELECT COALESCE((SELECT count(*) FROM doctors WHERE doctor_code = 'DOC-003'), 0);").Trim()
if ($hasDoc3 -ne "1") {
    throw "'$Database' is missing migration 049 (DOC-003). Run reset-dev-db.ps1 -Database $Database first."
}

if ($VerifyOnly) {
    Write-Host "'$Database' is unseeded and ready for demo seeding."
    return
}

# PS5.1 defaults $OutputEncoding to ASCII; without this every Vietnamese character becomes '?'.
$prevOut = $OutputEncoding
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
try {
    $errFile = Join-Path $env:TEMP "medflow-seed-demo-$Database.err"
    Get-Content $sqlFile -Raw -Encoding UTF8 |
        docker exec -i $Container psql -U $User -d $Database -v ON_ERROR_STOP=1 -q -X 2>$errFile |
        Out-Null
    $code = $LASTEXITCODE
    if ($code -ne 0) {
        Get-Content $errFile -ErrorAction SilentlyContinue | Where-Object { "$_" -match "ERROR|FATAL|DETAIL" } | ForEach-Object { Write-Host $_ }
        throw "Demo seed failed on '$Database' (transaction rolled back)."
    }
    Remove-Item $errFile -ErrorAction SilentlyContinue
} finally {
    $OutputEncoding = $prevOut
}

Write-Host "Demo dataset applied to '$Database'."
$summary = Invoke-Psql $Database @"
SELECT 'patients=' || count(*) FROM patients
UNION ALL SELECT 'doctors=' || count(*) FROM doctors
UNION ALL SELECT 'visits=' || count(*) FROM visits
UNION ALL SELECT 'queue_entries=' || count(*) FROM queue_entries
UNION ALL SELECT 'payments=' || count(*) FROM payments
UNION ALL SELECT 'icd10=' || count(*) FROM icd10_codes
UNION ALL SELECT 'medicines=' || count(*) FROM medicines;
"@
$summary | Where-Object { $_ } | ForEach-Object { Write-Host "  $_" }
Write-Host "Demo clock: set DemoClock__StartAt=2026-12-03T08:00 before starting the backend."
