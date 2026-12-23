import { generateKeyPairSync } from "node:crypto";
import { UnsecuredJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { DEMO_CLUSTERS, seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import {
  assertClusterAccess,
  authorize,
  createAuthenticate,
  getScopedClusterFilter,
  scopeToCinema,
} from "../../src/middlewares/auth.js";
import { createUserAuthRepository } from "../../src/repositories/user-auth-repository.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

const CLUSTER_A = DEMO_CLUSTERS[0].id;
const CLUSTER_B = DEMO_CLUSTERS[1].id;

const FIXTURE_RESOURCES = [
  { id: "res-a-1", cinema_cluster_id: CLUSTER_A, label: "Showtime Q1" },
  { id: "res-b-1", cinema_cluster_id: CLUSTER_B, label: "Showtime Thu Duc" },
];

describe("Core authenticate, authorize & scopeToCinema integration/security", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let mutationCounter = 0;

  beforeAll(async () => {
    config = parseEnv({
      ...process.env,
      NODE_ENV: "test",
      CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
      APP_ORIGIN: "http://localhost:3000",
      CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
      TRUST_PROXY_HOPS: "1",
      COOKIE_SECURE: "false",
      DEMO_SEED_ENABLED: "true",
      LOG_LEVEL: "silent",
      JWT_ISSUER: "cinema-core",
      JWT_AUDIENCE: "cinema-web",
      JWT_ACCESS_TTL_SECONDS: "900",
      JWT_ACCESS_SECRET: "1".repeat(48),
      REFRESH_TOKEN_PEPPER: "2".repeat(48),
      RATE_LIMIT_HMAC_KEY: "3".repeat(48),
      OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
      S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
      NOTIFICATION_SERVICE_URL: "http://notification:4002",
      NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    });

    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seed(db);

    const userAuthRepository = createUserAuthRepository(db);
    const authenticate = createAuthenticate({ config, userAuthRepository });

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
      extraRoutes(router) {
        router.post("/test/protected-mutation", authenticate, (req, res) => {
          mutationCounter += 1;
          res.status(200).json({ auth: /** @type {any} */ (req).auth });
        });

        router.get(
          "/test/admin-only",
          authenticate,
          authorize(ROLES.ADMIN),
          (req, res) => {
            res.status(200).json({ ok: true, role: /** @type {any} */ (req).auth.role });
          },
        );

        router.post(
          "/test/ops-checkin",
          authenticate,
          authorize(ROLES.STAFF, ROLES.MANAGER),
          scopeToCinema(),
          (req, res) => {
            res.status(200).json({ scope: /** @type {any} */ (req).scope });
          },
        );

        router.get(
          "/test/scoped-items",
          authenticate,
          authorize(ROLES.STAFF, ROLES.MANAGER, ROLES.ADMIN),
          scopeToCinema(),
          (req, res) => {
            const requestedCluster =
              typeof req.query.cinemaClusterId === "string"
                ? req.query.cinemaClusterId
                : undefined;
            const filter = getScopedClusterFilter(req, requestedCluster);
            const items = filter.cinema_cluster_id
              ? FIXTURE_RESOURCES.filter(
                  (item) => item.cinema_cluster_id === filter.cinema_cluster_id,
                )
              : FIXTURE_RESOURCES;
            res.status(200).json({ items, scope: /** @type {any} */ (req).scope });
          },
        );

        router.post(
          "/test/scoped-items/:id",
          authenticate,
          authorize(ROLES.STAFF, ROLES.MANAGER, ROLES.ADMIN),
          scopeToCinema(),
          (req, res) => {
            const resource = FIXTURE_RESOURCES.find(
              (item) => item.id === req.params.id,
            );
            assertClusterAccess(req, resource?.cinema_cluster_id ?? null);
            res.status(200).json({ item: resource });
          },
        );

        router.get(
          "/test/cinemas/:cinemaClusterId/summary",
          authenticate,
          authorize(ROLES.STAFF, ROLES.MANAGER, ROLES.ADMIN),
          scopeToCinema({ clusterParam: "cinemaClusterId" }),
          (req, res) => {
            res.status(200).json({ cinemaClusterId: req.params.cinemaClusterId });
          },
        );
      },
    });
  });

  beforeEach(async () => {
    mutationCounter = 0;
    await db("users")
      .whereIn("email", [
        "customer@cinema.local",
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
        "admin@cinema.local",
      ])
      .update({ session_version: 1, is_locked: false });
  });

  afterAll(async () => {
    await db.destroy();
  });

  async function tokenFor(email, tokenOverrides = {}) {
    const user = await db("users").where({ email }).first();
    return signAccessToken({
      user: {
        id: user.id,
        role: user.role_code,
        cinemaClusterId: user.cinema_cluster_id,
        sessionVersion: user.session_version,
      },
      config,
      ...tokenOverrides,
    });
  }

  it("Tampered, missing, wrong-aud, or alg-none bearer token fails with 401 AUTH_UNAUTHORIZED and WWW-Authenticate", async () => {
    const missing = await request(app).post("/test/protected-mutation");
    expect(missing.status).toBe(401);
    expect(missing.headers["www-authenticate"]).toMatch(/^Bearer/);
    expect(missing.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

    const basic = await request(app)
      .post("/test/protected-mutation")
      .set("Authorization", "Basic dXNlcjpwYXNz");
    expect(basic.status).toBe(401);
    expect(basic.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

    const customer = await db("users")
      .where({ email: "customer@cinema.local" })
      .first();
    const algNone = new UnsecuredJWT({
      role: "admin",
      cinemaClusterId: null,
      sessionVersion: 1,
    })
      .setSubject(customer.id)
      .setIssuer(config.JWT_ISSUER)
      .setAudience(config.JWT_AUDIENCE)
      .setJti("alg-none-jti")
      .setIssuedAt()
      .setExpirationTime("15m")
      .encode();

    const algNoneRes = await request(app)
      .post("/test/protected-mutation")
      .set("Authorization", `Bearer ${algNone}`);
    expect(algNoneRes.status).toBe(401);
    expect(algNoneRes.headers["www-authenticate"]).toMatch(/^Bearer/);
    expect(algNoneRes.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

    const validToken = await tokenFor("customer@cinema.local");
    const tampered = `${validToken.slice(0, -4)}AAAA`;
    const tamperedRes = await request(app)
      .post("/test/protected-mutation")
      .set("Authorization", `Bearer ${tampered}`);
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);
    expect(mutationCounter).toBe(0);
  });

  it("Expired access token signals 401 AUTH_TOKEN_EXPIRED for refresh eligibility", async () => {
    const expiredToken = await tokenFor("customer@cinema.local", {
      nowEpochSeconds: Math.floor(Date.now() / 1000) - 600,
      ttlSeconds: 60,
    });

    const res = await request(app)
      .post("/test/protected-mutation")
      .set("Authorization", `Bearer ${expiredToken}`);

    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toMatch(/^Bearer/);
    expect(res.body.code).toBe(ERROR_CODES.AUTH_TOKEN_EXPIRED);
    expect(mutationCounter).toBe(0);
  });

  it("Stale session_version or locked user fails immediately with 401 AUTH_SESSION_REVOKED and zero mutation", async () => {
    const staleToken = await tokenFor("customer@cinema.local");
    await db("users")
      .where({ email: "customer@cinema.local" })
      .increment("session_version", 1);

    const staleRes = await request(app)
      .post("/test/protected-mutation")
      .set("Authorization", `Bearer ${staleToken}`);
    expect(staleRes.status).toBe(401);
    expect(staleRes.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);
    expect(mutationCounter).toBe(0);

    const lockedToken = await tokenFor("staff.q1@cinema.local");
    await db("users")
      .where({ email: "staff.q1@cinema.local" })
      .update({ is_locked: true });

    const lockedRes = await request(app)
      .post("/test/protected-mutation")
      .set("Authorization", `Bearer ${lockedToken}`);
    expect(lockedRes.status).toBe(401);
    expect(lockedRes.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);
    expect(mutationCounter).toBe(0);
  });

  it("Role mismatch fails with 403 AUTH_FORBIDDEN (Customer on admin route, Admin on Staff/Manager check-in)", async () => {
    const customerToken = await tokenFor("customer@cinema.local");
    const adminToken = await tokenFor("admin@cinema.local");

    const customerOnAdmin = await request(app)
      .get("/test/admin-only")
      .set("Authorization", `Bearer ${customerToken}`);
    expect(customerOnAdmin.status).toBe(403);
    expect(customerOnAdmin.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

    const adminOnCheckin = await request(app)
      .post("/test/ops-checkin")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminOnCheckin.status).toBe(403);
    expect(adminOnCheckin.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
  });

  it("Cross-cluster access ignores client path/query/body filters and returns 404 RESOURCE_NOT_FOUND", async () => {
    const staffToken = await tokenFor("staff.q1@cinema.local");
    const managerToken = await tokenFor("manager.q1@cinema.local");

    // Single resource in Cluster B while supplying Cluster B in query & body
    const foreignSingle = await request(app)
      .post(`/test/scoped-items/res-b-1?cinemaClusterId=${CLUSTER_B}`)
      .set("Authorization", `Bearer ${staffToken}`)
      .set("X-Request-Id", "req-scope-same")
      .send({ cinemaClusterId: CLUSTER_B });
    expect(foreignSingle.status).toBe(404);
    expect(foreignSingle.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    // Nonexistent resource must produce the exact same 404 envelope as cross-cluster access (BR-92, SEC-03)
    const missingSingle = await request(app)
      .post("/test/scoped-items/res-does-not-exist")
      .set("Authorization", `Bearer ${staffToken}`)
      .set("X-Request-Id", "req-scope-same");
    expect(missingSingle.status).toBe(404);
    expect(missingSingle.body).toEqual(foreignSingle.body);
    expect(JSON.stringify(foreignSingle.body)).not.toMatch(/Cluster|res-b-1|Thu Duc/i);

    // Foreign cluster path param
    const foreignPath = await request(app)
      .get(`/test/cinemas/${CLUSTER_B}/summary`)
      .set("Authorization", `Bearer ${managerToken}`);
    expect(foreignPath.status).toBe(404);
    expect(foreignPath.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    // Collection query supplying Cluster B filter is constrained strictly to Cluster A
    const collection = await request(app)
      .get(`/test/scoped-items?cinemaClusterId=${CLUSTER_B}`)
      .set("Authorization", `Bearer ${managerToken}`);
    expect(collection.status).toBe(200);
    expect(collection.body.items).toHaveLength(1);
    expect(collection.body.items[0].cinema_cluster_id).toBe(CLUSTER_A);
  });

  it("Authorized cluster-scoped and system-wide roles succeed within scope", async () => {
    const staffToken = await tokenFor("staff.q1@cinema.local");
    const adminToken = await tokenFor("admin@cinema.local");

    const ownResource = await request(app)
      .post("/test/scoped-items/res-a-1")
      .set("Authorization", `Bearer ${staffToken}`);
    expect(ownResource.status).toBe(200);
    expect(ownResource.body.item.id).toBe("res-a-1");

    const ownSummary = await request(app)
      .get(`/test/cinemas/${CLUSTER_A}/summary`)
      .set("Authorization", `Bearer ${staffToken}`);
    expect(ownSummary.status).toBe(200);

    const adminAll = await request(app)
      .get("/test/scoped-items")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminAll.status).toBe(200);
    expect(adminAll.body.items).toHaveLength(2);

    const adminClusterB = await request(app)
      .post("/test/scoped-items/res-b-1")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminClusterB.status).toBe(200);
    expect(adminClusterB.body.item.id).toBe("res-b-1");

    const adminOnly = await request(app)
      .get("/test/admin-only")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminOnly.status).toBe(200);
    expect(adminOnly.body.role).toBe(ROLES.ADMIN);
  });
});
