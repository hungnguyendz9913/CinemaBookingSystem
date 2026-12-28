# Run the EXT-05 k6 benchmark on Azure

Use this runbook to measure two public APIs on the running Azure deployment. `PUB-05` lists showtimes and `BKG-01` reads seat availability. Both scenarios use HTTPS GET requests against approved sample data. [Issue #81](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/81) · [API Design, sections 11.1 and 11.5](../api-design.md#11-endpoint-request-and-response-examples)

## 1. Confirm the benchmark inputs

- **Deployment.** Record the public HTTPS origin and the Git SHA verified to be running. If you use the project's deployment helper, check its `last-healthy` record against the current deployment. [Azure deployment guide](../deployment-azure.md)
- **Runner.** Use a machine separate from the application VM with Git, PowerShell, and k6 installed. Record its region or network, k6 version, and the benchmark script's Git SHA. Both public APIs are accessible without signing in.
- **Sample data.** Choose a public showtime on sale with a populated seat map that starts after the measurement window. Get the movie UUID, showtime UUID, and screening date in `Asia/Ho_Chi_Minh` from `GET /api/v1/showtimes`. Record the number of public cinema clusters, public movies, future showtimes on sale, and entries in `units` for the selected showtime. Use `totalItems` for cinema and movie counts. Check every page when counting future showtimes on sale.
- **Load and test window.** Confirm the per-IP limits at Core and ingress, the rate-limit window, the approved test window, and the permitted request volume. The example uses 1 → 2 → 3 virtual users, two 15-second ramps, a 60-second steady stage, and a 2-second pause between requests. At peak, the runner can send approximately 90 requests per minute. Allow room for other traffic. If the approved budget is lower, adjust the virtual-user counts or pause before starting and keep those settings fixed across the series. [k6 parameters](../../tests/performance/README.md#run-each-operation)

## 2. Set the PowerShell configuration

Open a fresh PowerShell session at the repository root on the runner. Run `git rev-parse HEAD` to record the benchmark script's Git SHA and `k6 version` to get the runner version. Fill in the values below. If the effective rate-limit window is longer than 60 seconds, increase `$cooldownSeconds` to match.

```powershell
$env:BASE_URL = 'https://<azure-hostname>'
$env:APP_REVISION = '<deployed-commit-sha>'
$env:ENVIRONMENT = 'azure'
$env:RUNNER_VERSION = '<k6-version>'
$env:MOVIE_ID = '<movie-uuid>'
$env:SHOWTIME_DATE = '<yyyy-mm-dd>'
$env:SHOWTIME_IDS = '<showtime-uuid>'
$env:FIXTURE_COUNTS = (@{
    cinemas = [int](Read-Host 'Number of public cinema clusters')
    movies = [int](Read-Host 'Number of public movies')
    showtimes = [int](Read-Host 'Number of future showtimes on sale')
    seatUnits = [int](Read-Host 'Number of seat units for the selected showtime')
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

## 3. Run the benchmark and collect results

Paste the following block into the same PowerShell session. It checks the showtime and seat unit count, then runs smoke tests for both APIs. If both pass, it runs three staged trials per API in sequence, waits between trials, and writes a separate JSON file for each run. Press `Ctrl+C` if the service is affected or if the deployment or sample data changes.

```powershell
$api = "$($env:BASE_URL.TrimEnd('/'))/api/v1"
$listUrl = "$api/showtimes?movieId=$($env:MOVIE_ID)&date=$($env:SHOWTIME_DATE)&page=1&pageSize=$($env:PAGE_SIZE)"
$list = Invoke-RestMethod $listUrl -ErrorAction Stop
$showtime = $list.items | Where-Object { $_.id -eq $env:SHOWTIME_IDS }
if (-not $showtime -or -not $showtime.bookable -or
    [DateTimeOffset]$showtime.scheduledStart -le [DateTimeOffset]::UtcNow) {
    throw 'The showtime must appear on the first page, be on sale, and start in the future.'
}
$snapshot = Invoke-RestMethod "$api/showtimes/$($env:SHOWTIME_IDS)/seats" -ErrorAction Stop
$expectedUnits = ($env:FIXTURE_COUNTS | ConvertFrom-Json).seatUnits
if ($snapshot.showtime.id -ne $env:SHOWTIME_IDS -or $snapshot.seatVersion -notmatch '^\d+$' -or
    $snapshot.units.Count -eq 0 -or $snapshot.units.Count -ne $expectedUnits) {
    throw 'Check the showtime, seat map version, and seat unit count.'
}

$outputDir = Join-Path ([IO.Path]::GetTempPath()) "cinema-ext05-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $outputDir -ErrorAction Stop | Out-Null
$runLog = Join-Path $outputDir 'runs.csv'
Write-Host "Results: $outputDir"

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
        throw "Stopping because $fileName was not created (exit $exitCode)."
    }
    $result = Get-Content -LiteralPath $env:OUTPUT_PATH -Raw | ConvertFrom-Json
    if ($result.totals.rateLimitedRequests -gt 0 -or
        $result.totals.httpFailures -gt 0 -or
        $result.totals.contentFailures -gt 0 -or
        $result.measurement.validResponses -eq 0) {
        throw "Stopping because $fileName reports HTTP errors, content errors, or no valid samples."
    }
    if ($exitCode -ne 0) {
        if ($profile -ne 'staged' -or $exitCode -ne 99 -or $result.comparison.passed -ne $false) {
            throw "Stopping after $fileName (exit $exitCode)."
        }
        Write-Warning "$fileName reached or exceeded the p95 threshold. Keep this result."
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

Share the JSON files, `runs.csv`, the benchmark script's Git SHA, the runner details, and the rate limits used. For an interrupted run, record the time, API, and reason even if the JSON file was never created. Review the files before sharing and keep credentials out of the report.

Read p50, p95, p99, and throughput from `measurement` in the staged results. Read HTTP failures, content failures, and HTTP `429` counts from `totals`. Compare the unrounded p95 against the strict targets of **under 200 ms** for the showtime list (PERF-06) and **under 100 ms** for seat availability (PERF-07). These are HTTP response times observed by the runner over the public HTTPS path. [Performance requirements](../requirement.md) · [How to read the JSON](../../tests/performance/README.md#read-the-report)
