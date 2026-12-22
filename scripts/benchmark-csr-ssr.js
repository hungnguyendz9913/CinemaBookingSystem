import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const MOVIE_ID =
  process.env.BENCH_MOVIE_ID ?? "cccc1111-1111-4111-8111-111111111111";
const SHOWTIME_ID =
  process.env.BENCH_SHOWTIME_ID ?? "92222222-2222-4222-8222-222222222222";
const RUNS = Math.max(1, Number.parseInt(process.env.BENCH_RUNS ?? "5", 10));

const TARGETS = [
  {
    key: "movie-csr",
    pair: "Movie",
    mode: "CSR",
    path: `/movies/${MOVIE_ID}`,
    readySelector: "h1",
  },
  {
    key: "movie-ssr",
    pair: "Movie",
    mode: "SSR",
    path: `/share/movies/${MOVIE_ID}`,
    readySelector: "h1",
  },
  {
    key: "showtime-csr",
    pair: "Showtime",
    mode: "CSR",
    path: `/showtimes/${SHOWTIME_ID}/seats`,
    readySelector: "h1",
  },
  {
    key: "showtime-ssr",
    pair: "Showtime",
    mode: "SSR",
    path: `/share/showtimes/${SHOWTIME_ID}`,
    readySelector: "h1",
  },
];

/**
 * Compute median, min, and max for a numeric series.
 * @param {number[]} values
 */
