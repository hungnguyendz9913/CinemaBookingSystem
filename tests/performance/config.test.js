import { describe, expect, it } from "vitest";
import { buildScenario, readConfig } from "./config.js";
const movie = "cccc1111-1111-4111-8111-111111111111";
const room = "73bc9747-6eb5-42bf-af44-fb872dd4422f";
const env = {
  BASE_URL: "http://localhost:3000/",
  ENDPOINT: "showtimes",
  MOVIE_ID: movie,
  SHOWTIME_DATE: "2027-01-01",
  APP_REVISION: "16f4e8e",
  ENVIRONMENT: "local-compose",
  RUNNER_VERSION: "2.3.0",
  FIXTURE_COUNTS: '{"cinemas":2,"movies":15,"showtimes":39,"seatUnits":80}',
  OUTPUT_PATH: "./result.json",
};

describe("benchmark configuration", () => {
  it("selects a list smoke with public query scope and defaults", () => {
    const config = readConfig(env);
    expect(config).toMatchObject({
      baseUrl: "http://localhost:3000",
      endpoint: "showtimes",
      operation: "PUB-05",
      query: { movieId: movie, date: "2027-01-01", page: 1, pageSize: 20 },
      profile: "smoke",
      smokeIterations: 3,
      paceSeconds: 2,
      p95LimitMs: 200,
      fixtureCounts: { cinemas: 2, movies: 15, showtimes: 39, seatUnits: 80 },
    });
    expect(buildScenario(config)).toEqual({ executor: "shared-iterations", vus: 1, iterations: 3 });
  });

  it("selects the public seat snapshot with explicitly overridden load settings", () => {
    const input = {
      ...env, ENDPOINT: "seats", SHOWTIME_IDS: room, PROFILE: "staged",
      START_VUS: "2", MID_VUS: "3", PEAK_VUS: "4", RAMP_SECONDS: "8",
      STEADY_SECONDS: "40", PACE_SECONDS: "3.5", P95_LIMIT_MS: "90",
      MAX_HTTP_FAILURE_RATE: "0.02",
    };
    const config = readConfig(input);
    expect(config).toMatchObject({
      endpoint: "seats", operation: "BKG-01", profile: "staged",
      showtimeIds: [room], startVus: 2, midVus: 3, peakVus: 4, rampSeconds: 8,
      steadySeconds: 40, paceSeconds: 3.5, p95LimitMs: 90, maxHttpFailureRate: 0.02,
    });
    expect(buildScenario(config)).toMatchObject({
      executor: "ramping-vus",
      startVUs: 2,
      stages: [
        { duration: "8s", target: 3 },
        { duration: "8s", target: 4 },
        { duration: "40s", target: 4 },
      ],
    });
  });

  it.each([
    ["BASE_URL", "ftp://localhost"], ["BASE_URL", "http://secret@localhost"],
    ["BASE_URL", "http://localhost:99999"], ["BASE_URL", "http://localhost/?secret=x"],
    ["BASE_URL", "http://999.999.0.1"], ["BASE_URL", ""],
    ["ENDPOINT", "both"], ["PROFILE", "invalid"], ["SHOWTIME_DATE", "2027-02-29"],
    ["MOVIE_ID", "invalid"], ["PAGE_SIZE", "101"], ["RAMP_SECONDS", "0"],
    ["PEAK_VUS", "0"], ["PACE_SECONDS", "Infinity"], ["MAX_HTTP_FAILURE_RATE", "1.1"],
    ["FIXTURE_COUNTS", '{"cinemas":2}'], ["OUTPUT_PATH", "stdout"],
  ])("rejects an invalid %s before running a request", (key, value) => {
    expect(() => readConfig({ ...env, [key]: value })).toThrow(key);
  });

  it("rejects incomplete seat fixtures", () => {
    expect(() => readConfig({ ...env, ENDPOINT: "seats" })).toThrow("SHOWTIME_IDS");
    expect(() => readConfig({ ...env, ENDPOINT: "seats", SHOWTIME_IDS: room + "," })).toThrow("SHOWTIME_IDS");
  });
});
