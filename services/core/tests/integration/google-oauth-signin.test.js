import { generateKeyPairSync, randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import knex from "knex";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { AppError } from "../../src/errors/app-error.js";

const { privateKey: TEST_S2S_PRIVATE_KEY } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = TEST_S2S_PRIVATE_KEY.export({
  type: "pkcs8",
  format: "der",
}).toString("base64");

const TRUSTED_ORIGIN = "http://localhost:3000";
const DEMO_PASSWORD = "DemoPassword123!";
const DEMO_EMAILS = [
  "customer@cinema.local",
  "staff.q1@cinema.local",
  "manager.q1@cinema.local",
  "admin@cinema.local",
];

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
    APP_ORIGIN: TRUSTED_ORIGIN,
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
    OAUTH_FLOW_ENCRYPTION_KEY: `g1:${"cd".repeat(32)}`,
    GOOGLE_CLIENT_ID: "google-test-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-never-log-or-persist",
    GOOGLE_CALLBACK_URL: `${TRUSTED_ORIGIN}/auth/google/callback`,
    S2S_ED25519_KEY_ID: "core-s2s-test",
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "test-notification-s2s-api-key-1234",
    RATE_LIMIT_OAUTH_START_IP_MAX: "100",
    RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: "100",
    ...overrides,
  });
}

function findCookie(res, name) {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const header = cookies.find((c) => c.startsWith(`${name}=`));
  if (!header) return null;
  const valuePart = header.split(";")[0];
  return { header, value: valuePart.slice(name.length + 1) };
}

function createStubOidcClient(exchangeImpl) {
  const calls = [];
  return {
    calls,
    buildAuthorizationRequest: vi.fn(async ({ state, nonce }) => {
      const codeVerifier = `pkce-verifier-${randomUUID().replaceAll("-", "")}-0123456789`;
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.searchParams.set("client_id", "google-test-client");
      url.searchParams.set("redirect_uri", `${TRUSTED_ORIGIN}/auth/google/callback`);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", "openid email profile");
      url.searchParams.set("code_challenge_method", "S256");
      url.searchParams.set("code_challenge", "stub-s256-challenge");
      url.searchParams.set("state", state);
      url.searchParams.set("nonce", nonce);
      return { codeVerifier, authorizationUrl: url.toString() };
    }),
    exchangeCodeAndVerify: vi.fn(async (input) => {
      calls.push(input);
      if (exchangeImpl) {
        return exchangeImpl(input);
      }
      return {
        subject: "google-sub-default",
        email: "new.customer@gmail.com",
        emailVerified: /** @type {const} */ (true),
        fullName: "Nguyễn Khách Mới",
        hostedDomain: null,
      };
    }),
  };
}

async function startSignInFlow(app) {
  const res = await request(app)
    .post("/api/v1/auth/google/start")
    .set("Origin", TRUSTED_ORIGIN)
    .send({})
    .expect(200);
  const flowCookie = findCookie(res, "google_oauth_flow");
  const authUrl = new URL(res.body.authorizationUrl);
  return {
    res,
    flowCookie,
    state: authUrl.searchParams.get("state"),
    nonce: authUrl.searchParams.get("nonce"),
  };
}

