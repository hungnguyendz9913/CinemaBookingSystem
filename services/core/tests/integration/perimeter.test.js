import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { PassThrough } from "node:stream";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "false",
    LOG_LEVEL: "silent",
    JSON_BODY_LIMIT: "1kb",
    JWT_ACCESS_SECRET: "1".repeat(40),
    REFRESH_TOKEN_PEPPER: "2".repeat(40),
    RATE_LIMIT_HMAC_KEY: "3".repeat(40),
    OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    ...overrides,
  });
}

describe("Core API perimeter integration", () => {
  /** @type {import("knex").Knex} */
  let db;
  let app;

  beforeAll(() => {
    const config = buildTestConfig();
    db = createDb(config.CORE_DATABASE_URL);
    const logger = createLogger({ level: "silent" });
    app = createApp({
      config,
      db,
      logger,
      extraRoutes(router) {
        router.post("/test/echo", (req, res) => {
          res.status(200).json({ ip: req.ip, body: req.body });
        });
        router.get("/test/boom", () => {
          const err = new Error(
            "SELECT * FROM users WHERE password_hash = 'secret-db-leak'",
          );
          throw err;
        });
      },
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("Health check reports 200 OK when Core database is reachable", async () => {
    const res = await request(app)
      .get("/health")
      .set("X-Request-Id", "req-health-ok");

    expect(res.status).toBe(200);
    expect(res.headers["x-request-id"]).toBe("req-health-ok");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.body).toMatchObject({
      status: "ok",
      service: "core",
      db: "up",
    });
    expect(Date.parse(res.body.timestamp)).not.toBeNaN();
  });

  it("Health check reports 503 Service Unavailable without leaking connection strings when DB probe fails", async () => {
    const brokenDb = /** @type {any} */ ({
      raw: async () => {
        throw new Error(
          "connect ECONNREFUSED postgresql://core_role:supersecret@postgres:5432/core_db",
        );
      },
    });
    const brokenApp = createApp({
      config: buildTestConfig(),
      db: brokenDb,
      logger: createLogger({ level: "silent" }),
    });

    const res = await request(brokenApp).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      status: "degraded",
      service: "core",
      db: "down",
    });
    expect(JSON.stringify(res.body)).not.toContain("postgresql://");
    expect(JSON.stringify(res.body)).not.toContain("supersecret");
    expect(JSON.stringify(res.body)).not.toContain("ECONNREFUSED");
  });

  it("Oversized JSON body is rejected with 413 PAYLOAD_TOO_LARGE using standard envelope", async () => {
    const res = await request(app)
      .post("/test/echo")
      .set("X-Request-Id", "req-too-large")
      .send({ data: "x".repeat(2048) });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      code: "PAYLOAD_TOO_LARGE",
      message: expect.any(String),
      requestId: "req-too-large",
    });
  });

  it("Malformed JSON body is rejected with 400 BAD_REQUEST", async () => {
    const res = await request(app)
      .post("/test/echo")
      .set("Content-Type", "application/json")
      .set("X-Request-Id", "req-bad-json")
      .send("{invalid-json");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      code: "BAD_REQUEST",
      message: expect.any(String),
      requestId: "req-bad-json",
    });
  });

  it("Unexpected server error returns 500 INTERNAL_ERROR without leaking stack traces or SQL", async () => {
    const res = await request(app)
      .get("/test/boom")
      .set("X-Request-Id", "req-boom-500");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      code: "INTERNAL_ERROR",
      message: expect.any(String),
      requestId: "req-boom-500",
    });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("SELECT");
    expect(raw).not.toContain("password_hash");
    expect(raw).not.toContain("secret-db-leak");
    expect(raw).not.toContain("stack");
  });

  it("extracts forwarded client IP when trust proxy is enabled and enforces CORS allowlist", async () => {
    const allowed = await request(app)
      .post("/test/echo")
      .set("Origin", "http://localhost:3000")
      .set("X-Forwarded-For", "203.0.113.42")
      .send({ ok: true });

    expect(allowed.status).toBe(200);
    expect(allowed.body.ip).toBe("203.0.113.42");
    expect(allowed.headers["access-control-allow-origin"]).toBe(
      "http://localhost:3000",
    );
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const blocked = await request(app)
      .post("/test/echo")
      .set("Origin", "https://evil.example")
      .send({ ok: true });

    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("Unknown routes return 404 RESOURCE_NOT_FOUND with sanitized ErrorEnvelope", async () => {
    const res = await request(app)
      .get("/api/v1/nonexistent-endpoint")
      .set("X-Request-Id", "req-not-found-404");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      code: "RESOURCE_NOT_FOUND",
      message: expect.any(String),
      requestId: "req-not-found-404",
    });
    expect(JSON.stringify(res.body)).not.toMatch(/stack|SELECT|nonexistent-endpoint/i);
  });

  it("logs a real constraint failure by SQLSTATE without its bound values", async () => {
    const chunks = [];
    const destination = new PassThrough();
    destination.on("data", (chunk) => chunks.push(String(chunk)));
    const logged = createApp({
      config: buildTestConfig(), db, logger: createLogger({ destination }),
      extraRoutes(router) {
        router.get("/test/duplicate", async () => {
          await db.transaction(async (trx) => {
            await trx.raw("create temporary table log_probe (email text constraint log_probe_email unique) on commit drop");
            await trx("log_probe").insert({ email: "alice@example.test" });
            await trx("log_probe").insert({ email: "alice@example.test" });
          });
        });
      },
    });
    const response = await request(logged).get("/test/duplicate").expect(500);
    expect(JSON.stringify(response.body)).not.toContain("23505");
    const output = chunks.join("");
    expect(output).toContain('"errorCode":"23505"');
    expect(output).toContain("log_probe_email");
    expect(output).not.toContain("alice@example.test");
  });

  describe("client attribution through trusted proxies", () => {
    /** @type {http.Server[]} */
    const servers = [];
    afterAll(() => Promise.all(servers.map((server) => new Promise((done) => server.close(done)))));

    /** @param {http.RequestListener} handler */
    async function listen(handler) {
      const server = http.createServer(handler).listen(0, "127.0.0.1");
      await once(server, "listening");
      servers.push(server);
      return /** @type {import("node:net").AddressInfo} */ (server.address()).port;
    }

    /** Caddy discards untrusted forwarding headers. Nginx appends its peer. */
    const proxy = (/** @type {number} */ target, /** @type {boolean} */ append) => listen((req, res) => {
      const peer = req.socket.remoteAddress ?? "";
      const forwarded = append && req.headers["x-forwarded-for"] ? `${req.headers["x-forwarded-for"]}, ${peer}` : peer;
      req.pipe(http.request({ host: "127.0.0.1", port: target, path: req.url, method: req.method,
        headers: { ...req.headers, "x-forwarded-for": forwarded } }, (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      }));
    });

    /** @param {number} port @param {string} localAddress @param {string} spoof */
    async function status(port, localAddress, spoof) {
      const req = http.get({ host: "127.0.0.1", port, path: "/test/limited", localAddress, agent: false,
        headers: { "X-Forwarded-For": spoof } });
      const [response] = await once(req, "response");
      response.resume();
      await once(response, "end");
      return response.statusCode;
    }

    it.each([
      ["Caddy to Core with one hop", "1", false, [200, 200, 429, 200]],
      ["Caddy to Nginx to Core with two hops", "2", true, [200, 200, 429, 200]],
      ["Caddy to Nginx to Core with a missing hop, which merges clients", "1", true, [200, 200, 429, 429]],
    ])("%s", async (_name, hops, nginx, expected) => {
      const limited = createApp({
        config: buildTestConfig({ TRUST_PROXY_HOPS: hops, RATE_LIMIT_GLOBAL_MAX: "2" }), db,
        logger: createLogger({ level: "silent" }),
        extraRoutes: (router) => { router.get("/test/limited", (_req, res) => { res.json({}); }); },
      });
      const core = await listen(limited);
      const edge = await proxy(nginx ? await proxy(core, true) : core, false);
      const actual = [];
      for (const [address, spoof] of [["127.0.0.2", "198.51.100.1"], ["127.0.0.2", "198.51.100.2"],
        ["127.0.0.2", "198.51.100.3"], ["127.0.0.3", "198.51.100.1"]]) actual.push(await status(edge, address, spoof));
      expect(actual).toEqual(expected);
    });
  });
});
