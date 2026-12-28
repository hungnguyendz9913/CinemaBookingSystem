import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { backend as services, plan } from "./workspace-plan.js";

/**
 * Resolve optional local Google OIDC stub Compose overlay and runtime environment overrides.
 * Activated strictly for `mode === "e2e"` so `infra`, `integration`, and `coverage` stay unchanged.
 * @param {{ mode: string | undefined, secret32?: () => string }} options
 */
export function resolveE2eGoogleOAuthConfig({
  mode,
  secret32 = () => randomBytes(32).toString("hex"),
}) {
  if (mode !== "e2e") {
    return {
      composeFiles: /** @type {string[]} */ ([]),
      extraServices: /** @type {string[]} */ ([]),
      env: /** @type {Record<string, string>} */ ({}),
    };
  }
  return {
    composeFiles: ["-f", "e2e/compose-google-oauth.yml"],
    extraServices: ["google-oidc-stub"],
    env: {
      GOOGLE_CLIENT_ID: "e2e-google-client-id",
      GOOGLE_CLIENT_SECRET: "e2e-google-client-secret",
      GOOGLE_CALLBACK_URL: "http://localhost:3000/auth/google/callback",
      OAUTH_FLOW_ENCRYPTION_KEY: "g1:" + secret32(),
      GOOGLE_OIDC_ISSUER: "http://google-oidc-stub:4099",
      RATE_LIMIT_OAUTH_START_IP_MAX: "200",
      RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: "200",
    },
  };
}

/**
 * Wrap Playwright execution so any failure prints retained `error-context.md`
 * snapshots before the `--rm` container exits.
 * @returns {string}
 */
export function buildE2eCommand() {
  return 'pnpm run test:e2e || (status=$?; for f in test-results/*/error-context.md; do if [ -f "$f" ]; then echo "=== $f ==="; cat "$f"; fi; done; exit $status)';
}

/**
 * Boot required Compose services, execute the isolated E2E container, and dump
 * backend/web container logs when the browser suite fails.
 * @param {{
 *   compose: (...args: string[]) => void,
 *   services: string[],
 *   logTailLines?: number,
 *   command?: string,
 * }} options
 */
export function runE2eWithDiagnostics({
  compose,
  services: stackServices,
  logTailLines = 150,
  command = buildE2eCommand(),
}) {
  compose(
    "up",
    "--build",
    "--wait",
    "postgres",
    "mailpit",
    ...stackServices,
    "web",
  );
  try {
    compose(
      "run",
      "--build",
      "--rm",
      "--no-deps",
      "e2e",
      "sh",
      "-ec",
      command,
    );
  } catch (err) {
    console.error("\n--- E2E failed; collecting container logs ---");
    try {
      compose(
        "logs",
        "--no-color",
        "--tail",
        String(logTailLines),
        ...stackServices,
        "web",
      );
    } catch {
      // Preserve the original E2E failure even if log collection fails.
    }
    throw err;
  }
}

