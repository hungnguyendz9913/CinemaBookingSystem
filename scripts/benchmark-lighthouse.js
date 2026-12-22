import { execFileSync } from "node:child_process";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const MOVIE_ID =
  process.env.BENCH_MOVIE_ID ?? "cccc1111-1111-4111-8111-111111111111";
const SHOWTIME_ID =
  process.env.BENCH_SHOWTIME_ID ?? "92222222-2222-4222-8222-222222222222";

const TARGETS = [
  { key: "movie-csr", pair: "Movie", mode: "CSR", path: `/movies/${MOVIE_ID}` },
  {
    key: "movie-ssr",
    pair: "Movie",
    mode: "SSR",
    path: `/share/movies/${MOVIE_ID}`,
  },
  {
    key: "showtime-csr",
    pair: "Showtime",
    mode: "CSR",
    path: `/showtimes/${SHOWTIME_ID}/seats`,
  },
  {
    key: "showtime-ssr",
    pair: "Showtime",
    mode: "SSR",
    path: `/share/showtimes/${SHOWTIME_ID}`,
  },
];

const results = [];

for (const target of TARGETS) {
  const url = `${BASE_URL}${target.path}`;
  const raw = execFileSync(
    "pnpm",
    [
      "dlx",
      "lighthouse",
      url,
      "--preset=desktop",
      "--chrome-flags=--headless=new --no-sandbox",
      "--output=json",
      "--quiet",
    ],
    {
      encoding: "utf8",
      maxBuffer: 25 * 1024 * 1024,
    },
  );

  const report = JSON.parse(raw);
  results.push({
    ...target,
    url: report.finalDisplayedUrl ?? url,
    lighthouseVersion: report.lighthouseVersion ?? "unknown",
    performance: Math.round((report.categories?.performance?.score ?? 0) * 100),
    accessibility: Math.round(
      (report.categories?.accessibility?.score ?? 0) * 100,
    ),
    bestPractices: Math.round(
      (report.categories?.["best-practices"]?.score ?? 0) * 100,
    ),
    seo: Math.round((report.categories?.seo?.score ?? 0) * 100),
    fcpMs: Math.round(
      report.audits?.["first-contentful-paint"]?.numericValue ?? 0,
    ),
    lcpMs: Math.round(
      report.audits?.["largest-contentful-paint"]?.numericValue ?? 0,
    ),
    tbtMs: Math.round(
      report.audits?.["total-blocking-time"]?.numericValue ?? 0,
    ),
    cls: Number(
      (report.audits?.["cumulative-layout-shift"]?.numericValue ?? 0).toFixed(
        4,
      ),
    ),
    speedIndexMs: Math.round(report.audits?.["speed-index"]?.numericValue ?? 0),
  });
}

console.log(JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2));
