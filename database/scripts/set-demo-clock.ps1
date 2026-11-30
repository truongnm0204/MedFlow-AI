<#
.SYNOPSIS
  Xem hoặc dời đồng hồ demo (giờ nghiệp vụ) của backend MedFlow ở môi trường Development.

.DESCRIPTION
  Gọi GET /api/v1/system/clock để xem trạng thái, hoặc PUT /api/v1/dev/clock để đổi.
  Chỉ hoạt động khi backend chạy Development với DemoClock:Enabled=true và request đến từ loopback.

.PARAMETER At
  Giờ Việt Nam mong muốn, định dạng "yyyy-MM-dd HH:mm" (ví dụ "2026-12-01 08:30").
  Chỉ nên chỉnh giờ TIẾN; muốn quay lại ngày cũ thì reset DB.

.PARAMETER Reset
  Trả đồng hồ nghiệp vụ về giờ thật.

.PARAMETER BaseUrl
  URL backend dev. Mặc định http://localhost:5168.

.EXAMPLE
  .\set-demo-clock.ps1
  .\set-demo-clock.ps1 -At "2026-12-01 08:30"
  .\set-demo-clock.ps1 -Reset
#>
param(
    [string]$At,
    [switch]$Reset,
    [string]$BaseUrl = "http://localhost:5168"
)

$ErrorActionPreference = "Stop"
$clockUrl = "$BaseUrl/api/v1/system/clock"
$devUrl = "$BaseUrl/api/v1/dev/clock"

function Show-Clock([object]$Clock) {
    $utc = [datetime]::Parse(
        $Clock.nowUtc,
        [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::RoundtripKind)
    $vn = $utc.AddHours(7)
    Write-Host ("Giờ VN   : {0:yyyy-MM-dd HH:mm:ss}" -f $vn)
    Write-Host ("UTC      : {0:yyyy-MM-dd HH:mm:ss}" -f $utc)
    Write-Host ("Offset   : {0} giây ({1:N2} giờ)" -f $Clock.offsetSeconds, ($Clock.offsetSeconds / 3600.0))
    Write-Host ("isDemo   : {0}" -f $Clock.isDemo)
}

if (-not $Reset -and [string]::IsNullOrWhiteSpace($At)) {
    Show-Clock (Invoke-RestMethod -Uri $clockUrl -Method Get)
    return
}

if ($Reset) {
    $body = @{ reset = $true } | ConvertTo-Json
}
else {
    $parsed = [datetime]::MinValue
    $formats = [string[]]@("yyyy-MM-dd HH:mm", "yyyy-MM-ddTHH:mm")
    $parsedOk = [datetime]::TryParseExact(
        $At.Trim(),
        $formats,
        [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None,
        [ref]$parsed)
    if (-not $parsedOk) {
        throw "Tham số -At phải theo định dạng 'yyyy-MM-dd HH:mm' (giờ Việt Nam), ví dụ '2026-12-01 08:30'."
    }

    $body = @{ at = $parsed.ToString("yyyy-MM-ddTHH:mm") } | ConvertTo-Json
}

$payload = [Text.Encoding]::UTF8.GetBytes($body)
try {
    $result = Invoke-RestMethod -Uri $devUrl -Method Put -Body $payload -ContentType "application/json; charset=utf-8"
}
catch {
    $status = $null
    if ($_.Exception.Response -ne $null) {
        $status = [int]$_.Exception.Response.StatusCode
    }

    if ($status -eq 404) {
        throw "404: dev clock API không tồn tại. Kiểm tra ASPNETCORE_ENVIRONMENT=Development, DemoClock:Enabled=true và đang gọi từ loopback."
    }

    throw
}

Show-Clock $result
