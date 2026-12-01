<#
.SYNOPSIS
  Tạo lại database MedFlow trong container Docker — không cần cài psql.
  Lần đầu: áp toàn bộ migration trong 1 phiên psql rồi lưu thành template.
  Các lần sau (khi không có migration mới): clone từ template, ~1 giây.

.EXAMPLE
  .\medflow-db-reset.ps1                  # xoá + tạo lại medflow_dev (dùng template nếu có)
  .\medflow-db-reset.ps1 -From 34         # giữ dữ liệu, chỉ áp migration từ 034 trở đi
  .\medflow-db-reset.ps1 -NoTemplate      # bỏ qua template, áp lại từ đầu
#>
param(
    [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path,
    [string]$Container = "medflow-postgres",
    [string]$Database = "medflow_dev",
    [string]$User = "postgres",
    [int]$From = 0,
    [switch]$NoTemplate
)
$ErrorActionPreference = "Stop"

# PS5.1 pipes strings to a native process's stdin using $OutputEncoding, which defaults to
# US-ASCII: every Vietnamese literal in the migration SQL then reaches psql as '?'. Setting
# UTF-8 here keeps seeded names (bác sĩ, bệnh nhân, phòng khám) intact in both the template
# and every clone, regardless of which caller (run-all.ps1, an isolated lane, or a human) runs it.
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

function Invoke-Psql([string]$db, [string]$sql) {
    # PS5.1 turns any native stderr into NativeCommandError under `$ErrorActionPreference=Stop`;
    # psql writes benign NOTICEs to stderr, so relax it just around the native call.
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $sql | docker exec -i $Container psql -U $User -d $db -v ON_ERROR_STOP=1 -q -X 2>$null | Out-Null
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($code -ne 0) { throw "psql failed on database '$db'" }
}

# Apply many files in ONE psql session (one docker exec) — much faster than one exec per file.
function Invoke-Migrations([string]$db, $files) {
    $script = ($files | ForEach-Object {
        "\echo applying $($_.Name)`n" + (Get-Content $_.FullName -Raw -Encoding UTF8) + "`n"
    }) -join "`n"
    $errFile = Join-Path $env:TEMP "medflow-db-reset-err.log"
    # PS5.1: relax ErrorActionPreference around the native call (psql NOTICEs go to stderr).
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $script | docker exec -i $Container psql -U $User -d $db -v ON_ERROR_STOP=1 -q -X 2>$errFile |
            Where-Object { "$_" -match '^applying |ERROR|FATAL' } | ForEach-Object { Write-Host $_ }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    if ($code -ne 0) {
        Get-Content $errFile -ErrorAction SilentlyContinue | Where-Object { "$_" -match 'ERROR|FATAL' } | ForEach-Object { Write-Host $_ }
        throw "Migration lỗi — xem dòng 'applying ...' cuối cùng ở trên."
    }
    Remove-Item $errFile -ErrorAction SilentlyContinue
}

if (-not (docker ps --format "{{.Names}}" | Select-String -SimpleMatch $Container)) {
    Write-Host "Container $Container chưa chạy -> docker compose up -d postgres"
    Push-Location $Repo; docker compose up -d postgres; Pop-Location
    Start-Sleep -Seconds 5
}

$all = Get-ChildItem "$Repo/database/migrations" -Filter "0*.sql" | Sort-Object Name |
    Where-Object { $_.Name -notlike "001_*" }

if ($From -gt 0) {
    $files = $all | Where-Object { [int]$_.Name.Substring(0, 3) -ge $From }
    Invoke-Migrations $Database $files
    Write-Host "Xong: áp $($files.Count) migration vào '$Database' (giữ dữ liệu)."
    return
}

# Template name tied to the latest migration number: new migration => new template automatically.
$latest = $all[-1].Name.Substring(0, 3)
$template = "medflow_tpl_$latest"
$hasTemplate = (("SELECT 1 FROM pg_database WHERE datname='$template';" |
    docker exec -i $Container psql -U $User -d postgres -t -A -X) -eq "1")

if (-not $hasTemplate -or $NoTemplate) {
    Write-Host "Tạo template $template (áp $($all.Count) migration, chỉ lần đầu)..."
    Invoke-Psql "postgres" "DROP DATABASE IF EXISTS $template WITH (FORCE); CREATE DATABASE $template;"
    Invoke-Migrations $template $all
}

Write-Host "Clone $template -> $Database"
Invoke-Psql "postgres" "DROP DATABASE IF EXISTS $Database WITH (FORCE); CREATE DATABASE $Database TEMPLATE $template;"
Write-Host "Xong: '$Database' ở migration $latest."
