import { generateKeyPairSync, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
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
import { seed as seedUsers } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { seed as seedCatalog } from "../../src/db/seeds/02_catalog.js";
import {
  DEMO_SHOWTIME_IDS,
  seed as seedVenues,
} from "../../src/db/seeds/03_venue_and_showtimes.js";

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
    GOOGLE_CLIENT_SECRET: "GOCSPX-test-secret-linking",
    GOOGLE_CALLBACK_URL: `${TRUSTED_ORIGIN}/auth/google/callback`,
    S2S_ED25519_KEY_ID: "core-s2s-test",
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "test-notification-s2s-api-key-1234",
    RATE_LIMIT_OAUTH_START_IP_MAX: "100",
    RATE_LIMIT_OAUTH_CALLBACK_IP_MAX: "100",
    RATE_LIMIT_LOGIN_IP_MAX: "100",
    RATE_LIMIT_LOGIN_ACCOUNT_MAX: "50",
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
  return {
    buildAuthorizationRequest: vi.fn(async ({ state, nonce }) => {
      const codeVerifier = `pkce-link-${randomUUID().replaceAll("-", "")}-0123456789`;
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.searchParams.set("state", state);
      url.searchParams.set("nonce", nonce);
      url.searchParams.set("code_challenge_method", "S256");
      return { codeVerifier, authorizationUrl: url.toString() };
    }),
    exchangeCodeAndVerify: vi.fn(async (input) => {
      if (exchangeImpl) return exchangeImpl(input);
      return {
        subject: "google-sub-link-default",
        email: "customer@cinema.local",
        emailVerified: /** @type {const} */ (true),
        fullName: "Customer Linked",
        hostedDomain: null,
      };
    }),
  };
}

