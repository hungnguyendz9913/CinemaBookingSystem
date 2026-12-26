import { check, sleep } from "k6";
import execution from "k6/execution";
import http from "k6/http";
import { Counter, Rate, Trend } from "k6/metrics";
import { buildScenario, readConfig } from "./config.js";
import { buildReport, isMeasurement, validLatencyMs } from "./report.js";
import { evaluateResponse, requestPath } from "./response.js";

const config = readConfig(__ENV);
const contentFailed = new Rate("content_failed");
const validResponses = new Counter("valid_responses");
const rateLimited = new Counter("rate_limited_requests");
const validDuration = new Trend("valid_http_duration", true);
const measuredRequests = new Counter("measured_requests");
const measuredValidResponses = new Counter("measured_valid_responses");
const measuredDuration = new Trend("measured_http_duration", true);
const okStatus = http.expectedStatuses(200);

export const options = {
  scenarios: { [config.endpoint]: buildScenario(config) },
  systemTags: ["name", "method", "status", "scenario", "expected_response", "check"],
  summaryTrendStats: ["med", "p(95)", "p(99)"],
  thresholds: {
    http_req_failed: [`rate<=${config.maxHttpFailureRate}`],
    content_failed: ["rate==0"],
    valid_responses: ["count>0"],
    measured_valid_responses: ["count>0"],
    measured_http_duration: [`p(95)<${config.p95LimitMs}`],
  },
};

export default function () {
  const showtimeId = config.showtimeIds?.[execution.scenario.iterationInTest % config.showtimeIds.length];
  const measured = isMeasurement(config, execution.instance.currentTestRunDuration);
  const response = http.get(config.baseUrl + requestPath(config, showtimeId), {
    redirects: 0,
    headers: { Accept: "application/json" },
    responseCallback: okStatus,
    tags: { name: config.operation },
  });
  const result = evaluateResponse(config, response.status, response.body, showtimeId);
  const latency = validLatencyMs(result, response.timings.duration);
  check(result, { "response matches public contract": (value) => value.valid });
  contentFailed.add(result.contentFailed);
  validResponses.add(Number(latency !== null));
  rateLimited.add(Number(result.rateLimited));
  measuredRequests.add(Number(measured));
  measuredValidResponses.add(Number(measured && latency !== null));
  if (latency !== null) {
    validDuration.add(latency);
    if (measured) measuredDuration.add(latency);
  }
  sleep(config.paceSeconds);
}

export function handleSummary(data) {
  const report = buildReport(config, data, new Date().toISOString());
  return {
    [config.outputPath]: `${JSON.stringify(report, null, 2)}\n`,
    stdout: `${config.operation} ${config.profile}: ${report.totals.validResponses}/${report.totals.requests} valid responses. See ${config.outputPath}.\n`,
  };
}
