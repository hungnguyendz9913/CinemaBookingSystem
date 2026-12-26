import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const MAX_INITIAL_JS_GZIP_BYTES = 250 * 1024;

const FORBIDDEN_SECRET_PATTERNS = [
  /JWT_ACCESS_SECRET/,
  /REFRESH_TOKEN_PEPPER/,
  /RATE_LIMIT_HMAC_KEY/,
  /OUTBOX_ENCRYPTION_KEY/,
  /OAUTH_FLOW_ENCRYPTION_KEY/,
  /GOOGLE_CLIENT_SECRET/,
  /NOTIFICATION_PAYLOAD_ENCRYPTION_KEY/,
  /S2S_ED25519_PRIVATE_KEY/,
  /NOTIFICATION_S2S_API_KEY/,
  /CORE_S2S_API_KEY_HASH/,
  /CLOUDINARY_API_SECRET/,
  /CORE_DATABASE_URL/,
  /NOTIFICATION_DATABASE_URL/,
  /PAYMENT_DATABASE_URL/,
  /POSTGRES_PASSWORD/,
  /CORE_DB_PASSWORD/,
  /NOTIFICATION_DB_PASSWORD/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /local-dev-jwt-access-secret/,
  /local-dev-refresh-token-pepper/,
];

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const distDir = resolve(__dirname, "../dist");
const indexHtmlPath = join(distDir, "index.html");

if (!existsSync(indexHtmlPath)) {
  console.error(
    "Bundle check failed: apps/web/dist/index.html not found. Run `pnpm --filter ./apps/web run build` first.",
  );
  process.exit(1);
}

/**
 * Recursively collect all files inside a directory.
 * @param {string} dir
 * @returns {string[]}
 */
function walkFiles(dir) {
  /** @type {string[]} */
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

const indexHtml = readFileSync(indexHtmlPath, "utf8");
const initialJsRefs = new Set();

for (const match of indexHtml.matchAll(
  /<script[^>]+src=["']([^"']+\.js)["'][^>]*>/gi,
)) {
  initialJsRefs.add(match[1].replace(/^\/+/, ""));
}
for (const match of indexHtml.matchAll(
  /<link[^>]+rel=["']modulepreload["'][^>]+href=["']([^"']+\.js)["'][^>]*>/gi,
)) {
  initialJsRefs.add(match[1].replace(/^\/+/, ""));
}

if (initialJsRefs.size === 0) {
  console.error(
    "Bundle check failed: no initial JS entry script found in dist/index.html.",
  );
  process.exit(1);
}

let totalInitialGzipBytes = 0;
console.log("Initial entry JS assets:");
for (const relRef of initialJsRefs) {
  const filePath = join(distDir, relRef);
  if (!existsSync(filePath)) {
    console.error(`Bundle check failed: missing referenced asset ${relRef}`);
    process.exit(1);
  }
  const raw = readFileSync(filePath);
  const gzipped = gzipSync(raw, { level: 9 });
  totalInitialGzipBytes += gzipped.byteLength;
  console.log(
    `  - ${relRef}: ${(raw.byteLength / 1024).toFixed(2)} KB raw / ${(gzipped.byteLength / 1024).toFixed(2)} KB gzip`,
  );
}

const allDistFiles = walkFiles(distDir);
const allJsAssets = allDistFiles.filter((f) => f.endsWith(".js"));
const lazyJsCount = allJsAssets.length - initialJsRefs.size;

const secretFindings = [];
for (const filePath of allDistFiles) {
  if (!/\.(js|css|html|json|map)$/i.test(filePath)) continue;
  const content = readFileSync(filePath, "utf8");
  for (const pattern of FORBIDDEN_SECRET_PATTERNS) {
    if (pattern.test(content)) {
      secretFindings.push({ filePath, pattern: pattern.toString() });
    }
  }
}

console.log(
  `Initial JS gzip total: ${(totalInitialGzipBytes / 1024).toFixed(2)} KB / ${(MAX_INITIAL_JS_GZIP_BYTES / 1024).toFixed(2)} KB max (${lazyJsCount} lazy JS chunks split)`,
);
console.log(`Secret scan across ${allDistFiles.length} dist files: ${secretFindings.length} findings`);

if (totalInitialGzipBytes > MAX_INITIAL_JS_GZIP_BYTES) {
  console.error(
    `Bundle check FAILED: initial JS gzip (${totalInitialGzipBytes} bytes) exceeds 250 KB (${MAX_INITIAL_JS_GZIP_BYTES} bytes).`,
  );
  process.exit(1);
}

if (lazyJsCount < 3) {
  console.error(
    `Bundle check FAILED: expected >= 3 lazy split JS chunks for secondary/ops/admin routes, found ${lazyJsCount}.`,
  );
  process.exit(1);
}

if (secretFindings.length > 0) {
  for (const finding of secretFindings) {
    console.error(
      `Bundle check FAILED: forbidden secret pattern ${finding.pattern} found in ${finding.filePath}`,
    );
  }
  process.exit(1);
}

console.log("Bundle check PASSED (<= 250 KB gzip initial JS, 0 secrets).");
