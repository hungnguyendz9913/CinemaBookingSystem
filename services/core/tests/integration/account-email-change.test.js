import { createSessionService } from "../../src/services/session-service.js";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "@cinema-booking-system/shared/contracts";
import { createKnexConfig } from "../../knexfile.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { seed as seedUsers } from "../../src/db/seeds/01_roles_and_demo_users.js";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";
import { createOutboxWorker } from "../../src/workers/outbox-worker.js";
import { createAccountService } from "../../src/services/account-service.js";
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
const PASSWORD = "AccountPass123!";
const OUTBOX_KEY = `k1:${"ab".repeat(32)}`;

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
    APP_ORIGIN: TRUSTED_ORIGIN,
    CORS_ALLOWED_ORIGINS: TRUSTED_ORIGIN,
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "true",
    LOG_LEVEL: "silent",
    JWT_ISSUER: "cinema-core",
    JWT_AUDIENCE: "cinema-web",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_ACCESS_SECRET: "a".repeat(48),
    REFRESH_TOKEN_PEPPER: "b".repeat(48),
    RATE_LIMIT_HMAC_KEY: "c".repeat(48),
    OUTBOX_ENCRYPTION_KEY: OUTBOX_KEY,
    S2S_ED25519_KEY_ID: "core-s2s-test",
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "test-notification-s2s-api-key-1234",
    ...overrides,
  });
}

function extractProofFromUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  return new URLSearchParams(parsed.hash.slice(1)).get("proof");
}

function parseRefreshCookie(res) {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return cookies.find((c) => c.startsWith("refresh_token=")) ?? null;
}