describe("Google OAuth explicit profile linking (ACC-01/02 googleAccount, OAU-02, OAU-03 link — EXT-04)", () => {
  const schema = `core_oauth_link_${randomUUID().replaceAll("-", "")}`;
  /** @type {import("knex").Knex} */
  let db;
  let passwordHash;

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
      await seedUsers(db);
      await seedCatalog(db);
      await seedVenues(db);
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }
    passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  });

  beforeEach(async () => {
    await db("oauth_flows").del();
    await db("oauth_identities").del();
    await db("refresh_tokens").del();
    await db("account_tokens").del();
    await db("email_change_requests").del();
    await db("core_outbox_events").del();
    await db("seat_selection_items").del();
    await db("seat_selections").del();
    await db("seat_reservation_items").del();
    await db("seat_reservations").del();
    await db("tickets").del();
    await db("bookings").del();
    await db("users").whereNotIn("email", DEMO_EMAILS).del();
    await db("users")
      .where({ email: "customer@cinema.local" })
      .update({
        password_hash: passwordHash,
        is_locked: false,
        session_version: 1,
        role_code: "customer",
        cinema_cluster_id: null,
      });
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
   * }} [opts]
   */
  function makeApp({ configOverrides = {}, oidcClient } = {}) {
    const config = buildTestConfig(configOverrides);
    return createApp({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      googleOidcClient: oidcClient,
    });
  }

  async function loginLocal(app, email, password = DEMO_PASSWORD) {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .send({ email, password })
      .expect(200);
    return {
      accessToken: res.body.accessToken,
      user: res.body.user,
      refreshToken: findCookie(res, "refresh_token")?.value,
    };
  }

  async function startLinkFlow(
    app,
    { accessToken, refreshToken, currentPassword = DEMO_PASSWORD },
  ) {
    const res = await request(app)
      .post("/api/v1/auth/google/link/start")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Authorization", `Bearer ${accessToken}`)
      .set("Cookie", `refresh_token=${refreshToken}`)
      .send({ currentPassword });
    if (res.status !== 200) return { res, flowCookie: null, state: null };
    const flowCookie = findCookie(res, "google_oauth_flow");
    const authUrl = new URL(res.body.authorizationUrl);
    return {
      res,
      flowCookie,
      state: authUrl.searchParams.get("state"),
    };
  }

  it("links a BR-98 non-Gmail verified local Customer, preserves booking history & session, updates ACC-01 googleAccount, and survives BR-111 email change", async () => {
    const [customUser] = await db("users")
      .insert({
        email: "local.member@custom-corp.vn",
        full_name: "Lê Minh Khoa",
        password_hash: passwordHash,
        role_code: "customer",
        email_verified_at: new Date(),
      })
      .returning("*");

    // Seed an existing owned booking to verify history preservation
    const bookingId = randomUUID();
    await db("bookings").insert({
      id: bookingId,
      booking_code: `BK-${randomUUID().slice(0, 10)}`,
      showtime_id: DEMO_SHOWTIME_IDS[2],
      user_id: customUser.id,
      contact_name: customUser.full_name,
      contact_email: customUser.email,
      status: "confirmed",
      is_locked: true,
      locked_at: new Date(),
      ticket_total_vnd: 100000,
      concession_total_vnd: 0,
      total_amount_vnd: 100000,
      confirming_payment_id: randomUUID(),
      confirmed_at: new Date(),
    });

    const oidc = createStubOidcClient(async () => ({
      subject: "google-sub-custom-domain-001",
      email: "local.member@custom-corp.vn",
      emailVerified: true,
      fullName: "Lê Minh Khoa",
      hostedDomain: null,
    }));
    const app = makeApp({ oidcClient: oidc });
    const session = await loginLocal(app, customUser.email);

    // ACC-01 before linking shows unlinked + canLink: true
    const profileBefore = await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${session.accessToken}`)
      .expect(200);
    expect(profileBefore.body.googleAccount).toEqual({
      linked: false,
      linkedAt: null,
      canLink: true,
    });
    expect("providerSubject" in profileBefore.body.googleAccount).toBe(false);

    // Start link flow
    const { res: startRes, flowCookie, state } = await startLinkFlow(app, {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    });
    expect(startRes.status).toBe(200);
    expect(findCookie(startRes, "refresh_token")).toBeNull();

    // Complete link flow
    const cbRes = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${flowCookie.value}; refresh_token=${session.refreshToken}`,
      )
      .send({ state, code: "valid-link-code" })
      .expect(200);

    expect(cbRes.body).toMatchObject({
      purpose: "link",
      linked: true,
      provider: "google",
    });
    expect(typeof cbRes.body.linkedAt).toBe("string");
    expect(findCookie(cbRes, "google_oauth_flow")?.header).toContain(
      "Max-Age=0",
    );
    expect(findCookie(cbRes, "refresh_token")).toBeNull();

    // Same user, same session_version, same active session, booking history preserved
    const profileAfter = await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${session.accessToken}`)
      .expect(200);
    expect(profileAfter.body.googleAccount).toEqual({
      linked: true,
      linkedAt: cbRes.body.linkedAt,
      canLink: false,
    });
    expect("providerSubject" in profileAfter.body.googleAccount).toBe(false);

    const bookingsRes = await request(app)
      .get("/api/v1/account/bookings")
      .set("Authorization", `Bearer ${session.accessToken}`)
      .expect(200);
    expect(bookingsRes.body.items.map((b) => b.id)).toContain(bookingId);

    // Simulate BR-111 local email change -> linked Google identity still signs into same user
    await db("users")
      .where({ id: customUser.id })
      .update({ email: "updated.address@example.vn", session_version: 2 });

    const signInStart = await request(app)
      .post("/api/v1/auth/google/start")
      .set("Origin", TRUSTED_ORIGIN)
      .send({})
      .expect(200);
    const signInFlowCookie = findCookie(signInStart, "google_oauth_flow");
    const signInState = new URL(
      signInStart.body.authorizationUrl,
    ).searchParams.get("state");

    const signInCb = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${signInFlowCookie.value}`)
      .send({ state: signInState, code: "re-sign-in-after-email-change" })
      .expect(200);
    expect(signInCb.body.session.user.id).toBe(customUser.id);
    expect(signInCb.body.session.user.email).toBe("updated.address@example.vn");
  });

  it("reports canLink: false on ACC-01 when Google is disabled or account is Google-only", async () => {
    const disabledApp = makeApp({
      configOverrides: {
        GOOGLE_CLIENT_ID: "",
        GOOGLE_CLIENT_SECRET: "",
        GOOGLE_CALLBACK_URL: "",
        OAUTH_FLOW_ENCRYPTION_KEY: "",
      },
    });
    const localSession = await loginLocal(disabledApp, "customer@cinema.local");
    const disabledProfile = await request(disabledApp)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${localSession.accessToken}`)
      .expect(200);
    expect(disabledProfile.body.googleAccount).toEqual({
      linked: false,
      linkedAt: null,
      canLink: false,
    });

    // Google-only Customer has canLink: false even when Google is enabled
    const enabledApp = makeApp({
      oidcClient: createStubOidcClient(async () => ({
        subject: "sub-google-only-profile",
        email: "only.google@gmail.com",
        emailVerified: true,
        fullName: "Google Only",
        hostedDomain: null,
      })),
    });
    const startRes = await request(enabledApp)
      .post("/api/v1/auth/google/start")
      .set("Origin", TRUSTED_ORIGIN)
      .send({})
      .expect(200);
    const flowCookie = findCookie(startRes, "google_oauth_flow");
    const state = new URL(startRes.body.authorizationUrl).searchParams.get(
      "state",
    );
    const cbRes = await request(enabledApp)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `google_oauth_flow=${flowCookie.value}`)
      .send({ state, code: "c-go" })
      .expect(200);
    const googleOnlyAccess = cbRes.body.session.accessToken;
    const googleOnlyRefresh = findCookie(cbRes, "refresh_token")?.value;

    const goProfile = await request(enabledApp)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${googleOnlyAccess}`)
      .expect(200);
    expect(goProfile.body.googleAccount.linked).toBe(true);
    expect(goProfile.body.googleAccount.linkedAt).toBeTruthy();
    expect(goProfile.body.googleAccount.canLink).toBe(false);

    // Google-only Customer calling OAU-02 gets 403 AUTH_FORBIDDEN
    const goLinkStart = await startLinkFlow(enabledApp, {
      accessToken: googleOnlyAccess,
      refreshToken: googleOnlyRefresh,
      currentPassword: "AnyPassword123!",
    });
    expect(goLinkStart.res.status).toBe(403);
    expect(goLinkStart.res.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
  });

  it("rejects wrong currentPassword (401 preserving session + credential rate limit), non-Customer (403), and missing/foreign refresh_token (401)", async () => {
    const app = makeApp({
      configOverrides: { RATE_LIMIT_LOGIN_ACCOUNT_MAX: "2" },
      oidcClient: createStubOidcClient(),
    });
    const customerSession = await loginLocal(app, "customer@cinema.local");
    const adminSession = await loginLocal(app, "admin@cinema.local");

    // Operational user -> 403 AUTH_FORBIDDEN
    const adminLink = await startLinkFlow(app, {
      accessToken: adminSession.accessToken,
      refreshToken: adminSession.refreshToken,
    });
    expect(adminLink.res.status).toBe(403);
    expect(adminLink.res.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

    // Valid starts do NOT consume wrong-password quota (skipSuccessfulRequests: true)
    expect(
      (
        await startLinkFlow(app, {
          accessToken: customerSession.accessToken,
          refreshToken: customerSession.refreshToken,
        })
      ).res.status,
    ).toBe(200);
    expect(
      (
        await startLinkFlow(app, {
          accessToken: customerSession.accessToken,
          refreshToken: customerSession.refreshToken,
        })
      ).res.status,
    ).toBe(200);
    expect(
      (
        await startLinkFlow(app, {
          accessToken: customerSession.accessToken,
          refreshToken: customerSession.refreshToken,
        })
      ).res.status,
    ).toBe(200);

    // Wrong passwords return 401 AUTH_INVALID_CREDENTIALS while preserving active session
    for (let i = 0; i < 2; i += 1) {
      const wrong = await startLinkFlow(app, {
        accessToken: customerSession.accessToken,
        refreshToken: customerSession.refreshToken,
        currentPassword: "WrongPassword123!",
      });
      expect(wrong.res.status).toBe(401);
      expect(wrong.res.body.code).toBe(ERROR_CODES.AUTH_INVALID_CREDENTIALS);
    }

    // 3rd failed attempt triggers 429 RATE_LIMIT_EXCEEDED + Retry-After
    const limited = await startLinkFlow(app, {
      accessToken: customerSession.accessToken,
      refreshToken: customerSession.refreshToken,
      currentPassword: "WrongPassword123!",
    });
    expect(limited.res.status).toBe(429);
    expect(limited.res.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(limited.res.headers["retry-after"])).toBeGreaterThanOrEqual(
      1,
    );

    // Missing or foreign refresh_token -> 401 AUTH_SESSION_REVOKED (fresh app limiter)
    const freshApp = makeApp({ oidcClient: createStubOidcClient() });
    const missingCookieRes = await request(freshApp)
      .post("/api/v1/auth/google/link/start")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Authorization", `Bearer ${customerSession.accessToken}`)
      .send({ currentPassword: DEMO_PASSWORD })
      .expect(401);
    expect(missingCookieRes.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);

    const foreignCookieRes = await startLinkFlow(freshApp, {
      accessToken: customerSession.accessToken,
      refreshToken: adminSession.refreshToken,
    });
    expect(foreignCookieRes.res.status).toBe(401);
    expect(foreignCookieRes.res.body.code).toBe(
      ERROR_CODES.AUTH_SESSION_REVOKED,
    );

    // Active Customer session is still alive!
    await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${customerSession.accessToken}`)
      .expect(200);
  });

  it("rejects mismatched email, duplicate (google, sub) including concurrent Promise.all, and already-linked slot with 409 AUTH_OAUTH_LINK_CONFLICT preserving accounts and sessions", async () => {
    const [otherUser] = await db("users")
      .insert({
        email: "other.customer@example.test",
        full_name: "Other Customer",
        password_hash: passwordHash,
        role_code: "customer",
        email_verified_at: new Date(),
      })
      .returning("*");

    // 1. Mismatched verified email -> 409 AUTH_OAUTH_LINK_CONFLICT
    const mismatchApp = makeApp({
      oidcClient: createStubOidcClient(async () => ({
        subject: "sub-mismatch-email",
        email: "different@gmail.com",
        emailVerified: true,
        fullName: "Different",
        hostedDomain: null,
      })),
    });
    const custSession = await loginLocal(mismatchApp, "customer@cinema.local");
    const mismatchStart = await startLinkFlow(mismatchApp, {
      accessToken: custSession.accessToken,
      refreshToken: custSession.refreshToken,
    });
    const mismatchCb = await request(mismatchApp)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${mismatchStart.flowCookie.value}; refresh_token=${custSession.refreshToken}`,
      )
      .send({ state: mismatchStart.state, code: "mismatch-code" })
      .expect(409);
    expect(mismatchCb.body.code).toBe(ERROR_CODES.AUTH_OAUTH_LINK_CONFLICT);
    expect(findCookie(mismatchCb, "refresh_token")).toBeNull();
    // Session still alive
    await request(mismatchApp)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${custSession.accessToken}`)
      .expect(200);

    // 2. Concurrent Promise.all linking same (google, sub) to two distinct users -> one 200, one 409
    const raceApp = makeApp({
      oidcClient: createStubOidcClient(async ({ code }) => ({
        subject: "sub-shared-race-001",
        email:
          code === "code-u1"
            ? "customer@cinema.local"
            : "other.customer@example.test",
        emailVerified: true,
        fullName: "Shared Sub",
        hostedDomain: null,
      })),
    });
    const s1 = await loginLocal(raceApp, "customer@cinema.local");
    const s2 = await loginLocal(raceApp, otherUser.email);
    const l1 = await startLinkFlow(raceApp, {
      accessToken: s1.accessToken,
      refreshToken: s1.refreshToken,
    });
    const l2 = await startLinkFlow(raceApp, {
      accessToken: s2.accessToken,
      refreshToken: s2.refreshToken,
    });
    const [r1, r2] = await Promise.all([
      request(raceApp)
        .post("/api/v1/auth/google/callback")
        .set("Origin", TRUSTED_ORIGIN)
        .set(
          "Cookie",
          `google_oauth_flow=${l1.flowCookie.value}; refresh_token=${s1.refreshToken}`,
        )
        .send({ state: l1.state, code: "code-u1" }),
      request(raceApp)
        .post("/api/v1/auth/google/callback")
        .set("Origin", TRUSTED_ORIGIN)
        .set(
          "Cookie",
          `google_oauth_flow=${l2.flowCookie.value}; refresh_token=${s2.refreshToken}`,
        )
        .send({ state: l2.state, code: "code-u2" }),
    ]);
    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const winner = r1.status === 200 ? s1 : s2;

    // 3. Already-linked Customer calling OAU-02 -> 409 AUTH_OAUTH_LINK_CONFLICT
    const alreadyLinked = await startLinkFlow(raceApp, {
      accessToken: winner.accessToken,
      refreshToken: winner.refreshToken,
    });
    expect(alreadyLinked.res.status).toBe(409);
    expect(alreadyLinked.res.body.code).toBe(
      ERROR_CODES.AUTH_OAUTH_LINK_CONFLICT,
    );
  });

  it("allows valid refresh rotation within bound family before callback, rejects logout/password/lock/role changes with 401 AUTH_SESSION_REVOKED, and preserves session on cancel", async () => {
    const app = makeApp({
      oidcClient: createStubOidcClient(async () => ({
        subject: `sub-session-check-${randomUUID()}`,
        email: "customer@cinema.local",
        emailVerified: true,
        fullName: "Customer",
        hostedDomain: null,
      })),
    });

    // 1. Cancel during link preserves session
    const cancelSession = await loginLocal(app, "customer@cinema.local");
    const cancelStart = await startLinkFlow(app, {
      accessToken: cancelSession.accessToken,
      refreshToken: cancelSession.refreshToken,
    });
    const cancelCb = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${cancelStart.flowCookie.value}; refresh_token=${cancelSession.refreshToken}`,
      )
      .send({ state: cancelStart.state, error: "access_denied" })
      .expect(400);
    expect(cancelCb.body.code).toBe(ERROR_CODES.AUTH_OAUTH_CANCELLED);
    await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${cancelSession.accessToken}`)
      .expect(200);

    // 2. Logout between OAU-02 and OAU-03 -> 401 AUTH_SESSION_REVOKED
    const logoutSession = await loginLocal(app, "customer@cinema.local");
    const logoutStart = await startLinkFlow(app, {
      accessToken: logoutSession.accessToken,
      refreshToken: logoutSession.refreshToken,
    });
    await request(app)
      .post("/api/v1/auth/logout")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${logoutSession.refreshToken}`)
      .expect(204);
    const logoutCb = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${logoutStart.flowCookie.value}; refresh_token=${logoutSession.refreshToken}`,
      )
      .send({ state: logoutStart.state, code: "after-logout" })
      .expect(401);
    expect(logoutCb.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);

    // 3. Password change (session_version bump) between OAU-02 and OAU-03 -> 401 AUTH_SESSION_REVOKED
    const pwdSession = await loginLocal(app, "customer@cinema.local");
    const pwdStart = await startLinkFlow(app, {
      accessToken: pwdSession.accessToken,
      refreshToken: pwdSession.refreshToken,
    });
    await db("users")
      .where({ email: "customer@cinema.local" })
      .increment("session_version", 1);
    const pwdCb = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${pwdStart.flowCookie.value}; refresh_token=${pwdSession.refreshToken}`,
      )
      .send({ state: pwdStart.state, code: "after-pwd" })
      .expect(401);
    expect(pwdCb.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);

    // 4. Lock or role change between OAU-02 and OAU-03 -> 401 AUTH_SESSION_REVOKED
    const lockSession = await loginLocal(app, "customer@cinema.local");
    const lockStart = await startLinkFlow(app, {
      accessToken: lockSession.accessToken,
      refreshToken: lockSession.refreshToken,
    });
    await db("users")
      .where({ email: "customer@cinema.local" })
      .update({ is_locked: true });
    const lockCb = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${lockStart.flowCookie.value}; refresh_token=${lockSession.refreshToken}`,
      )
      .send({ state: lockStart.state, code: "after-lock" })
      .expect(401);
    expect(lockCb.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);

    // Unlock and test role change
    await db("users")
      .where({ email: "customer@cinema.local" })
      .update({ is_locked: false });
    const roleSession = await loginLocal(app, "customer@cinema.local");
    const roleStart = await startLinkFlow(app, {
      accessToken: roleSession.accessToken,
      refreshToken: roleSession.refreshToken,
    });
    const [cluster] = await db("cinema_clusters").select("id").limit(1);
    await db("users")
      .where({ email: "customer@cinema.local" })
      .update({ role_code: "staff", cinema_cluster_id: cluster.id });
    const roleCb = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${roleStart.flowCookie.value}; refresh_token=${roleSession.refreshToken}`,
      )
      .send({ state: roleStart.state, code: "after-role-change" })
      .expect(401);
    expect(roleCb.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);

    // Restore customer role and verify valid refresh rotation (RT_1 -> RT_2 in same family) SUCCEEDS!
    await db("users")
      .where({ email: "customer@cinema.local" })
      .update({ role_code: "customer", cinema_cluster_id: null });
    const rotateSession = await loginLocal(app, "customer@cinema.local");
    const rotateStart = await startLinkFlow(app, {
      accessToken: rotateSession.accessToken,
      refreshToken: rotateSession.refreshToken,
    });
    const rotated = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", TRUSTED_ORIGIN)
      .set("Cookie", `refresh_token=${rotateSession.refreshToken}`)
      .expect(200);
    const rt2 = findCookie(rotated, "refresh_token")?.value;
    expect(rt2).toBeTruthy();
    expect(rt2).not.toBe(rotateSession.refreshToken);

    const rotateCb = await request(app)
      .post("/api/v1/auth/google/callback")
      .set("Origin", TRUSTED_ORIGIN)
      .set(
        "Cookie",
        `google_oauth_flow=${rotateStart.flowCookie.value}; refresh_token=${rt2}`,
      )
      .send({ state: rotateStart.state, code: "after-normal-refresh-rotation" })
      .expect(200);
    expect(rotateCb.body).toMatchObject({
      purpose: "link",
      linked: true,
      provider: "google",
    });
  });
});