function summarize(values) {
  const valid = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (valid.length === 0) {
    return { median: null, min: null, max: null };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    median: Number(median.toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

/**
 * Dynamically load Playwright's `chromium` from the `e2e` workspace.
 */
async function loadChromium() {
  const playwrightEntry = pathToFileURL(
    path.join(REPO_ROOT, "e2e/node_modules/@playwright/test/index.mjs"),
  ).href;
  const mod = await import(playwrightEntry);
  return mod.chromium;
}

/**
 * Measure a single page navigation (TTFB, response end, FCP, LCP, H1 ready, transferred JS bytes).
 * @param {any} page
 * @param {string} url
 * @param {string} readySelector
 */
async function measureOnce(page, url, readySelector) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");

  /** @type {Map<string, string>} */
  const requestTypes = new Map();
  let transferredJsBytes = 0;
  let totalTransferredBytes = 0;

  cdp.on("Network.requestWillBeSent", (/** @type {any} */ event) => {
    requestTypes.set(event.requestId, event.type ?? "Other");
  });
  cdp.on("Network.loadingFinished", (/** @type {any} */ event) => {
    const encoded = Number(event.encodedDataLength ?? 0);
    totalTransferredBytes += encoded;
    if (requestTypes.get(event.requestId) === "Script") {
      transferredJsBytes += encoded;
    }
  });

  await page.addInitScript(() => {
    const w = /** @type {any} */ (globalThis);
    w.__lcpMs = null;
    try {
      const obs = new w.PerformanceObserver((/** @type {any} */ list) => {
        const entries = list.getEntries();
        if (entries.length > 0) {
          w.__lcpMs = entries[entries.length - 1].startTime;
        }
      });
      obs.observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      // Ignore if unsupported
    }
  });

  const navStartWall = performance.now();
  const response = await page.goto(url, { waitUntil: "load" });
  await page.waitForSelector(readySelector, { state: "visible", timeout: 15_000 });
  const headingReadyMs = performance.now() - navStartWall;
  // Allow LCP observer to settle after heading/main content paint
  await page.waitForTimeout(250);

  const perf = await page.evaluate(() => {
    const w = /** @type {any} */ (globalThis);
    const nav = w.performance.getEntriesByType("navigation")[0];
    const fcpEntry = w.performance.getEntriesByName("first-contentful-paint")[0];
    return {
      ttfbMs: nav ? nav.responseStart - nav.requestStart : null,
      responseMs: nav ? nav.responseEnd - nav.requestStart : null,
      fcpMs: fcpEntry ? fcpEntry.startTime : null,
      lcpMs: typeof w.__lcpMs === "number" ? w.__lcpMs : null,
      scriptCount: w.document.querySelectorAll("script").length,
    };
  });

  await cdp.detach();

  return {
    status: response?.status() ?? 0,
    ttfbMs: perf.ttfbMs,
    responseMs: perf.responseMs,
    fcpMs: perf.fcpMs,
    lcpMs: perf.lcpMs ?? perf.fcpMs,
    headingReadyMs,
    transferredJsKb: Number((transferredJsBytes / 1024).toFixed(2)),
    totalTransferredKb: Number((totalTransferredBytes / 1024).toFixed(2)),
    scriptCount: perf.scriptCount,
  };
}

/**
 * Run Cold (fresh context per run) and Warm (reused context with cache) measurements.
 * @param {any} browser
 * @param {typeof TARGETS[number]} target
 */
async function benchmarkTarget(browser, target) {
  const url = `${BASE_URL}${target.path}`;

  /** @type {Array<Awaited<ReturnType<typeof measureOnce>>>} */
  const coldRuns = [];
  for (let i = 0; i < RUNS; i += 1) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    try {
      const page = await context.newPage();
      coldRuns.push(await measureOnce(page, url, target.readySelector));
    } finally {
      await context.close();
    }
  }

  /** @type {Array<Awaited<ReturnType<typeof measureOnce>>>} */
  const warmRuns = [];
  const warmContext = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  try {
    // Prime HTTP cache once before recording warm runs
    const primerPage = await warmContext.newPage();
    await measureOnce(primerPage, url, target.readySelector);
    await primerPage.close();

    for (let i = 0; i < RUNS; i += 1) {
      const page = await warmContext.newPage();
      warmRuns.push(await measureOnce(page, url, target.readySelector));
      await page.close();
    }
  } finally {
    await warmContext.close();
  }

  /** @param {typeof coldRuns} samples */
  const aggregate = (samples) => ({
    status: samples[0]?.status ?? 0,
    scriptCount: samples[0]?.scriptCount ?? 0,
    ttfbMs: summarize(samples.map((s) => s.ttfbMs)),
    responseMs: summarize(samples.map((s) => s.responseMs)),
    fcpMs: summarize(samples.map((s) => s.fcpMs)),
    lcpMs: summarize(samples.map((s) => s.lcpMs)),
    headingReadyMs: summarize(samples.map((s) => s.headingReadyMs)),
    transferredJsKb: summarize(samples.map((s) => s.transferredJsKb)),
    totalTransferredKb: summarize(samples.map((s) => s.totalTransferredKb)),
  });

  return {
    ...target,
    url,
    cold: aggregate(coldRuns),
    warm: aggregate(warmRuns),
  };
}

/**
 * Detect a local system Chromium/Chrome binary if Playwright's managed cache is not installed on the host.
 * @returns {string | undefined}
 */
function findSystemChromium() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

async function main() {
  const chromium = await loadChromium();
  const launchOptions = { headless: true };
  let browser;
  try {
    browser = await chromium.launch(launchOptions);
  } catch (err) {
    const executablePath = findSystemChromium();
    if (!executablePath) {
      throw err;
    }
    browser = await chromium.launch({ ...launchOptions, executablePath });
  }

  try {
    const results = [];
    for (const target of TARGETS) {
      results.push(await benchmarkTarget(browser, target));
    }

    const report = {
      timestamp: new Date().toISOString(),
      environment: {
        platform: `${os.platform()} ${os.release()} (${os.arch()})`,
        cpu: os.cpus()[0]?.model ?? "unknown",
        cpuCores: os.cpus().length,
        memoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
        nodeVersion: process.version,
        chromiumVersion: browser.version(),
        baseUrl: BASE_URL,
        viewport: "1280x800",
        runsPerCondition: RUNS,
      },
      dataset: {
        movieId: MOVIE_ID,
        showtimeId: SHOWTIME_ID,
      },
      results,
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