describe("Core ACC-04 & ACC-05 — Dual-mailbox email change, races, revocation, and outbox relay", () => {
  const schema = `core_acc_ec_${randomUUID().replaceAll("-", "")}`;
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let passwordHash;
  /** @type {string[]} */
  const createdUserIds = [];
  const keySpec = parseEncryptionKey(OUTBOX_KEY);

  beforeAll(async () => {
    config = buildTestConfig();
    db = knex({
      ...createKnexConfig(config.CORE_DATABASE_URL),
      searchPath: [schema, "public"],
    });
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    await seedUsers(db);
    passwordHash = await bcrypt.hash(PASSWORD, 10);
    app = createApp({ config, db, logger: createLogger({ level: "silent" }) });
  });

  afterAll(async () => {
    if (db) {
      await db.schema.dropSchemaIfExists(schema, true);
      await db.destroy();
    }
  });

  async function createCustomer({ withPassword = true } = {}) {
    const email = `ec-${randomUUID()}@example.test`;
    const [user] = await db("users")
      .insert({
        email,
        full_name: "Khách Đổi Email",
        phone: "0905551111",
        password_hash: withPassword ? passwordHash : null,
        role_code: "customer",
        cinema_cluster_id: null,
        email_verified_at: new Date(),
      })
      .returning("*");
    createdUserIds.push(user.id);
    return user;
  }

  async function loginCustomer(email, password = PASSWORD, targetApp = app) {
    const res = await request(targetApp)
      .post("/api/v1/auth/login")
      .send({ email, password });
    expect(res.status).toBe(200);
    return {
      accessToken: res.body.accessToken,
      refreshCookie: parseRefreshCookie(res),
      user: res.body.user,
    };
  }

  async function readLatestConfirmationProofs(userId) {
    const rows = await db("core_outbox_events")
      .where({
        aggregate_id: userId,
        event_type: S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE,
        status: "pending",
      })
      .orderBy("created_at", "asc");
    /** @type {{ current?: string, proposed?: string, rows: any[] }} */
    const result = { rows };
    for (const row of rows) {
      const secret = decryptOutboxSecret(
        row.payload.encrypted,
        keySpec,
        `${row.event_type}:${row.operation_id}`,
      );
      const proof = extractProofFromUrl(secret.data.confirmationUrl);
      if (secret.data.mailbox === "current") result.current = proof;
      if (secret.data.mailbox === "proposed") result.proposed = proof;
    }
    return result;
  }
  it("keeps stale login snapshots from issuing sessions after credential change", async () => {
    const user = await createCustomer();
    const account = createAccountService({ db, config });
    const data = {
      userId: user.id,
      sessionVersion: 1,
      requestId: randomUUID(),
    };
    await account.requestEmailChange({
      ...data,
      newEmail: randomUUID() + "@example.test",
      currentPassword: PASSWORD,
    });
    const proofs = await readLatestConfirmationProofs(user.id);
    await account.confirmEmailChange({ ...data, proof: proofs.current });
    const sessions = createSessionService({
      db,
      config,
      comparePassword: async (pw, hash) => {
        const valid = await bcrypt.compare(pw, hash);
        const result = await account.confirmEmailChange({
          ...data,
          proof: proofs.proposed,
        });
        expect(result.status).toBe("completed");
        return valid;
      },
    });
    const status = await sessions
      .login({ email: user.email, password: PASSWORD })
      .then(
        () => "issued",
        (e) => e.code,
      );
    const active = await db("refresh_tokens")
      .where({ user_id: user.id })
      .whereNull("revoked_at");
    expect(status).toBe("AUTH_INVALID_CREDENTIALS");
    expect(active).toHaveLength(0);
  });

  it("completes dual-mailbox email change (proposed -> current), revokes all sessions/proofs, queues notices, and enforces re-login with new email", async () => {
    const user = await createCustomer();
    const oldEmail = user.email;
    const newEmail = `updated-${randomUUID()}@example.test`;
    const session1 = await loginCustomer(oldEmail);
    const session2 = await loginCustomer(oldEmail);

    // Seed an outstanding password_reset proof to verify BR-109/111 revokes it
    await db("account_tokens").insert({
      user_id: user.id,
      token_type: "password_reset",
      token_hash: `reset-${randomUUID()}`,
      issued_session_version: 1,
      issued_email_digest: "d".repeat(64),
      expires_at: new Date(Date.now() + 30 * 60_000),
    });

    // Initiate email change
    const initRes = await request(app)
      .post("/api/v1/account/email-changes")
      .set("Authorization", `Bearer ${session1.accessToken}`)
      .send({
        newEmail: `  ${newEmail.toUpperCase()}  `,
        currentPassword: PASSWORD,
      });
    expect(initRes.status).toBe(202);
    expect(initRes.headers["cache-control"]).toBe("no-store");
    expect(initRes.body.status).toBe("pending");
    expect(initRes.body.confirmed).toEqual({ current: false, proposed: false });

    const proofs = await readLatestConfirmationProofs(user.id);
    expect(proofs.current).toBeTruthy();
    expect(proofs.proposed).toBeTruthy();
    expect(proofs.current).not.toBe(proofs.proposed);

    // ACC-01 shows live pendingEmailChange without exposing proposedEmail or proofs
    const profileMid = await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${session1.accessToken}`);
    expect(profileMid.status).toBe(200);
    expect(profileMid.body.email).toBe(oldEmail);
    expect(profileMid.body.pendingEmailChange?.confirmed).toEqual({
      current: false,
      proposed: false,
    });

    // Confirm proposed mailbox FIRST (order independence!)
    const firstConfirm = await request(app)
      .post("/api/v1/account/email-changes/confirm")
      .set("Authorization", `Bearer ${session1.accessToken}`)
      .send({ proof: proofs.proposed });
    expect(firstConfirm.status).toBe(200);
    expect(firstConfirm.headers["cache-control"]).toBe("no-store");
    expect(firstConfirm.body.status).toBe("pending");
    expect(firstConfirm.body.confirmed).toEqual({
      current: false,
      proposed: true,
    });

    // Replaying already-used proposed proof fails with safe 422 AUTH_VERIFICATION_INVALID
    const replayFirst = await request(app)
      .post("/api/v1/account/email-changes/confirm")
      .set("Authorization", `Bearer ${session1.accessToken}`)
      .send({ proof: proofs.proposed });
    expect(replayFirst.status).toBe(422);
    expect(replayFirst.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    // Another customer cannot redeem this proof (422 AUTH_VERIFICATION_INVALID)
    const otherUser = await createCustomer();
    const otherSession = await loginCustomer(otherUser.email);
    const wrongOwner = await request(app)
      .post("/api/v1/account/email-changes/confirm")
      .set("Authorization", `Bearer ${otherSession.accessToken}`)
      .send({ proof: proofs.current });
    expect(wrongOwner.status).toBe(422);
    expect(wrongOwner.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    // Confirm current mailbox SECOND -> completes atomically!
    const secondConfirm = await request(app)
      .post("/api/v1/account/email-changes/confirm")
      .set("Authorization", `Bearer ${session1.accessToken}`)
      .send({ proof: proofs.current });
    expect(secondConfirm.status).toBe(200);
    expect(secondConfirm.headers["cache-control"]).toBe("no-store");
    expect(secondConfirm.body.status).toBe("completed");
    expect(secondConfirm.body.confirmed).toEqual({
      current: true,
      proposed: true,
    });
    expect(parseRefreshCookie(secondConfirm)).toMatch(/Max-Age=0/);

    // Verify DB state: email updated, session_version incremented, request scrubbed, refresh + account tokens revoked
    const updatedUser = await db("users").where({ id: user.id }).first();
    expect(updatedUser.email).toBe(newEmail);
    expect(updatedUser.session_version).toBe(2);

    const closedReq = await db("email_change_requests")
      .where({ user_id: user.id })
      .first();
    expect(closedReq.status).toBe("completed");
    expect(closedReq.proposed_email).toBeNull();
    expect(closedReq.current_proof_hash).toBeNull();
    expect(closedReq.proposed_proof_hash).toBeNull();

    const activeRefresh = await db("refresh_tokens")
      .where({ user_id: user.id })
      .whereNull("revoked_at");
    expect(activeRefresh).toHaveLength(0);
    expect(
      await db("refresh_tokens").where({
        user_id: user.id,
        revoked_reason: "email_change",
      }),
    ).toHaveLength(0);

    const activeAccountTokens = await db("account_tokens")
      .where({ user_id: user.id })
      .whereNull("revoked_at")
      .whereNull("consumed_at");
    expect(activeAccountTokens).toHaveLength(0);

    // Two credential_change_notice outbox rows queued (old & new email)
    const noticeRows = await db("core_outbox_events").where({
      aggregate_id: user.id,
      event_type: S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE,
      status: "pending",
    });
    expect(noticeRows).toHaveLength(2);
    const noticeRecipients = noticeRows
      .map(
        (row) =>
          decryptOutboxSecret(
            row.payload.encrypted,
            keySpec,
            `${row.event_type}:${row.operation_id}`,
          ).recipientEmail,
      )
      .sort();
    expect(noticeRecipients).toEqual([oldEmail, newEmail].sort());

    // Old access token & both old refresh cookies are rejected
    expect(
      (
        await request(app)
          .get("/api/v1/account/profile")
          .set("Authorization", `Bearer ${session1.accessToken}`)
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post("/api/v1/auth/refresh")
          .set("Origin", TRUSTED_ORIGIN)
          .set("Cookie", session2.refreshCookie)
      ).status,
    ).toBe(401);

    // Old email login fails; new email login succeeds
    expect(
      (
        await request(app)
          .post("/api/v1/auth/login")
          .send({ email: oldEmail, password: PASSWORD })
      ).status,
    ).toBe(401);
    const freshSession = await loginCustomer(newEmail);
    expect(freshSession.user.email).toBe(newEmail);

    // Outbox worker relays confirmation/notice jobs cleanly and scrubs secrets
    /** @type {any[]} */
    const delivered = [];
    const worker = createOutboxWorker({
      db,
      config,
      logger: createLogger({ level: "silent" }),
      fetchImpl: async (_url, init) => {
        delivered.push(JSON.parse(String(init?.body)));
        return /** @type {any} */ ({ status: 202, headers: new Headers() });
      },
    });
    await worker.runBatch(20);
    const deliveredNotices = delivered.filter(
      (d) =>
        d.templateType ===
          NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE &&
        d.userId === user.id,
    );
    expect(deliveredNotices).toHaveLength(2);
    expect(deliveredNotices[0].data.change).toBe("email_changed");
  });

  it("enforces replacement cooldown (60s), hourly budget (5/hr), replacement invalidation, and expiry scrubbing", async () => {
    const user = await createCustomer();
    const session = await loginCustomer(user.email);
    const auth = `Bearer ${session.accessToken}`;

    // Request #1 succeeds
    const r1 = await request(app)
      .post("/api/v1/account/email-changes")
      .set("Authorization", auth)
      .send({
        newEmail: `r1-${randomUUID()}@example.test`,
        currentPassword: PASSWORD,
      });
    expect(r1.status).toBe(202);
    const r1Proofs = await readLatestConfirmationProofs(user.id);

    // Immediate replacement hits 60s cooldown -> 429 + Retry-After
    const tooSoon = await request(app)
      .post("/api/v1/account/email-changes")
      .set("Authorization", auth)
      .send({
        newEmail: `r2-${randomUUID()}@example.test`,
        currentPassword: PASSWORD,
      });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(Number(tooSoon.headers["retry-after"])).toBeGreaterThanOrEqual(1);

    // Age r1 past 60s cooldown, replace with r2 -> old proofs invalidated and old outbox superseded
    await db("email_change_requests")
      .where({ user_id: user.id })
      .update({
        created_at: db.raw("clock_timestamp() - interval '65 seconds'"),
      });

    const r2 = await request(app)
      .post("/api/v1/account/email-changes")
      .set("Authorization", auth)
      .send({
        newEmail: `r2-${randomUUID()}@example.test`,
        currentPassword: PASSWORD,
      });
    expect(r2.status).toBe(202);

    // Old r1 proof must now fail with 422 AUTH_VERIFICATION_INVALID
    const oldProofRes = await request(app)
      .post("/api/v1/account/email-changes/confirm")
      .set("Authorization", auth)
      .send({ proof: r1Proofs.current });
    expect(oldProofRes.status).toBe(422);
    expect(oldProofRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    // Expire r2 and verify confirmation returns 422 AND commits status='expired' + scrubs sensitive fields
    const r2Proofs = await readLatestConfirmationProofs(user.id);
    await db("email_change_requests")
      .where({ user_id: user.id, status: "pending" })
      .update({
        expires_at: db.raw("clock_timestamp() - interval '1 second'"),
      });

    const expiredRes = await request(app)
      .post("/api/v1/account/email-changes/confirm")
      .set("Authorization", auth)
      .send({ proof: r2Proofs.current });
    expect(expiredRes.status).toBe(422);
    expect(expiredRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    const expiredRow = await db("email_change_requests")
      .where({ user_id: user.id, status: "expired" })
      .first();
    expect(expiredRow).toBeTruthy();
    expect(expiredRow.proposed_email).toBeNull();
    expect(expiredRow.current_proof_hash).toBeNull();

    // Seed 3 more closed requests within the last hour (total = 5 in rolling hour) -> 6th hits 429
    for (let i = 0; i < 3; i += 1) {
      await db("email_change_requests").insert({
        user_id: user.id,
        proposed_email: null,
        issued_session_version: 1,
        current_proof_hash: null,
        proposed_proof_hash: null,
        status: "replaced",
        expires_at: new Date(Date.now() + 1800_000),
        closed_at: new Date(Date.now() - (i + 3) * 60_000),
        created_at: new Date(Date.now() - (i + 3) * 60_000),
      });
    }
    await db("email_change_requests")
      .where({ user_id: user.id })
      .andWhere(
        "created_at",
        ">",
        db.raw("clock_timestamp() - interval '65 seconds'"),
      )
      .update({
        created_at: db.raw("clock_timestamp() - interval '120 seconds'"),
      });

    const hourlyCapRes = await request(app)
      .post("/api/v1/account/email-changes")
      .set("Authorization", auth)
      .send({
        newEmail: `r6-${randomUUID()}@example.test`,
        currentPassword: PASSWORD,
      });
    expect(hourlyCapRes.status).toBe(429);
    expect(hourlyCapRes.body.code).toBe(ERROR_CODES.RATE_LIMIT_EXCEEDED);
  });

  it("resolves concurrent unique-email races cleanly: exactly one 200 winner and one 409 CONFLICT without mutating loser", async () => {
    const user1 = await createCustomer();
    const user2 = await createCustomer();
    const contestedEmail = `race-${randomUUID()}@example.test`;

    const s1 = await loginCustomer(user1.email);
    const s2 = await loginCustomer(user2.email);

    expect(
      (
        await request(app)
          .post("/api/v1/account/email-changes")
          .set("Authorization", `Bearer ${s1.accessToken}`)
          .send({ newEmail: contestedEmail, currentPassword: PASSWORD })
      ).status,
    ).toBe(202);
    expect(
      (
        await request(app)
          .post("/api/v1/account/email-changes")
          .set("Authorization", `Bearer ${s2.accessToken}`)
          .send({ newEmail: contestedEmail, currentPassword: PASSWORD })
      ).status,
    ).toBe(202);

    const p1 = await readLatestConfirmationProofs(user1.id);
    const p2 = await readLatestConfirmationProofs(user2.id);

    // Both confirm their first mailbox
    expect(
      (
        await request(app)
          .post("/api/v1/account/email-changes/confirm")
          .set("Authorization", `Bearer ${s1.accessToken}`)
          .send({ proof: p1.current })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post("/api/v1/account/email-changes/confirm")
          .set("Authorization", `Bearer ${s2.accessToken}`)
          .send({ proof: p2.current })
      ).status,
    ).toBe(200);

    // Race both second confirmations concurrently!
    const [res1, res2] = await Promise.all([
      request(app)
        .post("/api/v1/account/email-changes/confirm")
        .set("Authorization", `Bearer ${s1.accessToken}`)
        .send({ proof: p1.proposed }),
      request(app)
        .post("/api/v1/account/email-changes/confirm")
        .set("Authorization", `Bearer ${s2.accessToken}`)
        .send({ proof: p2.proposed }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerId = res1.status === 200 ? user1.id : user2.id;
    const loserId = res1.status === 200 ? user2.id : user1.id;
    const loserOriginalEmail = res1.status === 200 ? user2.email : user1.email;
    const loserToken = res1.status === 200 ? s2.accessToken : s1.accessToken;

    const winnerRow = await db("users").where({ id: winnerId }).first();
    const loserRow = await db("users").where({ id: loserId }).first();
    expect(winnerRow.email).toBe(contestedEmail);
    expect(loserRow.email).toBe(loserOriginalEmail);
    expect(loserRow.session_version).toBe(1);

    // Loser's request is closed as 'conflict' & scrubbed, while loser's active session remains valid!
    const loserReq = await db("email_change_requests")
      .where({ user_id: loserId })
      .first();
    expect(loserReq.status).toBe("conflict");
    expect(loserReq.proposed_email).toBeNull();

    const loserProfileRes = await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", `Bearer ${loserToken}`);
    expect(loserProfileRes.status).toBe(200);
    expect(loserProfileRes.body.email).toBe(loserOriginalEmail);
    expect(loserProfileRes.body.pendingEmailChange).toBeNull();
  });

  it("rolls back completely if an injected failure occurs mid-completion and preserves prior booking contact snapshots on commit", async () => {
    const prevSeed = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seedCatalog(db);
      await seedVenues(db);
    } finally {
      if (prevSeed === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prevSeed;
    }

    const user = await createCustomer();
    const oldEmail = user.email;
    const newEmail = `rollback-${randomUUID()}@example.test`;
    const session = await loginCustomer(oldEmail);

    const bookingId = randomUUID();
    await db("bookings").insert({
      id: bookingId,
      booking_code: `BK-${randomUUID().slice(0, 12)}`,
      showtime_id: DEMO_SHOWTIME_IDS[12],
      user_id: user.id,
      contact_name: user.full_name,
      contact_email: oldEmail,
      contact_phone: user.phone,
      status: "confirmed",
      is_locked: true,
      locked_at: new Date(),
      ticket_total_vnd: 90000,
      concession_total_vnd: 0,
      total_amount_vnd: 90000,
      confirming_payment_id: randomUUID(),
      confirmed_at: new Date(),
    });

    try {
      expect(
        (
          await request(app)
            .post("/api/v1/account/email-changes")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ newEmail, currentPassword: PASSWORD })
        ).status,
      ).toBe(202);
      const proofs = await readLatestConfirmationProofs(user.id);

      expect(
        (
          await request(app)
            .post("/api/v1/account/email-changes/confirm")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ proof: proofs.current })
        ).status,
      ).toBe(200);

      // Inject failure right after updating users.email & revoking sessions, before transaction commit
      const faultyService = createAccountService({
        db,
        config,
        onBeforeCommitEmailChange: async () => {
          throw new Error("INJECTED_MID_COMMIT_FAILURE");
        },
      });
      await expect(
        faultyService.confirmEmailChange({
          userId: user.id,
          sessionVersion: 1,
          proof: /** @type {string} */ (proofs.proposed),
          requestId: "req-fault",
        }),
      ).rejects.toThrow("INJECTED_MID_COMMIT_FAILURE");

      // Entire transaction MUST have rolled back cleanly
      const unchangedUser = await db("users").where({ id: user.id }).first();
      expect(unchangedUser.email).toBe(oldEmail);
      expect(unchangedUser.session_version).toBe(1);
      const stillPending = await db("email_change_requests")
        .where({ user_id: user.id, status: "pending" })
        .first();
      expect(stillPending).toBeTruthy();
      expect(stillPending.proposed_email).toBe(newEmail);
      const activeRefresh = await db("refresh_tokens")
        .where({ user_id: user.id })
        .whereNull("revoked_at");
      expect(activeRefresh.length).toBeGreaterThan(0);
      const prematureNotices = await db("core_outbox_events").where({
        aggregate_id: user.id,
        event_type: S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE,
      });
      expect(prematureNotices).toHaveLength(0);

      // Now retry second confirmation cleanly -> succeeds and leaves prior booking contact_email intact
      const okConfirm = await request(app)
        .post("/api/v1/account/email-changes/confirm")
        .set("Authorization", `Bearer ${session.accessToken}`)
        .send({ proof: proofs.proposed });
      expect(okConfirm.status).toBe(200);
      expect(okConfirm.body.status).toBe("completed");

      const bookingSnapshot = await db("bookings")
        .where({ id: bookingId })
        .first("contact_email");
      expect(bookingSnapshot.contact_email).toBe(oldEmail);
    } finally {
      await db("bookings").where({ id: bookingId }).delete();
    }
  });

  it("revokes and scrubs pending email-change requests issued under an older session_version", async () => {
    const user = await createCustomer();
    const session = await loginCustomer(user.email);

    expect(
      (
        await request(app)
          .post("/api/v1/account/email-changes")
          .set("Authorization", `Bearer ${session.accessToken}`)
          .send({
            newEmail: `stale-sv-${randomUUID()}@example.test`,
            currentPassword: PASSWORD,
          })
      ).status,
    ).toBe(202);
    const proofs = await readLatestConfirmationProofs(user.id);

    // Simulate another credential event incrementing session_version, then signing in freshly
    await db("users").where({ id: user.id }).update({ session_version: 2 });
    const freshSession = await loginCustomer(user.email);

    const staleRes = await request(app)
      .post("/api/v1/account/email-changes/confirm")
      .set("Authorization", `Bearer ${freshSession.accessToken}`)
      .send({ proof: proofs.current });
    expect(staleRes.status).toBe(422);
    expect(staleRes.body.code).toBe(ERROR_CODES.AUTH_VERIFICATION_INVALID);

    const revokedReq = await db("email_change_requests")
      .where({ user_id: user.id })
      .first();
    expect(revokedReq.status).toBe("revoked");
    expect(revokedReq.proposed_email).toBeNull();
    expect(revokedReq.current_proof_hash).toBeNull();
  });
});