describe("Google OAuth sign-in endpoints (OAU-00, OAU-01, OAU-03 sign_in — EXT-04)", () => {
  const schema = `core_oauth_signin_${randomUUID().replaceAll("-", "")}`;
  /** @type {import("knex").Knex} */
  let db;

  beforeAll(async () => {
    const cfg = buildTestConfig();
    db = knex({
      ...createKnexConfig(cfg.CORE_DATABASE_URL),
      searchPath: [schema, "public"],
    });
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    const prev = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seed(db);
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }
  });

  beforeEach(async () => {
    await db("oauth_flows").del();
    await db("oauth_identities").del();
    await db("refresh_tokens").del();
    await db("account_tokens").del();
    await db("email_change_requests").del();
    await db("core_outbox_events").del();
    await db("users").whereNotIn("email", DEMO_EMAILS).del();
    await db("users")
      .whereIn("email", DEMO_EMAILS)
      .update({ is_locked: false, session_version: 1, role_code: "customer" })
      .where({ email: "customer@cinema.local" });
    await db("users")
      .whereIn("email", DEMO_EMAILS)
      .update({ is_locked: false, session_version: 1 });
  });

  afterAll(async () => {
    if (db) {
      await db.schema.dropSchemaIfExists(schema, true);
      await db.destroy();
    }
  });

  /**
   * @param {{
   *   configOverrides?: Record<string, string | undefined>,
   *   oidcClient?: import("../../src/services/google-oidc-client.js").GoogleOidcClient,
   *   logger?: import("pino").Logger,
   * }} [opts]
   */
  function makeApp({ configOverrides = {}, oidcClient, logger } = {}) {
    const config = buildTestConfig(configOverrides);
    return /** @type {any} */ (createApp)({
      db,
      config,
      logger: logger ?? createLogger({ level: "silent" }),
      googleOidcClient: oidcClient,
    });
  }

  it("OAU-00 reports runtime enabled/disabled without secrets and disabled mode returns 503 while local login works", async () => {
    const enabledApp = makeApp({ oidcClient: createStubOidcClient() });
    const enabledRes = await request(enabledApp)
      .get("/api/v1/auth/google/config")
      .expect(200);
    expect(enabledRes.headers["cache-control"]).toBe("no-store");
    expect(enabledRes.body).toEqual({ enabled: true });

    const disabledApp = makeApp({
      configOverrides: {
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
        GOOGLE_CALLBACK_URL: "",
        OAUTH_FLOW_ENCRYPTION_KEY: "",
      },
    });
    const disabledRes = await request(disabledApp)
      .get("/api/v1/auth/google/config")
      .expect(200);
    expect(disabledRes.headers["cache-control"]).toBe("no-store");
    expect(disabledRes.body).toEqual({ enabled: false });

    const startRes = await request(disabledApp)
      .post("/api/v1/auth/google/start")
      .set("Origin", TRUSTED_ORIGIN)
      .send({})
      .expect(503);
    expect(startRes.body.code).toBe(ERROR_CODES.AUTH_OAUTH_UNAVAILABLE);

    const callbackRes = await request(disabledApp)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .send({ state: "any", code: "any" })
      .expect(503);
    expect(callbackRes.body.code).toBe(ERROR_CODES.AUTH_OAUTH_UNAVAILABLE);

    // Local login stays fully operational (QAS-23)
    const loginRes = await request(disabledApp)
      .post("/api/v1/auth/login")
      .send({ email: "customer@cinema.local", password: DEMO_PASSWORD })
      .expect(200);
    expect(loginRes.body.accessToken).toBeTruthy();
  });

  it("OAU-01 rejects untrusted Origin and unknown fields, and persists valid sign_in flow with strict cookie", async () => {
    const oidc = createStubOidcClient();
    const app = makeApp({ oidcClient: oidc });

    const badOrigin = await request(app)
      .post("/api/v1/auth/google/start")
      .set("Origin", "https://evil.example")
      .send({})
      .expect(403);
    expect(badOrigin.body.code).toBe(ERROR_CODES.AUTH_ORIGIN_FORBIDDEN);

    const extraField = await request(app)
      .post("/api/v1/auth/google/start")
      .set("Origin", TRUSTED_ORIGIN)
      .send({ returnTo: "/account/profile" })
      .expect(422);
    expect(extraField.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(await db("oauth_flows").select("id")).toHaveLength(0);

    const { res, flowCookie, state } = await startSignInFlow(app);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(state).toBeTruthy();
    expect(flowCookie?.header).toContain("HttpOnly");
    expect(flowCookie?.header).toContain("SameSite=Strict");
    expect(flowCookie?.header).toContain("Path=/api/v1/auth");
    expect(flowCookie?.header).toContain("Max-Age=600");

    const rows = await db("oauth_flows").select("*");
    expect(rows).toHaveLength(1);
    expect(rows[0].purpose).toBe("sign_in");
    expect(rows[0].target_user_id).toBeNull();
    expect(rows[0].refresh_family_id).toBeNull();
    expect(rows[0].session_version).toBeNull();
    expect(rows[0].consumed_at).toBeNull();
    expect(Buffer.isBuffer(rows[0].pkce_verifier_ciphertext)).toBe(true);
    expect(rows[0].state_hash).not.toBe(state);
  });

  it("OAU-03 signs in a linked verified Customer by (google, sub), ignores provider email changes, and issues a full Core session", async () => {
    const customer = await db("users")
      .where({ email: "customer@cinema.local" })
      .first("id", "email");
    await db("oauth_identities").insert({
      user_id: customer.id,
      provider: "google",
      provider_subject: "google-sub-linked-001",
      verified_email: "customer@cinema.local",
    });

    const oidc = createStubOidcClient(async () => ({
      subject: "google-sub-linked-001",
      email: "renamed.on.google@gmail.com",
      emailVerified: true,
      fullName: "Renamed On Google",
      hostedDomain: null,
    }));
    const app = makeApp({ oidcClient: oidc });

    const { flowCookie, state } = await startSignInFlow(app);
    const cbRes = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${flowCookie.value}`)
      .send({ state, code: "valid-code-linked" })
      .expect(200);

    expect(cbRes.headers["cache-control"]).toBe("no-store");
    expect(cbRes.body.purpose).toBe("sign_in");
    expect(cbRes.body.session.user).toMatchObject({
      id: customer.id,
      email: "customer@cinema.local",
      role: "customer",
      hasLocalPassword: true,
    });
    expect(cbRes.body.session.accessToken).toBeTruthy();

    const clearedFlow = findCookie(cbRes, "google_oauth_flow");
    expect(clearedFlow?.header).toContain("Max-Age=0");
    const refreshCookie = findCookie(cbRes, "refresh_token");
    expect(refreshCookie?.value).toBeTruthy();
    expect(refreshCookie?.header).toContain("HttpOnly");
    expect(refreshCookie?.header).toContain("SameSite=Strict");
    expect(refreshCookie?.header).toContain("Path=/api/v1/auth");

    // Local email remained unchanged despite Google reporting renamed.on.google@gmail.com
    const refreshedUser = await db("users")
      .where({ id: customer.id })
      .first("email");
    expect(refreshedUser.email).toBe("customer@cinema.local");

    // Issued Core session works seamlessly on /account/profile, /auth/refresh, and /auth/logout
    await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${cbRes.body.session.accessToken}`)
      .expect(200);

    const rotated = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${refreshCookie.value}`)
      .expect(200);
    const rotatedRefresh = findCookie(rotated, "refresh_token");
    expect(rotatedRefresh?.value).toBeTruthy();

    await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${rotatedRefresh.value}`)
      .expect(204);
  });

  it("OAU-03 creates a verified Google-only Customer for @gmail.com and Workspace hd and preserves all Google-only restrictions", async () => {
    const oidc = createStubOidcClient(async ({ code }) => {
      if (code === "workspace-code") {
        return {
          subject: "google-sub-workspace-001",
          email: "member@workspace-cinema.vn",
          emailVerified: true,
          fullName: "Thành Viên Workspace",
          hostedDomain: "workspace-cinema.vn",
        };
      }
      return {
        subject: "google-sub-new-gmail-001",
        email: "new.gmail.user@gmail.com",
        emailVerified: true,
        fullName: "  Khách\u0007  Gmail Mới ",
        hostedDomain: null,
      };
    });
    const app = makeApp({ oidcClient: oidc });

    // 1. New @gmail.com user
    const flow1 = await startSignInFlow(app);
    const res1 = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${flow1.flowCookie.value}`)
      .send({ state: flow1.state, code: "gmail-code" })
      .expect(200);

    expect(res1.body.purpose).toBe("sign_in");
    expect(res1.body.session.user).toMatchObject({
      email: "new.gmail.user@gmail.com",
      fullName: "Khách Gmail Mới",
      role: "customer",
      hasLocalPassword: false,
    });
    const newUserId = res1.body.session.user.id;
    const accessToken = res1.body.session.accessToken;

    const dbUser = await db("users").where({ id: newUserId }).first();
    expect(dbUser.password_hash).toBeNull();
    expect(dbUser.email_verified_at).not.toBeNull();

    // 2. New Workspace hd matching domain user
    const flow2 = await startSignInFlow(app);
    const res2 = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${flow2.flowCookie.value}`)
      .send({ state: flow2.state, code: "workspace-code" })
      .expect(200);
    expect(res2.body.session.user).toMatchObject({
      email: "member@workspace-cinema.vn",
      hasLocalPassword: false,
    });

    // 3. Preserve Google-only restrictions across local login, CRD-01, CRD-02, ACC-04, ADM-29
    await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "new.gmail.user@gmail.com", password: "AnyPassword123!" })
      .expect(401);

    await request(app)
      .post("/api/v1/auth/change-password")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        currentPassword: "AnyPassword123!",
        newPassword: "NewPassword123!",
      })
      .expect(403);

    await request(app)
      .post("/api/v1/auth/forgot-password")
      .send({ email: "new.gmail.user@gmail.com" })
      .expect(202);
    const resetTokens = await db("account_tokens").where({
      user_id: newUserId,
      token_type: "password_reset",
    });
    expect(resetTokens).toHaveLength(0);

    await request(app)
      .post("/api/v1/account/email-changes")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        newEmail: "another@gmail.com",
        currentPassword: "AnyPassword123!",
      })
      .expect(403);

    const adminLogin = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "admin@cinema.local", password: DEMO_PASSWORD })
      .expect(200);
    const [cluster] = await db("cinema_clusters").select("id").limit(1);
    const promoteRes = await request(app)
      .patch(`/api/v1/admin/users/${newUserId}`)
      .set("Authorization", `Bearer ${adminLogin.body.accessToken}`)
      .set("Idempotency-Key", "google-only-promote-check-0001")
      .send({ role: "staff", cinemaClusterId: cluster.id })
      .expect(422);
    expect(promoteRes.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it("returns identical uniform 403 AUTH_OAUTH_INELIGIBLE across local collisions, non-authoritative domains, and locked/unverified/ops linked accounts", async () => {
    const [unverifiedUser] = await db("users")
      .insert({
        email: "pending.local@gmail.com",
        full_name: "Pending Local",
        role_code: "customer",
        email_verified_at: null,
      })
      .returning(["id"]);
    const [lockedLocalUser] = await db("users")
      .insert({
        email: "locked.local@gmail.com",
        full_name: "Locked Local",
        role_code: "customer",
        email_verified_at: new Date(),
        is_locked: true,
      })
      .returning(["id"]);
    const [linkedLockedUser] = await db("users")
      .insert({
        email: "linked.locked@gmail.com",
        full_name: "Linked Locked",
        role_code: "customer",
        email_verified_at: new Date(),
        is_locked: true,
      })
      .returning(["id"]);
    await db("oauth_identities").insert({
      user_id: linkedLockedUser.id,
      provider: "google",
      provider_subject: "sub-linked-locked",
      verified_email: "linked.locked@gmail.com",
    });

    const staff = await db("users")
      .where({ email: "staff.q1@cinema.local" })
      .first("id");
    await db("oauth_identities").insert({
      user_id: staff.id,
      provider: "google",
      provider_subject: "sub-linked-staff",
      verified_email: "staff.q1@cinema.local",
    });

    const scenarios = [
      {
        label: "collision with verified local Customer",
        identity: {
          subject: "sub-col-cust",
          email: "customer@cinema.local",
          emailVerified: true,
          fullName: "Collision",
          hostedDomain: null,
        },
      },
      {
        label: "collision with unverified Customer",
        identity: {
          subject: "sub-col-unverified",
          email: "pending.local@gmail.com",
          emailVerified: true,
          fullName: "Pending",
          hostedDomain: null,
        },
      },
      {
        label: "collision with locked Customer",
        identity: {
          subject: "sub-col-locked",
          email: "locked.local@gmail.com",
          emailVerified: true,
          fullName: "Locked",
          hostedDomain: null,
        },
      },
      {
        label: "collision with operational Admin",
        identity: {
          subject: "sub-col-admin",
          email: "admin@cinema.local",
          emailVerified: true,
          fullName: "Admin",
          hostedDomain: null,
        },
      },
      {
        label: "non-authoritative Yahoo email",
        identity: {
          subject: "sub-non-auth-yahoo",
          email: "guest@yahoo.com",
          emailVerified: true,
          fullName: "Yahoo Guest",
          hostedDomain: null,
        },
      },
      {
        label: "mismatched Workspace hd",
        identity: {
          subject: "sub-non-auth-hd",
          email: "user@other-domain.vn",
          emailVerified: true,
          fullName: "Mismatch HD",
          hostedDomain: "acme.vn",
        },
      },
      {
        label: "linked locked Customer",
        identity: {
          subject: "sub-linked-locked",
          email: "linked.locked@gmail.com",
          emailVerified: true,
          fullName: "Linked Locked",
          hostedDomain: null,
        },
      },
      {
        label: "linked operational Staff",
        identity: {
          subject: "sub-linked-staff",
          email: "staff.q1@cinema.local",
          emailVerified: true,
          fullName: "Staff",
          hostedDomain: null,
        },
      },
    ];

    const identitiesBefore = await db("oauth_identities").count("* as c");
    const usersBefore = await db("users").count("* as c");
    const messages = new Set();

    for (const scenario of scenarios) {
      const app = makeApp({
        oidcClient: createStubOidcClient(async () => scenario.identity),
      });
      const flow = await startSignInFlow(app);
      const res = await request(app)
        .post("/api/v1/auth/google/callback")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `google_oauth_flow=${flow.flowCookie.value}`)
        .send({ state: flow.state, code: `code-${scenario.identity.subject}` })
        .expect(403);

      expect(res.body.code, scenario.label).toBe(
        ERROR_CODES.AUTH_OAUTH_INELIGIBLE,
      );
      expect(findCookie(res, "refresh_token")).toBeNull();
      messages.add(res.body.message);
    }

    // All ineligible branches emit the exact same generic message (zero enumeration)
    expect(messages.size).toBe(1);
    expect((await db("oauth_identities").count("* as c"))[0].c).toBe(
      identitiesBefore[0].c,
    );
    expect((await db("users").count("* as c"))[0].c).toBe(usersBefore[0].c);
    expect(unverifiedUser.id).toBeTruthy();
    expect(lockedLocalUser.id).toBeTruthy();
  });

  it("rejects QAS-22 invalid, expired, replayed (sequential & concurrent Promise.all), wrong-cookie, and bad-OIDC callbacks with 401 AUTH_OAUTH_INVALID", async () => {
    const oidc = createStubOidcClient(async ({ code }) => {
      if (code === "bad-oidc") {
        throw new AppError({
          statusCode: 401,
          code: ERROR_CODES.AUTH_OAUTH_INVALID,
          message: "Invalid OIDC token",
        });
      }
      return {
        subject: "sub-qas22-ok",
        email: "qas22.ok@gmail.com",
        emailVerified: true,
        fullName: "QAS User",
        hostedDomain: null,
      };
    });
    const app = makeApp({ oidcClient: oidc });

    // Unknown state
    const unknownRes = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", "google_oauth_flow=some-binding")
      .send({ state: "unknown-state", code: "c1" })
      .expect(401);
    expect(unknownRes.body.code).toBe(ERROR_CODES.AUTH_OAUTH_INVALID);

    // Wrong binding cookie
    const flowBadCookie = await startSignInFlow(app);
    await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", "google_oauth_flow=wrong-browser-binding")
      .send({ state: flowBadCookie.state, code: "c2" })
      .expect(401);

    // Expired flow (> 10m)
    const flowExpired = await startSignInFlow(app);
    await db("oauth_flows").update({
      expires_at: new Date(Date.now() - 60_000),
    });
    await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${flowExpired.flowCookie.value}`)
      .send({ state: flowExpired.state, code: "c3" })
      .expect(401);

    // Bad OIDC token error from client
    const flowBadOidc = await startSignInFlow(app);
    await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${flowBadOidc.flowCookie.value}`)
      .send({ state: flowBadOidc.state, code: "bad-oidc" })
      .expect(401);

    // Concurrent Promise.all replay of same state: exactly 1 succeeds, 1 gets 401 AUTH_OAUTH_INVALID
    const flowReplay = await startSignInFlow(app);
    const [r1, r2] = await Promise.all([
      request(app)
        .post("/api/v1/auth/google/callback")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `google_oauth_flow=${flowReplay.flowCookie.value}`)
        .send({ state: flowReplay.state, code: "good-code" }),
      request(app)
        .post("/api/v1/auth/google/callback")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `google_oauth_flow=${flowReplay.flowCookie.value}`)
        .send({ state: flowReplay.state, code: "good-code" }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    // Sequential replay after consumption also fails with 401
    await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${flowReplay.flowCookie.value}`)
      .send({ state: flowReplay.state, code: "good-code" })
      .expect(401);
  });

  it("handles cancellation (400 AUTH_OAUTH_CANCELLED), 503-after-claim non-replayability, concurrent starts, existing refresh cookie, and concurrent new Customer race", async () => {
    // 1. Cancel with existing refresh cookie preserves refresh_token untouched
    const app = makeApp({ oidcClient: createStubOidcClient() });
    const localLogin = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "customer@cinema.local", password: DEMO_PASSWORD })
      .expect(200);
    const existingRefresh = findCookie(localLogin, "refresh_token");

    const cancelFlow = await startSignInFlow(app);
    const cancelRes = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${cancelFlow.flowCookie.value}; refresh_token=${existingRefresh.value}`,
      )
      .send({ state: cancelFlow.state, error: "access_denied" })
      .expect(400);
    expect(cancelRes.body.code).toBe(ERROR_CODES.AUTH_OAUTH_CANCELLED);
    expect(findCookie(cancelRes, "google_oauth_flow")?.header).toContain(
      "Max-Age=0",
    );
    expect(findCookie(cancelRes, "refresh_token")).toBeNull();

    // Existing local refresh session still works!
    await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${existingRefresh.value}`)
      .expect(200);

    // 2. 503 outage after claim scrubs PKCE verifier and prevents replay
    const outageOidc = createStubOidcClient(async () => {
      throw new AppError({
        statusCode: 503,
        code: ERROR_CODES.AUTH_OAUTH_UNAVAILABLE,
        message: "Provider unavailable",
      });
    });
    const outageApp = makeApp({ oidcClient: outageOidc });
    const outageFlow = await startSignInFlow(outageApp);
    await request(outageApp)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${outageFlow.flowCookie.value}`)
      .send({ state: outageFlow.state, code: "outage-code" })
      .expect(503);
    expect(outageOidc.calls).toHaveLength(1);

    // Replaying after 503 fails immediately with 401 without calling Google again
    await request(outageApp)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${outageFlow.flowCookie.value}`)
      .send({ state: outageFlow.state, code: "outage-code" })
      .expect(401);
    expect(outageOidc.calls).toHaveLength(1);

    // 3. Concurrent new Customer creation across two distinct valid flows
    const raceOidc = createStubOidcClient(async () => ({
      subject: "sub-concurrent-new-cust",
      email: "race.new.customer@gmail.com",
      emailVerified: true,
      fullName: "Race New Customer",
      hostedDomain: null,
    }));
    const raceApp = makeApp({ oidcClient: raceOidc });
    const flowA = await startSignInFlow(raceApp);
    const flowB = await startSignInFlow(raceApp);
    const [raceResA, raceResB] = await Promise.all([
      request(raceApp)
        .post("/api/v1/auth/google/callback")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `google_oauth_flow=${flowA.flowCookie.value}`)
        .send({ state: flowA.state, code: "race-a" }),
      request(raceApp)
        .post("/api/v1/auth/google/callback")
        .set("Origin", TRUSTED_ORIGIN)
        .set("Cookie", `google_oauth_flow=${flowB.flowCookie.value}`)
        .send({ state: flowB.state, code: "race-b" }),
    ]);
    expect([raceResA.status, raceResB.status]).toContain(200);
    expect(raceResA.status).not.toBe(500);
    expect(raceResB.status).not.toBe(500);
    expect(
      await db("users").where({ email: "race.new.customer@gmail.com" }),
    ).toHaveLength(1);
    expect(
      await db("oauth_identities").where({
        provider_subject: "sub-concurrent-new-cust",
      }),
    ).toHaveLength(1);
  });

  it("enforces IP rate limits (429 + Retry-After) on OAU-01/OAU-03 and keeps OAuth artifacts out of structured logs", async () => {
    const logChunks = [];
    const logStream = new PassThrough();
    logStream.on("data", (c) => logChunks.push(c.toString("utf8")));
    const logger = createLogger({ level: "info", destination: logStream });

    const app = makeApp({
      configOverrides: {
        RATE_LIMIT_OAUTH_START_IP_MAX: "2",
        RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: "2",
      },
      oidcClient: createStubOidcClient(),
      logger,
    });

    const f1 = await startSignInFlow(app);
    await startSignInFlow(app);
    const startLimited = await request(app)
      .post("/api/v1/auth/google/start")
      .set("Origin", TRUSTED_ORIGIN)
      .send({})
      .expect(429);
    expect(startLimited.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(startLimited.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${f1.flowCookie.value}`)
      .send({ state: f1.state, code: "secret-auth-code-never-log" })
      .expect(200);
    await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .send({ state: "s2", code: "c2" })
      .expect(401);
    const cbLimited = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .send({ state: "s3", code: "c3" })
      .expect(429);
    expect(cbLimited.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(cbLimited.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    const logs = logChunks.join("");
    expect(logs).not.toContain("secret-auth-code-never-log");
    expect(logs).not.toContain("GOCSPX-test-secret-never-log-or-persist");
    expect(logs).not.toContain(f1.state);
    expect(logs).not.toContain(f1.flowCookie.value);
  });
});
