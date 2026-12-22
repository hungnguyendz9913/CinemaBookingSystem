# CSR vs. SSR Evaluation Report (`ARC-01`, `AD-09`)

> **References:** `doc/requirement.md` (`ARC-01`, `SEC-04`), `doc/system-architecture.md` (`AD-09`, `§3.3`, `§10.2`), `openspec/changes/public-ssr-sharing/`.

## 1. Scope & Concrete Public Sharing URLs (`AD-09`)

Under `ARC-01` and `AD-09`, the main Cinema Booking product remains a client-side rendered (CSR) React SPA (`apps/web`), while read-only public sharing pages are server-side rendered (SSR) directly inside `services/core` using Express 5 + EJS with a shared layout and strict public DTO allowlist:

| Page Type | Public SSR Share URL | Target CSR Deep Link(s) |
| --- | --- | --- |
| **Movie sharing** | `/share/movies/:id` | `/movies/:id` (`SCR-PUB-02`) |
| **Showtime sharing** | `/share/showtimes/:id` | `/showtimes/:id/seats` (`SCR-BKG-01`, when `bookable = true`) and `/movies/:movieId` (`SCR-PUB-02`) |

Both SSR routes are served behind the existing Nginx `/share` reverse-proxy rule (`apps/web/nginx.conf`), emit route-specific Open Graph (`og:*`) and `<link rel="canonical">` tags, require **0 KB of client-side JavaScript**, enforce `Content-Security-Policy: script-src 'none'`, and return `404` HTML (`Cache-Control: no-store`) for invalid, missing, archived, or `draft` targets.

---

## 2. Testing Environment & Dataset

Measurements were collected on **2026-12-22** against the local Docker Compose production build (`web` Nginx + `core` Express + `postgres` 17 at `http://localhost:3000`).

| Parameter | Value |
| --- | --- |
| **OS / Architecture** | `linux 7.0.0-48-generic (x64)` |
| **CPU / RAM** | `12th Gen Intel(R) Core(TM) i5-12450H` (12 cores) · `14.7 GB` RAM |
| **Node.js** | `v24.21.0` |
| **Browser (Playwright)** | Chromium `159.0.8154.107` (headless, `1280×800`, unthrottled loopback) |
| **Lighthouse** | `13.9.1` (`--preset=desktop`, simulated 10 Mbps / 40 ms RTT throttling) |
| **Static Asset Compression** | Default `apps/web/nginx.conf` (no static `gzip` enabled for `.js`/`.css` on local Compose; `Core` enables Express `compression()`) |
| **Repetitions** | `N = 5` runs per condition (**Cold**: fresh context, empty HTTP cache; **Warm**: primed HTTP cache, 1 warmup run + 5 measured runs) |
| **Seeded Movie (`02_catalog.js`)** | `cccc1111-1111-4111-8111-111111111111` — *"Dòng Sông Ký Ức"* (`poster_url` uses the synthetic `local-dev-cinema` Cloudinary placeholder) |
| **Seeded Showtime (`03_venue_and_showtimes.js`)** | `92222222-2222-4222-8222-222222222222` (publicly visible, `on_sale` future showtime for *"Dòng Sông Ký Ức"*) |

**Reproduction commands** (with `docker compose up -d --build --wait web`):

```bash
node scripts/benchmark-csr-ssr.js
node scripts/benchmark-lighthouse.js
```

---

## 3. Measured Results: Cold & Warm Loading (Playwright, `N = 5`)

All timing values report **median** (`min–max`) in milliseconds (`ms`).

### 3.1 Movie Page Pair: CSR (`/movies/:id`) vs. SSR (`/share/movies/:id`)

| Condition | Mode | TTFB (ms) | HTTP Response (ms) | FCP (ms) | LCP (ms) | H1 Ready (ms) | Transferred JS (KB) | Total Transferred (KB) | `<script>` Tags |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Cold** | **CSR** | `1.5` (`1.0–2.1`) | `2.8` (`2.0–4.1`) | `316` (`272–360`) | `596` (`532–612`) | `642.68` (`619.67–717.22`) | **`470.55`** | `514.92` | `1` |
| **Cold** | **SSR** | `28.4` (`20.4–40.8`) | `31.1` (`21.1–43.1`) | **`164`** (`108–228`) | **`164`** (`108–228`) | **`313.35`** (`245.13–367.94`) | **`0.00`** | **`4.57`** | `0` |
| **Warm** | **CSR** | `0.1` (`0.0–0.2`) | `1.9` (`1.2–3.0`) | `316` (`284–388`) | `612` (`520–680`) | `687.57` (`590.65–773.48`) | `0.00` *(cached)* | `5.68` *(API `no-store`)* | `1` |
| **Warm** | **SSR** | `0.2` (`0.0–0.3`) | `1.5` (`0.4–3.1`) | **`124`** (`100–160`) | **`124`** (`100–160`) | **`214.39`** (`177.31–235.51`) | **`0.00`** | **`0.00`** *(public cache)* | `0` |