/** @param {(owner: string, db: string, query: string) => string} sql */
function verifyRefundLedgers(sql) {
  assert.equal(sql("core", "core", `
    SELECT count(*) FROM core_outbox_events WHERE event_type = 'payment_compensation.required'
  `), "1", "Cancellation and replay must create only one refund command");
  assert.equal(sql("payment", "payment", "SELECT count(*) FROM simulated_compensation_receipts"),
    "1", "Payment must create only one financial effect");
  const core = JSON.parse(sql("core", "core", `
    SELECT coalesce(json_agg(json_build_object(
      'operationId', job.operation_id, 'paymentId', booking.confirming_payment_id,
      'bookingId', booking.id, 'amountVnd', booking.total_amount_vnd,
      'received', attempt.compensation_completed_at
    )), '[]'::json)
    FROM core_outbox_events job
    JOIN booking_payments attempt ON attempt.id = job.aggregate_id
    JOIN bookings booking ON booking.id = attempt.booking_id
    WHERE job.event_type = 'payment_compensation.required' AND job.status = 'delivered'
      AND attempt.compensation_status = 'completed' AND booking.refund_status = 'completed'
      AND booking.status = 'cancelled' AND attempt.payment_id = booking.confirming_payment_id
      AND attempt.collected_amount_vnd = booking.total_amount_vnd
  `));
  assert.equal(core.length, 1, "Core must complete one refund of the confirming payment");

  const payment = JSON.parse(sql("payment", "payment", `
    SELECT coalesce(json_agg(json_build_object(
      'operationId', receipt.operation_id, 'paymentId', charge.id,
      'bookingId', charge.booking_id, 'amountVnd', receipt.amount_vnd,
      'received', charge.compensated_at, 'eventId', result.event_id
    )), '[]'::json)
    FROM simulated_compensation_receipts receipt
    JOIN payments charge ON charge.compensation_operation_id = receipt.operation_id
    JOIN payment_outbox_events result ON result.payment_id = charge.id
      AND result.event_type = 'payment_compensation_result'
    WHERE charge.compensation_reason = 'refund' AND charge.compensation_status = 'completed'
      AND charge.compensation_submissions = 1 AND receipt.amount_vnd = charge.collected_amount_vnd
      AND date_trunc('milliseconds', receipt.applied_at) = charge.compensated_at
      AND EXISTS (SELECT 1 FROM payment_inbox_events intake WHERE intake.operation_id = receipt.operation_id::text)
  `));
  assert.equal(payment.length, 1, "Payment must record one simulated effect and its original result");
  const [{ eventId, ...completedRefund }] = payment;
  assert.deepEqual(completedRefund, core[0]);
  assert.match(eventId, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
  assert.equal(sql("core", "core", `
    SELECT count(*) FROM core_inbox_events WHERE event_id = '${eventId}' AND response_status = 204
  `), "1", "Duplicate delivery must preserve a single successful Core receipt");
  console.log("Refund ledgers agree on one full refund, one financial effect and one Core result receipt");
}

/** @param {(owner: string, db: string, query: string) => string} sql @param {boolean} late */
function verifyUnattendedPaymentLedgers(sql, late) {
  const core = JSON.parse(sql("core", "core", `
    SELECT coalesce(json_agg(json_build_object('bookingId', b.id, 'paymentId', p.payment_id,
      'operationId', p.operation_id, 'status', b.status, 'compensation', p.compensation_status,
      'tickets', (SELECT count(*) FROM tickets t WHERE t.booking_id = b.id),
      'emailIntents', (SELECT count(*) FROM core_outbox_events e WHERE e.aggregate_id = b.id
        AND e.event_type = 'ticket_e_tickets.requested'),
      'reversals', (SELECT count(*) FROM core_outbox_events e WHERE e.aggregate_id = p.id
        AND e.event_type = 'payment_compensation.required')
    )), '[]'::json)
    FROM booking_payments p JOIN bookings b ON b.id = p.booking_id
    WHERE EXISTS (SELECT 1 FROM core_outbox_events e WHERE e.aggregate_id = p.id
      AND e.event_type = 'payment_attempt.requested')
  `));
  assert.equal(core.length, 1, "Expected one checkout attempt in the isolated journey");
  const [{ bookingId, paymentId, operationId, ...observed }] = core;
  assert.deepEqual(observed, late
    ? { status: "expired", compensation: "completed", tickets: 0, emailIntents: 0, reversals: 1 }
    : { status: "confirmed", compensation: "none", tickets: 1, emailIntents: 1, reversals: 0 });
  for (const id of [bookingId, paymentId, operationId]) {
    assert.match(id, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
  }
  const payment = JSON.parse(sql("payment", "payment", `
    SELECT coalesce(json_agg(json_build_object('id', p.id, 'operationId', p.operation_id,
      'status', p.attempt_status, 'compensation', p.compensation_status,
      'effects', (SELECT count(*) FROM simulated_compensation_receipts r
        WHERE r.operation_id = p.compensation_operation_id)
    )), '[]'::json) FROM payments p WHERE p.booking_id = '${bookingId}'
  `));
  assert.deepEqual(payment, [{ id: paymentId, operationId, status: "succeeded",
    compensation: late ? "completed" : "none", effects: late ? 1 : 0 }]);
  console.log("Core and Payment agree on the single unattended checkout outcome");
}

function runCli() {
  const [mode, service] = process.argv.slice(2);
  const stack = mode === "e2e" ? plan() : null;
  const refundJourney = mode === "e2e" && service === "refund";
  const unattendedPaymentJourney = mode === "e2e" && [
    "unattended-payment", "unattended-payment-late", "unattended-payment-webhook",
  ].includes(service ?? "");
  const latePaymentJourney = unattendedPaymentJourney && service === "unattended-payment-late";
  if (stack && (!stack.e2e || process.exitCode)) {
    console.error(
      "Cannot start E2E until the required workspaces and scripts are ready.",
    );
    process.exit(1);
  }
  const token = () => randomBytes(16).toString("hex");
  const secret32 = () => randomBytes(32).toString("hex");
  const googleOAuth = resolveE2eGoogleOAuthConfig({ mode, secret32 });
  const s2sApiKey = secret32();
  const paymentApiKey = secret32();
  const paymentEventsApiKey = secret32();
  const { publicKey: s2sPublicKey, privateKey: s2sPrivateKey } =
    generateKeyPairSync("ed25519");
  const paymentEventsKey = generateKeyPairSync("ed25519");
  const project = "cinema-test-" + token();
  const env = {
    ...process.env,
    POSTGRES_PASSWORD: token(),
    WEB_PORT: "0",
    CORE_PORT: "0",
    MAILPIT_PORT: "0",
    APP_ORIGIN:
      mode === "e2e" ? "http://cinema-web:3000" : "http://localhost:3000",
    CORS_ALLOWED_ORIGINS:
      "http://localhost:3000,http://cinema-web:3000,http://web:3000",
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "true",
    JWT_ISSUER: "cinema-core",
    JWT_AUDIENCE: "cinema-web",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_ACCESS_SECRET: secret32(),
    REFRESH_TOKEN_PEPPER: secret32(),
    RATE_LIMIT_HMAC_KEY: secret32(),
    OUTBOX_ENCRYPTION_KEY: "k1:" + secret32(),
    NOTIFICATION_PAYLOAD_ENCRYPTION_KEY: "k1:" + secret32(),
    S2S_ED25519_KEY_ID: "core-s2s-test",
    S2S_ED25519_PRIVATE_KEY: s2sPrivateKey
      .export({ type: "pkcs8", format: "der" })
      .toString("base64"),
    CORE_S2S_ED25519_PUBLIC_KEY: s2sPublicKey
      .export({ type: "spki", format: "der" })
      .toString("base64"),
    NOTIFICATION_S2S_API_KEY: s2sApiKey,
    CORE_S2S_API_KEY_HASH: createHash("sha256").update(s2sApiKey).digest("hex"),
    PAYMENT_S2S_API_KEY: paymentApiKey,
    CORE_PAYMENT_API_KEY_HASH: createHash("sha256").update(paymentApiKey).digest("hex"),
    EMAIL_FROM: "no-reply@cinema.local",
    CLOUDINARY_CLOUD_NAME: "cinema-test",
    VITE_CLOUDINARY_CLOUD_NAME: "cinema-test",
    CLOUDINARY_API_KEY: "test-cloudinary-api-key",
    CLOUDINARY_API_SECRET: secret32(),
    CLOUDINARY_POSTER_UPLOAD_PRESET: "cinema_posters",
    CLOUDINARY_POSTER_FOLDER: "cinema/posters",
    // Multiple Playwright suites sign in as shared demo accounts and drive high UI traffic from one IP in a single run.
    ...(mode === "e2e"
      ? {
          RATE_LIMIT_GLOBAL_MAX: "1000",
          RATE_LIMIT_LOGIN_IP_MAX: "100",
          RATE_LIMIT_LOGIN_ACCOUNT_MAX: "50",
          RATE_LIMIT_REFRESH_IP_MAX: "240",
          CORE_PAYMENT_EVENTS_API_KEY: paymentEventsApiKey,
          PAYMENT_EVENTS_API_KEY_HASH: createHash("sha256").update(paymentEventsApiKey).digest("hex"),
          PAYMENT_WEBHOOK_HMAC_SECRET: secret32(),
          PAYMENT_EVENTS_SIGNING_KEY: paymentEventsKey.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
          PAYMENT_EVENTS_PUBLIC_KEY: paymentEventsKey.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
          ...googleOAuth.env,
        }
      : {}),
  };
  if (unattendedPaymentJourney && service !== "unattended-payment-webhook") {
    env.CORE_PAYMENT_EVENTS_API_KEY = "";
    env.PAYMENT_EVENTS_API_KEY_HASH = "";
    env.PAYMENT_WEBHOOK_HMAC_SECRET = "";
    env.PAYMENT_EVENTS_SIGNING_KEY = "";
    env.PAYMENT_EVENTS_PUBLIC_KEY = "";
  }
  for (const name of services)
    env[name.toUpperCase() + "_DB_PASSWORD"] = token();

  const composeFiles = ["-f", "docker-compose.yml", ...googleOAuth.composeFiles];
  if (refundJourney) composeFiles.push("-f", "e2e/compose-refund.yml");
  if (latePaymentJourney) composeFiles.push("-f", "e2e/compose-payment-cutoff.yml");

  function compose(...args) {
    execFileSync(
      "docker",
      ["compose", "-p", project, ...composeFiles, ...args],
      { env, stdio: "inherit" },
    );
  }

  function sql(
    owner,
    db,
    query,
    password = env[owner.toUpperCase() + "_DB_PASSWORD"],
  ) {
    return execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "--network",
        project + "_cinema_net",
        "-e",
        "PGPASSWORD",
        "postgres:17-alpine",
        "psql",
        "-h",
        "postgres",
        "-U",
        owner + "_role",
        "-d",
        db + "_db",
        "-v",
        "ON_ERROR_STOP=1",
        "-Atqc",
        query,
      ],
      {
        env: { ...env, PGPASSWORD: password },
        encoding: "utf8",
        stdio: "pipe",
      },
    ).trim();
  }

  function verify() {
    compose(
      "up",
      "--build",
      "--wait",
      "--wait-timeout",
      "90",
      "postgres",
      "mailpit",
    );
    compose(
      "exec",
      "-T",
      "postgres",
      "sh",
      "-ec",
      "wget -qO- http://mailpit:8025/readyz",
    );
    assert.equal(
      sql(
        "core",
        "core",
        "SELECT extname FROM pg_extension WHERE extname='btree_gist'",
      ),
      "btree_gist",
    );
    // Exercise the actual Compose probe against a disposable, pre-upgrade database.
    const config = JSON.parse(
      execFileSync(
        "docker",
        [
          "compose",
          "-p",
          project,
          "-f",
          "docker-compose.yml",
          "config",
          "--format",
          "json",
        ],
        { env, encoding: "utf8" },
      ),
    );
    const [, probe] = config.services.postgres.healthcheck.test;
    const health = () => compose("exec", "-T", "postgres", "sh", "-ec", probe);
    const admin = (sql) =>
      compose(
        "exec",
        "-T",
        "postgres",
        "psql",
        "-U",
        "postgres",
        "-d",
        "core_db",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        sql,
      );
    health();
    admin("DROP EXTENSION btree_gist");
    assert.throws(
      health,
      /Command failed/,
      "Missing extension must fail readiness",
    );
    admin("CREATE EXTENSION btree_gist");
    health();
    for (const owner of services) {
      sql(
        owner,
        owner,
        "CREATE TABLE probe(id int); INSERT INTO probe VALUES (21)",
      );
      assert.throws(
        () => sql(owner, owner, "SELECT 1", token()),
        /password authentication failed/,
      );
      for (const db of services.filter((name) => name !== owner)) {
        assert.throws(
          () => sql(owner, db, "SELECT 1"),
          /permission denied for database/,
        );
      }
      console.log(
        owner + ": DDL, credentials and cross-database isolation verified",
      );
    }
    compose("up", "--force-recreate", "--wait", "postgres");
    for (const owner of services)
      assert.equal(sql(owner, owner, "SELECT id FROM probe"), "21");
    console.log("Data survived PostgreSQL container replacement");
  }

  try {
    if (mode === "infra") {
      verify();
    } else if (stack) {
      runE2eWithDiagnostics({
        compose,
        services: refundJourney
          ? [...stack.services, ...googleOAuth.extraServices, "refund-transport"]
          : [...stack.services, ...googleOAuth.extraServices, ...(latePaymentJourney ? ["payment-cutoff"] : [])],
        command: unattendedPaymentJourney
          ? `PAYMENT_E2E_LATE=${latePaymentJourney ? "1" : "0"} pnpm exec playwright test tests/unattended-payment.spec.js`
          : refundJourney ? "pnpm exec playwright test tests/electronic-tickets.spec.js" : undefined,
      });
      if (refundJourney) verifyRefundLedgers(sql);
      if (unattendedPaymentJourney) verifyUnattendedPaymentLedgers(sql, latePaymentJourney);
    } else if (
      ["integration", "coverage"].includes(mode) &&
      services.includes(service)
    ) {
      compose("up", "--build", "--wait", "postgres", "mailpit");
      execFileSync(
        "docker",
        [
          "compose",
          "-p",
          project,
          "-f",
          "services/docker-compose.yml",
          "-f",
          "services/docker-compose.test.yml",
          "run",
          "--build",
          "--no-deps",
          "--rm",
          "-e",
          "NODE_ENV=test",
          "-v",
          process.cwd() +
            "/services/" +
            service +
            "/coverage:/repo/services/" +
            service +
            "/coverage",
          service,
          "sh",
          "-ec",
          "pnpm run db:migrate && pnpm run test:" + mode,
        ],
        { env, stdio: "inherit" },
      );
    } else {
      throw new Error(
        "Expected infra, e2e, integration <service> or coverage <service>",
      );
    }
  } finally {
    compose(
      "--profile",
      "e2e",
      "down",
      "--volumes",
      "--remove-orphans",
      "--rmi",
      "local",
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  runCli();
}
