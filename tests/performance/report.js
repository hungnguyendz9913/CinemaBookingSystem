import { buildScenario } from "./config.js";

const thresholdMetrics = [
  "http_req_failed", "content_failed", "valid_responses",
  "measured_valid_responses", "measured_http_duration",
];

export function validLatencyMs(result, durationMs) {
  return result.valid && Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null;
}

export function isMeasurement(config, elapsedMs) {
  if (config.profile === "smoke") return true;
  const startMs = 2 * config.rampSeconds * 1_000;
  return elapsedMs >= startMs && elapsedMs < startMs + config.steadySeconds * 1_000;
}

function percentiles(values) {
  if (!values || !Number.isFinite(values["p(95)"])) return null;
  return { p50: values.med, p95: values["p(95)"], p99: values["p(99)"] };
}

function thresholdResults(metrics) {
  return Object.fromEntries(thresholdMetrics
    .filter((name) => metrics[name]?.thresholds)
    .map((name) => [
      name,
      Object.fromEntries(Object.entries(metrics[name].thresholds)
        .map(([expression, result]) => [expression, result.ok === true])),
    ]));
}

export function buildReport(config, { metrics, state }, exportedAt) {
  const requests = metrics.http_reqs?.values ?? {};
  const httpFailures = metrics.http_req_failed?.values ?? {};
  const contentFailures = metrics.content_failed?.values ?? {};
  const validResponses = metrics.valid_responses?.values.count ?? 0;
  const measuredRequests = metrics.measured_requests?.values.count ?? 0;
  const measuredValid = metrics.measured_valid_responses?.values.count ?? 0;
  const smoke = config.profile === "smoke";
  const measuredLatency = measuredValid > 0 ? percentiles(metrics.measured_http_duration?.values) : null;
  const limitMs = config.canonicalP95Ms;
  return {
    schemaVersion: 1,
    operation: config.operation,
    endpoint: config.endpoint,
    revision: config.revision,
    environment: config.environment,
    runnerVersion: config.runnerVersion,
    exportedAt,
    dataset: {
      timezone: "Asia/Ho_Chi_Minh",
      counts: config.fixtureCounts,
      ...(config.query ? { query: config.query } : { showtimeIds: config.showtimeIds }),
    },
    profile: {
      name: config.profile,
      scenario: buildScenario(config),
      paceSeconds: config.paceSeconds,
      p95LimitMs: config.p95LimitMs,
      maxHttpFailureRate: config.maxHttpFailureRate,
    },
    totals: {
      elapsedMs: state?.testRunDurationMs ?? null,
      requests: requests.count ?? 0,
      requestsPerSecond: requests.rate ?? 0,
      validResponses,
      httpFailures: httpFailures.passes ?? 0,
      httpFailureRate: httpFailures.rate ?? 0,
      contentFailures: contentFailures.passes ?? 0,
      contentFailureRate: contentFailures.rate ?? 0,
      rateLimitedRequests: metrics.rate_limited_requests?.values.count ?? 0,
      validLatencyMs: validResponses > 0 ? percentiles(metrics.valid_http_duration?.values) : null,
    },
    measurement: {
      phase: smoke ? "smoke" : "steady",
      windowSeconds: smoke ? null : config.steadySeconds,
      requests: measuredRequests,
      requestsPerSecond: smoke ? (requests.rate ?? 0) : measuredRequests / config.steadySeconds,
      validResponses: measuredValid,
      validLatencyMs: measuredLatency,
    },
    comparison: {
      requirement: config.endpoint === "showtimes" ? "PERF-06" : "PERF-07",
      limitMs,
      observedP95Ms: measuredLatency?.p95 ?? null,
      passed: smoke || !measuredLatency ? null : measuredLatency.p95 < limitMs,
    },
    thresholds: thresholdResults(metrics),
  };
}