### 3.2 Showtime Page Pair: CSR (`/showtimes/:id/seats`) vs. SSR (`/share/showtimes/:id`)

| Condition | Mode | TTFB (ms) | HTTP Response (ms) | FCP (ms) | LCP (ms) | H1 Ready (ms) | Transferred JS (KB) | Total Transferred (KB) | `<script>` Tags |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Cold** | **CSR** | `2.3` (`0.5–4.8`) | `3.0` (`1.0–5.9`) | `316` (`292–352`) | `612` (`600–660`) | `528.82` (`510.12–561.54`) | **`480.83`** | `522.45` | `1` |
| **Cold** | **SSR** | `29.8` (`20.9–46.1`) | `31.1` (`22.3–49.4`) | **`188`** (`140–248`) | **`188`** (`140–248`) | **`357.77`** (`316.77–404.86`) | **`0.00`** | **`4.21`** | `0` |
| **Warm** | **CSR** | `0.2` (`0.1–0.3`) | `1.7` (`1.1–1.8`) | `288` (`268–340`) | `560` (`540–616`) | `480.02` (`473.10–553.70`) | `0.00` *(cached)* | `2.77` *(API `no-store`)* | `1` |
| **Warm** | **SSR** | `0.1` (`0.0–0.2`) | `0.7` (`0.4–2.3`) | **`92`** (`68–148`) | **`92`** (`68–148`) | **`136.79`** (`122.78–220.36`) | **`0.00`** | **`0.00`** *(public cache)* | `0` |

---

## 4. Lighthouse Results (Desktop Preset, v13.9.1)

| Page Type | Mode | Route | Performance | Accessibility | Best Practices | SEO | FCP (ms) | LCP (ms) | TBT (ms) | CLS | Speed Index (ms) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Movie** | **CSR** | `/movies/:id` | `98` | `100` | `96` | `82` | `246` | `900` | `31` | `0.0649` | `372` |
| **Movie** | **SSR** | `/share/movies/:id` | **`100`** | **`100`** | **`100`** | **`92`** | **`180`** | **`180`** | **`0`** | **`0`** | **`180`** |
| **Showtime** | **CSR** | `/showtimes/:id/seats` | `99` | `100` | `96` | `82` | `241` | `840` | `0` | `0.0364` | `241` |
| **Showtime** | **SSR** | `/share/showtimes/:id` | **`100`** | **`100`** | **`100`** | **`92`** | **`183`** | **`183`** | **`0`** | **`0`** | **`183`** |

---

## 5. Observations & Architectural Trade-offs

### Key Observations
1. **TTFB vs. Paint/Content Readiness:**
   - On **Cold** loads, CSR delivers a faster initial TTFB (`1.5–2.3 ms`) because Nginx immediately serves a tiny static `index.html` shell (`~0.55 KB`). SSR has higher cold TTFB (`28.4–29.8 ms`) because `Core` queries PostgreSQL and renders the EJS template server-side.
   - However, CSR must then download, parse, and execute `470.55–480.83 KB` of JavaScript bundles and issue `no-store` REST API calls before painting meaningful movie/showtime content. As a result, **SSR achieves 1.7×–1.9× faster cold FCP (`164–188 ms` vs `316 ms`) and 3.3×–3.6× faster cold LCP (`164–188 ms` vs `596–612 ms`)**.
   - On **Warm** loads, SSR's public cache header (`Cache-Control: public, max-age=60, stale-while-revalidate=300`) eliminates both server DB round-trips and JS execution, yielding **2.5×–3.1× faster FCP (`92–124 ms`) and 4.9×–6.1× faster LCP (`92–124 ms`)** with `0.00 KB` network transfer. Meanwhile, Warm CSR still transfers `2.77–5.68 KB` because discovery and seat-snapshot APIs enforce `Cache-Control: no-store` to preserve real-time `bookable`/seat freshness (`BR-56`).
