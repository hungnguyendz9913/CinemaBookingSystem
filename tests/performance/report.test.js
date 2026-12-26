import { expect, it } from "vitest";
import { buildReport, isMeasurement, validLatencyMs } from "./report.js";

const config = {
  endpoint: "showtimes", operation: "PUB-05", profile: "staged",
  startVus: 1, midVus: 2, peakVus: 3, rampSeconds: 15, steadySeconds: 60, paceSeconds: 2,
  canonicalP95Ms: 200, p95LimitMs: 230, maxHttpFailureRate: 0.01,
  revision: "16f4e8e", environment: "local-compose", runnerVersion: "2.3.0",
  fixtureCounts: { cinemas: 2, movies: 15, showtimes: 39, seatUnits: 80 },
  query: { movieId: "demo", date: "2027-01-01", page: 1, pageSize: 20 },
  baseUrl: "https://private-host.invalid", outputPath: "/private/result.json", secret: "do-not-export",
};
const counter = (count, rate) => ({ values: { count, rate } });
const latency = (p95) => ({ values: { med: 25, "p(95)": p95, "p(99)": 250 } });
const data = {
  state: { testRunDurationMs: 92000 },
  metrics: {
    http_reqs: counter(92, 1),
    http_req_failed: { values: { rate: 2 / 92, passes: 2, fails: 90 }, thresholds: { "rate<=0.01": { ok: false } } },
    content_failed: { values: { rate: 1 / 92, passes: 1, fails: 91 } },
    rate_limited_requests: counter(1),
    valid_responses: counter(89),
    valid_http_duration: latency(205),
    measured_requests: counter(60),
    measured_valid_responses: counter(58),
    measured_http_duration: { ...latency(200), thresholds: { "p(95)<230": { ok: true } } },
    "url:https://private-host.invalid": counter(100),
  },
};
const exportedAt = "2026-12-25T12:00:00.000Z";

it("omits unusable latencies and isolates samples taken at the steady load", () => {
  expect(validLatencyMs({ valid: false }, 2)).toBeNull();
  expect(validLatencyMs({ valid: true }, 0)).toBe(0);
  expect(validLatencyMs({ valid: true }, Number.NaN)).toBeNull();
  expect(isMeasurement(config, 29_999)).toBe(false);
  expect(isMeasurement(config, 30_000)).toBe(true);
  expect(isMeasurement(config, 90_000)).toBe(false);
  expect(isMeasurement({ ...config, profile: "smoke" }, 0)).toBe(true);
});

it("keeps counts, load, thresholds and strict PERF results separate from exploratory criteria", () => {
  const report = buildReport(config, data, exportedAt);
  expect(report).toMatchObject({
    operation: "PUB-05", revision: "16f4e8e", exportedAt,
    totals: {
      requests: 92, requestsPerSecond: 1, validResponses: 89, httpFailures: 2,
      httpFailureRate: 2 / 92, contentFailures: 1, rateLimitedRequests: 1,
      validLatencyMs: { p50: 25, p95: 205, p99: 250 },
    },
    measurement: {
      phase: "steady", requests: 60, validResponses: 58, requestsPerSecond: 1,
      validLatencyMs: { p95: 200 },
    },
    comparison: { requirement: "PERF-06", limitMs: 200, observedP95Ms: 200, passed: false },
    thresholds: {
      http_req_failed: { "rate<=0.01": false },
      measured_http_duration: { "p(95)<230": true },
    },
  });
  expect(JSON.stringify(report)).not.toMatch(/private-host|private\/result|do-not-export/);
});

it("records absent valid samples as null instead of zero or a passing result", () => {
  const report = buildReport({
    ...config, endpoint: "seats", operation: "BKG-01", canonicalP95Ms: 100,
    profile: "smoke", query: undefined, showtimeIds: ["demo-showtime"], smokeIterations: 3,
  }, { metrics: { http_reqs: counter(3, 2) } }, exportedAt);
  expect(report).toMatchObject({
    operation: "BKG-01",
    totals: { validResponses: 0, validLatencyMs: null },
    measurement: { phase: "smoke", validResponses: 0, validLatencyMs: null },
    comparison: { requirement: "PERF-07", limitMs: 100, observedP95Ms: null, passed: null },
  });
});
