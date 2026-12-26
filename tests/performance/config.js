const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const label = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const endpoints = {
  showtimes: { operation: "PUB-05", canonicalP95Ms: 200 },
  seats: { operation: "BKG-01", canonicalP95Ms: 100 },
};
const fixtureKeys = ["cinemas", "movies", "showtimes", "seatUnits"];

function readMatch(value, pattern, key, expected) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new Error(`${key} must be ${expected}`);
  }
  return value;
}

function readNumber(env, key, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER, integer = false } = {}) {
  const raw = env[key] ?? String(fallback);
  const number = Number(raw);
  if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(number) ||
      number < min || number > max || (integer && !Number.isSafeInteger(number))) {
    throw new Error(`${key} must be ${integer ? "an integer" : "a number"} between ${min} and ${max}`);
  }
  return number;
}

function readOrigin(value) {
  // k6 has no built-in WHATWG URL parser. The benchmark accepts a DNS name or IPv4 origin.
  const hostLabel = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
  const origin = new RegExp(`^(https?://)(${hostLabel}(?:\\.${hostLabel})*)(?::([0-9]{1,5}))?/?$`, "i");
  const [, protocol, host, port] = origin.exec(value ?? "") ?? [];
  const numericHost = host && /^[0-9.]+$/.test(host);
  const octets = numericHost ? host.split(".") : [];
  if (!host || (port && (+port < 1 || +port > 65535)) ||
      (numericHost && (octets.length !== 4 || octets.some((part) => !/^(0|[1-9]\d{0,2})$/.test(part) || +part > 255)))) {
    throw new Error("BASE_URL must be an HTTP(S) origin with a DNS name or IPv4 address and an optional valid port");
  }
  return protocol.toLowerCase() + host.toLowerCase() + (port ? `:${port}` : "");
}

function readDate(value) {
  const date = readMatch(value, /^\d{4}-\d{2}-\d{2}$/, "SHOWTIME_DATE", "a date in YYYY-MM-DD format");
  const parsed = new Date(date);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error("SHOWTIME_DATE must be a valid calendar date");
  }
  return date;
}

function readFixtureCounts(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("FIXTURE_COUNTS must be a JSON object with cinemas, movies, showtimes and seatUnits");
  }
  if (!data || fixtureKeys.some((key) => !Number.isSafeInteger(data[key]) || data[key] < 1)) {
    throw new Error("FIXTURE_COUNTS needs positive integer cinemas, movies, showtimes and seatUnits");
  }
  return Object.fromEntries(fixtureKeys.map((key) => [key, data[key]]));
}

export function readConfig(env) {
  const baseUrl = readOrigin(env.BASE_URL);
  const endpoint = readMatch(env.ENDPOINT, /^(showtimes|seats)$/, "ENDPOINT", "showtimes or seats");
  const profile = readMatch(env.PROFILE ?? "smoke", /^(smoke|staged)$/, "PROFILE", "smoke or staged");
  const query = endpoint === "showtimes" ? {
    movieId: readMatch(env.MOVIE_ID, uuid, "MOVIE_ID", "a UUID").toLowerCase(),
    date: readDate(env.SHOWTIME_DATE),
    page: 1,
    pageSize: readNumber(env, "PAGE_SIZE", 20, { integer: true, max: 100 }),
    ...(env.CINEMA_CLUSTER_ID === undefined ? {} : {
      cinemaClusterId: readMatch(env.CINEMA_CLUSTER_ID, uuid, "CINEMA_CLUSTER_ID", "a UUID").toLowerCase(),
    }),
  } : undefined;
  const showtimeIds = endpoint === "seats"
    ? (env.SHOWTIME_IDS ?? "").split(",").map((id) =>
      readMatch(id.trim(), uuid, "SHOWTIME_IDS", "a comma-separated list of UUIDs").toLowerCase())
    : undefined;
  const startVus = readNumber(env, "START_VUS", 1, { integer: true });
  const midVus = readNumber(env, "MID_VUS", 2, { integer: true, min: startVus });
  const peakVus = readNumber(env, "PEAK_VUS", 3, { integer: true, min: midVus });
  return {
    baseUrl, endpoint, profile, query, showtimeIds, startVus, midVus, peakVus,
    ...endpoints[endpoint],
    smokeIterations: readNumber(env, "SMOKE_ITERATIONS", Math.max(3, showtimeIds?.length ?? 0), { integer: true }),
    rampSeconds: readNumber(env, "RAMP_SECONDS", 15, { integer: true }),
    steadySeconds: readNumber(env, "STEADY_SECONDS", 60, { integer: true }),
    paceSeconds: readNumber(env, "PACE_SECONDS", 2, { min: 0.01 }),
    p95LimitMs: readNumber(env, "P95_LIMIT_MS", endpoints[endpoint].canonicalP95Ms, { min: 0.001 }),
    maxHttpFailureRate: readNumber(env, "MAX_HTTP_FAILURE_RATE", 0, { min: 0, max: 1 }),
    revision: readMatch(env.APP_REVISION, label, "APP_REVISION", "a Git SHA or simple release tag"),
    environment: readMatch(env.ENVIRONMENT, label, "ENVIRONMENT", "a short environment label"),
    runnerVersion: readMatch(env.RUNNER_VERSION, /^v?\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/, "RUNNER_VERSION", "a k6 version"),
    fixtureCounts: readFixtureCounts(env.FIXTURE_COUNTS),
    outputPath: readMatch(env.OUTPUT_PATH, /[^\r\n]+\.json$/i, "OUTPUT_PATH", "a JSON file path"),
  };
}

export function buildScenario(config) {
  if (config.profile === "smoke") {
    return { executor: "shared-iterations", vus: 1, iterations: config.smokeIterations };
  }
  return {
    executor: "ramping-vus",
    startVUs: config.startVus,
    stages: [
      { duration: `${config.rampSeconds}s`, target: config.midVus },
      { duration: `${config.rampSeconds}s`, target: config.peakVus },
      { duration: `${config.steadySeconds}s`, target: config.peakVus },
    ],
  };
}