2. **JavaScript & Payload Overhead (Uncompressed vs. Gzip Context):**
   - Cold SSR transfers **`4.21–4.57 KB` total** and **`0.00 KB` JavaScript**, compared to **`514.92–522.45 KB` total** (`470.55–480.83 KB` JS) for CSR — a **>110× reduction in cold transfer size** on local Compose.
   - *Compression note:* `apps/web/nginx.conf` does not enable static `gzip` on `.js`/`.css` in local Compose, so CDP `encodedDataLength` reflects uncompressed JS transfer (`~456 KB` entry + lazy route chunks). Under production gzip/CDN compression, the initial entry bundle is **`140.93 KB` gzip** (well within the `PERF-03` `250 KB` ceiling; `~145–155 KB` gzip with lazy route chunks), where SSR still remains **>30× smaller** and executes **`0 KB`** of client-side JS.
3. **Crawler Compatibility, SEO & Layout Stability (Lighthouse):**
   - SSR scores **`100`** on Performance, Accessibility, and Best Practices, **`0 ms` TBT**, **`0` CLS**, and **`92` SEO** (+10 points over CSR's `82`). The SEO gain comes from SSR emitting route-specific `<title>`, `<meta name="description">`, `<link rel="canonical">`, and `og:*` tags directly in the initial HTML without JS execution (whereas `apps/web/index.html` is a static SPA shell without per-route meta descriptions; neither reaches `100` on `localhost` due to the local environment lacking a production `robots.txt`).
   - CSR exhibits minor layout shifts (`CLS 0.0364–0.0649`) as asynchronous API data replaces loading skeletons, and attains `LCP 840–900 ms` under Lighthouse's simulated throttling (vs. `180–183 ms` for SSR).

### Methodology Caveats & Threats to Validity
- **Showtime CSR Scope (Upper-Bound Equivalent):** `/showtimes/:id/seats` (`SCR-BKG-01`) renders an interactive seat map (`SeatMap`) and establishes a live WebSocket channel (`EXT-01`) in addition to showing showtime details, making it heavier than a read-only page. The comparison therefore reflects the real user landing target of a showtime deep link rather than a stripped-down CSR clone.
- **Loopback vs. Throttled Networks:** Playwright runs execute on unthrottled `localhost:3000` (`~0–1 ms` RTT), which favors CSR's multi-request waterfall. Under Lighthouse's desktop throttling (`40 ms` RTT) — and even more so on real mobile 4G networks — the LCP gap widens (`840–900 ms` CSR vs. `180–183 ms` SSR).
- **Synthetic Poster Asset:** The seeded movie `cccc1111-1111-4111-8111-111111111111` references a placeholder `local-dev-cinema` Cloudinary URL (`02_catalog.js`), so measured LCP reflects text/card rendering rather than external image download latency (and accounts for the minor console-resource deduction on CSR Best Practices `96`).
- **Cache Freshness Trade-off:** SSR uses a bounded 60-second public cache (`max-age=60, stale-while-revalidate=300`) for read-only metadata; authoritative booking cutoff checks (`clock_timestamp()`, `BR-56`, `AD-02`) remain enforced on the CSR/Core booking path so cached share HTML can never bypass showtime eligibility.

### Architectural Trade-offs & Rendering Decision Matrix (`ARC-01`, `AD-09`)

| Surface / Route Group | Chosen Model | Key Drivers & Trade-offs |
| --- | --- | --- |
| **Public Share Pages** (`/share/movies/:id`, `/share/showtimes/:id`) | **SSR** (`Core` + EJS) | `0 KB` JS, `164–188 ms` cold LCP (`92–124 ms` warm), `CLS 0`, route-specific `og:*` & canonical HTML for Facebook/Zalo crawlers, zero PII, safe 60s public caching. |
| **Storefront & Discovery** (`SCR-PUB-01` `/`, `SCR-PUB-02` `/movies/:id`) | **CSR** (`React SPA`) | Interactive filtering, debounced ARIA autocomplete, URL-synced pagination, shared client query cache (`TanStack Query`), no SSR framework lock-in (`ARC-01`). |
| **Booking, Live Seat Map & Checkout** (`SCR-BKG-01..08`) | **CSR** (`React SPA`) | Real-time WebSocket seat sync (`EXT-01`) + polling fallback, countdown timers, client draft state (`BookingContext`), `Cache-Control: no-store` (`SEC-08`). |
| **Auth, Customer Account, Ops & Admin** (`SCR-AUTH-*`, `SCR-ACC-*`, `SCR-OPS-*`, `SCR-ADM-*`) | **CSR** (`React SPA`) | In-memory 15-minute JWT (`SEC-02`), RBAC/cluster scoping, rich CRUD/seat-map editors, private non-cacheable data (`SEC-08`). |

Keeping the hybrid split defined in `AD-09` delivers optimal crawler/share performance and zero-JS previewability without introducing Next.js, React Router SSR framework mode, or a fourth backend service (`ARC-01`, `ARC-02`).
