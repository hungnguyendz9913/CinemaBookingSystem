# Đo EXT-05 trên Azure bằng k6

Hướng dẫn cho người quản lý Azure đo hai API công khai trên bản đang deploy. `PUB-05` đọc danh sách lịch chiếu, `BKG-01` đọc trạng thái ghế. Cả hai dùng `GET` qua HTTPS và chạy với bộ dữ liệu mẫu đã được duyệt. [Issue #81](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/81) · [Hợp đồng API, mục 11.1 và 11.5](../api-design.md#11-endpoint-request-and-response-examples)

## 1. Chốt cấu hình đo

- **Bản deploy.** Ghi lại URL HTTPS công khai và SHA thực tế đang chạy từ lần deploy đã xác minh. Nếu dùng công cụ deploy của dự án, đối chiếu bản ghi `last-healthy` với deployment hiện tại. [Hướng dẫn deploy Azure](../deployment-azure.md)
- **Máy đo.** Dùng máy riêng ngoài VM ứng dụng, có Git, PowerShell và k6. Ghi lại vùng hoặc mạng của máy đo, phiên bản k6 và SHA của bộ script. Hai API công khai dùng được từ máy đo mà không cần đăng nhập.
- **Dữ liệu.** Chọn một suất chiếu công khai còn mở bán, bắt đầu sau khi dự kiến đo xong và đã có sơ đồ ghế. Lấy UUID phim, UUID suất chiếu và ngày chiếu theo `Asia/Ho_Chi_Minh`. Có thể lấy từ phản hồi `GET /api/v1/showtimes` lúc duyệt lịch. Ghi lại số cụm rạp công khai, phim công khai, suất chiếu tương lai đang mở bán trong bộ dữ liệu và số đơn vị ghế trong `units` của suất đã chọn. Nếu lấy số đếm từ API, dùng `totalItems` cho danh sách cụm rạp và phim, duyệt đủ trang khi đếm suất tương lai mở bán.
- **Mức tải và khung giờ.** Xác nhận giới hạn theo IP ở Core và ingress, thời gian của cửa sổ giới hạn, khung giờ đo và mức tải được phép. Ví dụ dưới dùng 1 → 2 → 3 VU, hai lần ramp 15 giây, giữ tải 60 giây và nghỉ 2 giây sau mỗi request. Đỉnh xấp xỉ 90 request/phút từ máy đo. Dùng cấu hình này khi còn đủ dư địa cho lưu lượng khác. Nếu mức được duyệt thấp hơn, chỉnh số VU hoặc thời gian nghỉ trước khi chạy và giữ cùng cấu hình trong toàn bộ đợt đo. [Tham số k6](../../tests/performance/README.md#run-each-operation)

## 2. Điền cấu hình trong PowerShell

Tại thư mục gốc repository trên máy đo, mở phiên PowerShell mới. Chạy `git rev-parse HEAD` để lưu SHA của bộ script và `k6 version` để lấy phiên bản k6. Điền các giá trị thực tế vào khối dưới. Nếu cửa sổ giới hạn dài hơn 60 giây, tăng `$cooldownSeconds` tương ứng.

```powershell
$env:BASE_URL = 'https://<ten-mien-azure>'
$env:APP_REVISION = '<sha-dang-chay-tren-azure>'
$env:ENVIRONMENT = 'azure'
$env:RUNNER_VERSION = '<phien-ban-k6>'
$env:MOVIE_ID = '<uuid-phim>'
$env:SHOWTIME_DATE = '<yyyy-mm-dd>'
$env:SHOWTIME_IDS = '<uuid-suat-chieu>'
$env:FIXTURE_COUNTS = (@{
    cinemas = [int](Read-Host 'So cum rap cong khai')
    movies = [int](Read-Host 'So phim cong khai')
    showtimes = [int](Read-Host 'So suat chieu tuong lai dang mo ban')
    seatUnits = [int](Read-Host 'So don vi ghe cua suat da chon')
} | ConvertTo-Json -Compress)
$env:PAGE_SIZE = '20'
$env:START_VUS = '1'
$env:MID_VUS = '2'
$env:PEAK_VUS = '3'
$env:RAMP_SECONDS = '15'
$env:STEADY_SECONDS = '60'
$env:PACE_SECONDS = '2'
$cooldownSeconds = 60
```

## 3. Chạy và lấy kết quả

Trong cùng phiên PowerShell, dán khối sau một lần. Khối lệnh kiểm tra suất chiếu và số đơn vị ghế trước, rồi chạy smoke cho cả hai API. Khi cả hai lượt smoke qua, kịch bản chạy tuần tự ba lượt đo tải cho mỗi API, nghỉ giữa các lượt và lưu JSON riêng. Dừng bằng `Ctrl+C` nếu thấy dịch vụ bị ảnh hưởng hoặc phát hiện bản deploy hay dữ liệu đã đổi.

```powershell
$api = "$($env:BASE_URL.TrimEnd('/'))/api/v1"
$listUrl = "$api/showtimes?movieId=$($env:MOVIE_ID)&date=$($env:SHOWTIME_DATE)&page=1&pageSize=$($env:PAGE_SIZE)"
$list = Invoke-RestMethod $listUrl -ErrorAction Stop
$showtime = $list.items | Where-Object { $_.id -eq $env:SHOWTIME_IDS }
if (-not $showtime -or -not $showtime.bookable -or
    [DateTimeOffset]$showtime.scheduledStart -le [DateTimeOffset]::UtcNow) {
    throw 'Suat chieu phai o trang dau, con mo ban va chua bat dau.'
}
$snapshot = Invoke-RestMethod "$api/showtimes/$($env:SHOWTIME_IDS)/seats" -ErrorAction Stop
$expectedUnits = ($env:FIXTURE_COUNTS | ConvertFrom-Json).seatUnits
if ($snapshot.showtime.id -ne $env:SHOWTIME_IDS -or $snapshot.seatVersion -notmatch '^\d+$' -or
    $snapshot.units.Count -eq 0 -or $snapshot.units.Count -ne $expectedUnits) {
    throw 'Kiem tra lai suat chieu, phien ban so do va so don vi ghe.'
}

$outputDir = Join-Path ([IO.Path]::GetTempPath()) "cinema-ext05-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $outputDir -ErrorAction Stop | Out-Null
$runLog = Join-Path $outputDir 'runs.csv'
Write-Host "Ket qua: $outputDir"

function Invoke-Ext05Run($endpoint, $profile, $attempt) {
    $env:ENDPOINT = $endpoint
    $env:PROFILE = $profile
    $fileName = "$endpoint-$profile-$attempt.json"
    $env:OUTPUT_PATH = Join-Path $outputDir $fileName
    $startedAt = [DateTimeOffset]::UtcNow.ToString('o')
    k6 run tests/performance/benchmark.js
    $exitCode = $LASTEXITCODE

    [pscustomobject]@{
        startedAtUtc = $startedAt
        endpoint = $endpoint
        profile = $profile
        attempt = $attempt
        exitCode = $exitCode
        export = $fileName
    } | Export-Csv -LiteralPath $runLog -Append -NoTypeInformation

    if (-not (Test-Path -LiteralPath $env:OUTPUT_PATH)) {
        throw "Dung do: $fileName khong duoc tao (exit $exitCode)."
    }
    $result = Get-Content -LiteralPath $env:OUTPUT_PATH -Raw | ConvertFrom-Json
    if ($result.totals.rateLimitedRequests -gt 0 -or
        $result.totals.httpFailures -gt 0 -or
        $result.totals.contentFailures -gt 0 -or
        $result.measurement.validResponses -eq 0) {
        throw "Dung do: $fileName co loi HTTP, loi du lieu hoac thieu mau hop le."
    }
    if ($exitCode -ne 0) {
        if ($profile -ne 'staged' -or $exitCode -ne 99 -or $result.comparison.passed -ne $false) {
            throw "Dung do: $fileName (exit $exitCode)."
        }
        Write-Warning "$fileName vuot hoac cham nguong p95. Giu lai ket qua nay."
    }
}

$endpoints = 'showtimes', 'seats'
foreach ($endpoint in $endpoints) {
    Invoke-Ext05Run $endpoint 'smoke' 1
}
foreach ($endpoint in $endpoints) {
    foreach ($attempt in 1..3) {
        Start-Sleep -Seconds $cooldownSeconds
        Invoke-Ext05Run $endpoint 'staged' $attempt
    }
}
```

Gửi lại các file JSON, `runs.csv`, SHA script, thông tin máy đo và giới hạn đã dùng. Nếu một lượt bị ngắt, ghi thời điểm, API và lý do, kể cả khi chưa tạo được JSON. Rà soát dữ liệu trước khi chia sẻ và giữ thông tin xác thực bên ngoài báo cáo.

Đọc p50, p95, p99 và throughput trong `measurement` của các lượt `staged`, cùng số lỗi HTTP, lỗi nội dung và số `429` trong `totals`. So sánh p95 chưa làm tròn với **dưới 200 ms** cho lịch chiếu (PERF-06) và **dưới 100 ms** cho trạng thái ghế (PERF-07). Đây là thời gian HTTP nhìn từ máy đo qua HTTPS công khai. [Yêu cầu hiệu năng](../requirement.md) · [Cách đọc JSON](../../tests/performance/README.md#read-the-report)
