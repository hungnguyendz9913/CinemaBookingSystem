# EXT-05 showtime and seat status benchmarks

The k6 runner measures the public reads defined in [API Design §11](../../doc/api-design.md). `showtimes` exercises `PUB-05`, and `seats` exercises `BKG-01` without the checkout bootstrap flag. The benchmark sends GET requests through the public proxy.

## Prepare a local fixture

Use k6 **2.3.0**, Node.js 22 for repository tests, and the [local Compose prerequisites](../../README.md#docker-and-ci). Keep the benchmark runner separate from the application containers. The following PowerShell examples assume the local Web origin is `http://localhost:3000`.

```powershell
$env:DEMO_SEED_ENABLED = 'true'
docker compose -p cinema-ext05-local up -d --build --wait
$origin = 'http://localhost:3000'
$api = 'http://127.0.0.1:3000/api/v1'
```

Use a seeded active cinema and published movie. The reference catalogue uses **Cinema Quận 1** and **Dòng Sông Ký Ức**. Some demo showtimes already have on-sale status but have no materialized seat snapshot. For a repeatable 80-unit fixture in this isolated development stack, publish an eight-row, ten-seat regular layout and use the open-sales operation to initialize the snapshot. The setup requires the local seeded Admin account. The actual benchmark uses public APIs without Admin credentials.

```powershell
$credential = Get-Credential -UserName 'admin@cinema.local' -Message 'Local Compose Admin'
$login = Invoke-RestMethod "$api/auth/login" -Method Post -ContentType 'application/json' -Headers @{ Origin = $origin } -Body (@{
  email = $credential.UserName
  password = $credential.GetNetworkCredential().Password
} | ConvertTo-Json)
$adminHeaders = @{ Origin = $origin; Authorization = "Bearer $($login.accessToken)" }
Remove-Variable credential,login

$cinemaId = '11111111-1111-4111-8111-111111111111'
$movieId = 'cccc1111-1111-4111-8111-111111111111'
$room = Invoke-RestMethod "$api/admin/cinema-clusters/$cinemaId/rooms" -Method Post -ContentType 'application/json' -Headers $adminHeaders -Body (@{
  name = "EXT-05 $([guid]::NewGuid().ToString('N').Substring(0,8))"
} | ConvertTo-Json)

$seats = @(0..7 | ForEach-Object {
  $y = $_
  $row = [string]('ABCDEFGH'[$y])
  0..9 | ForEach-Object {
    $x = $_
    @{ rowLabel=$row; seatNumber=($x+1); label="$row$($x+1)"; segmentIndex=0; segmentOrder=$x
       gridX=$x; gridY=$y; seatType='regular'; coupleGroup=$null }
  }
})
$publishHeaders = $adminHeaders + @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$null = Invoke-RestMethod "$api/admin/rooms/$($room.id)/seat-map/versions" -Method Post -ContentType 'application/json' -Headers $publishHeaders -Body (@{
  expectedVersion = $null; seats = $seats
} | ConvertTo-Json -Depth 5)

$schedule = [DateTimeOffset]::UtcNow.AddDays(7)
$showtime = Invoke-RestMethod "$api/operations/showtimes" -Method Post -ContentType 'application/json' -Headers $adminHeaders -Body (@{
  movieId = $movieId; roomId = $room.id; format = '2d'; scheduledStart = $schedule.ToString('o')
} | ConvertTo-Json)
$openHeaders = $adminHeaders + @{ 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$null = Invoke-RestMethod "$api/operations/showtimes/$($showtime.id)/transitions" -Method Post -ContentType 'application/json' -Headers $openHeaders -Body '{"action":"open_sales"}'
Remove-Variable adminHeaders,publishHeaders,openHeaders

$date = $schedule.ToOffset([TimeSpan]::FromHours(7)).ToString('yyyy-MM-dd')
$list = Invoke-RestMethod "$api/showtimes?movieId=$movieId&date=$date&page=1&pageSize=20"
$snapshot = Invoke-RestMethod "$api/showtimes/$($showtime.id)/seats"
if ($list.items.id -notcontains $showtime.id -or $snapshot.showtime.id -ne $showtime.id -or $snapshot.units.Count -ne 80) {
  throw 'The benchmark fixture is incomplete'
}

$showtimes = Invoke-RestMethod "$api/showtimes?pageSize=100"
if ($showtimes.totalItems -gt $showtimes.items.Count) { throw 'Paginate the public list before recording fixture counts' }
$fixtureCounts = @{
  cinemas = (Invoke-RestMethod "$api/cinema-clusters?pageSize=100").totalItems
  movies = (Invoke-RestMethod "$api/movies?pageSize=100").totalItems
  showtimes = @($showtimes.items | Where-Object { $_.bookable -and [DateTimeOffset]$_.scheduledStart -gt [DateTimeOffset]::UtcNow }).Count
  seatUnits = $snapshot.units.Count
}
```

The staged examples used 2 public cinemas, 15 movies, 37 bookable future showtimes and 80 units in the selected room. Discovery results change as showtimes expire and local data changes. Keep the selected IDs, cinema-local date, fixture counts and revision fixed within each comparable group. Azure operators pick equivalent permitted data under the [Azure deployment guide](../../doc/deployment-azure.md) because development seeding is disabled there.

## Run each operation

```powershell
$env:BASE_URL = 'http://127.0.0.1:3000'
$env:APP_REVISION = (git rev-parse HEAD)
$env:ENVIRONMENT = 'local-compose'
$env:RUNNER_VERSION = '2.3.0' # Check k6 version on the actual runner.
$env:FIXTURE_COUNTS = ($fixtureCounts | ConvertTo-Json -Compress)
$env:MOVIE_ID = $movieId
$env:SHOWTIME_DATE = $date
$env:SHOWTIME_IDS = $showtime.id
$outputDir = Join-Path ([IO.Path]::GetTempPath()) 'cinema-k6-results'
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null

# Run one endpoint/profile combination at a time.
$env:ENDPOINT = 'showtimes' # showtimes or seats
$env:PROFILE = 'smoke'     # smoke or staged
$env:OUTPUT_PATH = Join-Path $outputDir "$($env:ENDPOINT)-$($env:PROFILE).json"
k6 run tests/performance/benchmark.js
```

Run smoke for each endpoint first. For the staged checks, set `PROFILE=staged` and run each endpoint separately with a distinct output filename. Allow at least one 60-second limit window between the staged runs at the default Core setting. Check the configured Core IP limit before increasing the load. The default staged profile peaks at three VUs with a two-second pause per iteration, giving an approximate upper bound of 90 requests/minute from one runner, under Core's default 120 requests/minute/IP. Record any 429 responses.

| Environment variable | Meaning and default |
| --- | --- |
| `BASE_URL` | Required HTTP(S) origin with a DNS hostname or IPv4 address and optional port. |
| `ENDPOINT`, `PROFILE` | Required `showtimes` or `seats` endpoint. Profile defaults to `smoke`. |
| `MOVIE_ID`, `SHOWTIME_DATE`, `CINEMA_CLUSTER_ID`, `PAGE_SIZE` | List scope. Movie and cinema-local date are required for `showtimes`. Cinema is optional. The first page defaults to 20 items, with a maximum of 100. |
| `SHOWTIME_IDS` | Required for `seats`. Supply a comma-separated list of public showtime UUIDs. The runner rotates through them. |
| `APP_REVISION`, `ENVIRONMENT`, `RUNNER_VERSION`, `FIXTURE_COUNTS` | Required revision SHA or simple tag, sanitized environment label, k6 version and JSON counts for `cinemas`, `movies`, `showtimes` and `seatUnits`. On Azure, record the revision deployed by the operator. |
| `SMOKE_ITERATIONS` | One VU and three iterations by default, or more when needed to include all seat IDs. |
| `START_VUS`, `MID_VUS`, `PEAK_VUS` | Nondecreasing stage targets, default 1 → 2 → 3. |
| `RAMP_SECONDS`, `STEADY_SECONDS`, `PACE_SECONDS` | Each ramp defaults to 15 s, the final constant-load stage to 60 s and the pause after each request to 2 s. |
| `P95_LIMIT_MS`, `MAX_HTTP_FAILURE_RATE` | Configured k6 thresholds, default p95 strictly below 200 ms for list or 100 ms for seats and HTTP failure rate at most zero. Content failures and a measurement without valid samples fail the run. |
| `OUTPUT_PATH` | Required local JSON path. Create the parent directory first and use a unique filename for each run. |

To verify bad input, use an invalid scheme with `k6 inspect --include-system-env-vars tests/performance/benchmark.js` and expect an init error. On loopback, a closed port or a controlled server returning a 200 with empty data must produce a nonzero exit. The deterministic tooling suites run with `pnpm exec vitest run tests/performance --maxWorkers=1`.

## Read the report

The JSON export records the configured profile, client-observed HTTP duration in milliseconds (p50, p95 and p99 for valid responses), request throughput, HTTP and content failures, 429 count and k6 threshold outcomes. The steady measurement starts after the two ramps. Steady throughput divides requests started in that window by its configured duration. Core and database timing require separate measurements.

Use `comparison` for the canonical PERF p95 decision at the recorded load. A smoke result has no canonical pass/fail. An experimental threshold can differ from the canonical threshold, so retain both outcomes in reporting. A completed threshold failure still writes JSON and returns a nonzero k6 exit code. Empty or bad responses contribute to request/failure counts and are excluded from valid-response latency.

The [list example](examples/showtimes-local.json) and [seat example](examples/seats-local.json) are sanitized Compose exports. They are tooling verification evidence for EXT-05, with Azure scope, runner, final reporting and three comparable repetitions handled in the follow-up change.
