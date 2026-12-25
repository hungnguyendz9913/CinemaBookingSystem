import { generateKeyPairSync, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { seed } from "../../src/db/seeds/01_roles_and_demo_users.js";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

describe("Core Admin Users API integration (ADM-25, ADM-26)", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminToken;
  let customerToken;
  let staffToken;
  let managerToken;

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
      RATE_LIMIT_REGISTER_IP_MAX: "50",
      RATE_LIMIT_VERIFY_IP_MAX: "50",
      OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
      S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
      NOTIFICATION_SERVICE_URL: "http://notification:4002",
      NOTIFICATION_S2S_API_KEY: "4".repeat(32),
      CLOUDINARY_CLOUD_NAME: "cinema-test",
    });

    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seed(db);

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const users = await db("users")
      .whereIn("email", [
        "admin@cinema.local",
        "customer@cinema.local",
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
      ])
      .select("id", "role_code", "cinema_cluster_id", "session_version");

    const byRole = Object.fromEntries(users.map((u) => [u.role_code, u]));
    adminToken = await signAccessToken({ user: byRole.admin, config });
    customerToken = await signAccessToken({ user: byRole.customer, config });
    staffToken = await signAccessToken({ user: byRole.staff, config });
    managerToken = await signAccessToken({ user: byRole.manager, config });
  });

  it("filters and pages private user summaries with a safe field allowlist", async () => {
    const response = await request(app)
      .get("/api/v1/admin/users")
      .query({ q: "STAFF.Q1", role: "staff", status: "active", pageSize: 1 })
      .set("Authorization", `Bearer ${adminToken}`);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      page: 1,
      pageSize: 1,
      totalItems: 1,
    });
    expect(response.body.items).toHaveLength(1);
    const user = response.body.items[0];
    expect(user.email).toBe("staff.q1@cinema.local");
    expect(Object.keys(user).sort()).toEqual([
      "cinemaClusterId",
      "email",
      "emailVerified",
      "fullName",
      "id",
      "invitation",
      "role",
      "status",
    ]);
    const detail = await request(app)
      .get(`/api/v1/admin/users/${user.id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toEqual(user);
  });

  it("denies Guests, Customers, Staff and Managers before validation", async () => {
    const path = "/api/v1/admin/users?role=guest";
    expect((await request(app).get(path)).status).toBe(401);
    for (const token of [customerToken, staffToken, managerToken]) {
      const response = await request(app)
        .get(path)
        .set("Authorization", `Bearer ${token}`);
      expect(response.status).toBe(403);
      expect(response.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
    }
  });

  it("returns an empty page, invalid-input error and missing-detail error", async () => {
    const authorization = `Bearer ${adminToken}`;
    const list = await request(app)
      .get("/api/v1/admin/users?q=nonexistent-issue39")
      .set("Authorization", authorization);
    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
    });
    const invalid = await request(app)
      .get("/api/v1/admin/users?sort=email")
      .set("Authorization", authorization);
    expect(invalid.status).toBe(422);
    const missing = await request(app)
      .get("/api/v1/admin/users/99999999-9999-4999-8999-999999999999")
      .set("Authorization", authorization);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
  });

  const accounts = [];
  afterAll(async () => {
    if (accounts.length) {
      await db("core_outbox_events").whereIn("aggregate_id", accounts).delete();
      await db("users").whereIn("id", accounts).delete();
    }
    await db?.destroy();
  });

  function write(method, path, body, key = randomUUID()) {
    const command = request(app)[method](path);
    return command
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", key)
      .send(body);
  }

  async function invite(role = "staff") {
    const cluster = await db("cinema_clusters")
      .where({ is_active: true })
      .first();
    const input = {
      fullName: "Nhân viên thử nghiệm",
      email: `issue39-${randomUUID()}@example.test`,
      role,
      cinemaClusterId: cluster.id,
    };
    const key = randomUUID();
    const response = await write(
      "post",
      "/api/v1/admin/users/invitations",
      input,
      key,
    );
    expect(response.status).toBe(201);
    accounts.push(response.body.id);
    return { input, response, key, id: response.body.id };
  }

  async function proofFor(id) {
    const job = await db("core_outbox_events")
      .where({ aggregate_id: id, status: "pending" })
      .first();
    const secret = decryptOutboxSecret(
      job.payload.encrypted,
      parseEncryptionKey(config.OUTBOX_ENCRYPTION_KEY),
      `${job.event_type}:${job.operation_id}`,
    );
    expect(job.event_type).toBe("operational_invitation.requested");
    return new URLSearchParams(
      new URL(secret.data.activationUrl).hash.slice(1),
    ).get("token");
  }

  function activate(token) {
    return request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token, password: "test-invite-pass" });
  }

  it("invites once, rejects conflicting keys and duplicate normalized email", async () => {
    const { input, response, key, id } = await invite();
    expect(response.body).toMatchObject({
      role: "staff",
      status: "pending",
      invitation: { status: "pending" },
    });
    expect(response.headers.location).toBe(`/api/v1/admin/users/${id}`);
    const replay = await write(
      "post",
      "/api/v1/admin/users/invitations",
      input,
      key,
    );
    expect(replay.body).toEqual(response.body);
    expect(
      (
        await write(
          "post",
          "/api/v1/admin/users/invitations",
          { ...input, role: "manager" },
          key,
        )
      ).body.code,
    ).toBe(ERROR_CODES.IDEMPOTENCY_CONFLICT);
    expect(
      (
        await write("post", "/api/v1/admin/users/invitations", {
          ...input,
          email: input.email.toUpperCase(),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await write("post", "/api/v1/admin/users/invitations", {
          ...input,
          role: "admin",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await write("post", "/api/v1/admin/users/invitations", {
          ...input,
          cinemaClusterId: randomUUID(),
        })
      ).status,
    ).toBe(422);
    expect(await db("account_tokens").where({ user_id: id })).toHaveLength(1);
  });

  it("resends within budget, supersedes the old proof and activates the current Manager scope", async () => {
    const { id, input } = await invite("manager");
    const old = await proofFor(id);
    const path = `/api/v1/admin/users/${id}/invitations/resend`;
    const limited = await write("post", path, {});
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    await db("account_tokens")
      .where({ user_id: id })
      .update({
        created_at: db.raw("clock_timestamp() - interval '61 seconds'"),
      });
    const key = randomUUID();
    const sent = await write("post", path, {}, key);
    expect(sent.status).toBe(202);
    expect((await write("post", path, {}, key)).body).toEqual(sent.body);
    expect((await activate(old)).body.code).toBe(
      ERROR_CODES.AUTH_VERIFICATION_INVALID,
    );
    const token = await proofFor(id);
    const result = await activate(token);
    expect(result.status).toBe(200);
    expect(result.headers["set-cookie"]).toBeUndefined();
    expect((await activate(token)).status).toBe(400);
    expect((await write("post", path, {})).status).toBe(409);
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: input.email, password: "test-invite-pass" });
    expect(login.body.user).toMatchObject({
      role: "manager",
      cinemaClusterId: input.cinemaClusterId,
    });
  });

  it("changes the pending assignment and replaces its invitation in the same commit", async () => {
    const { id } = await invite();
    const old = await proofFor(id);
    expect(
      (await write("patch", `/api/v1/admin/users/${id}`, { role: "manager" }))
        .status,
    ).toBe(429);
    expect(await proofFor(id)).toBe(old);
    await db("account_tokens")
      .where({ user_id: id })
      .update({
        created_at: db.raw("clock_timestamp() - interval '61 seconds'"),
      });
    const edited = await write("patch", `/api/v1/admin/users/${id}`, {
      role: "manager",
    });
    expect(edited.status).toBe(200);
    expect(edited.body.role).toBe("manager");
    expect((await activate(old)).status).toBe(400);
    expect((await activate(await proofFor(id))).status).toBe(200);
  });

  it("revokes existing access and refresh on security change and preserves state on invalid scope", async () => {
    const { id, input } = await invite("manager");
    expect((await activate(await proofFor(id))).status).toBe(200);
    const login = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: input.email, password: "test-invite-pass" });
    expect(login.status).toBe(200);
    const path = `/api/v1/admin/users/${id}`;
    expect((await write("patch", path, { role: "customer" })).status).toBe(422);
    const changed = await write("patch", path, {
      role: "customer",
      cinemaClusterId: null,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.role).toBe("customer");
    const stale = await request(app)
      .get("/api/v1/admin/users")
      .set("Authorization", `Bearer ${login.body.accessToken}`);
    expect(stale.body.code).toBe(ERROR_CODES.AUTH_SESSION_REVOKED);
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    const refresh = await request(app)
      .post("/api/v1/auth/refresh")
      .set("Origin", "http://localhost:3000")
      .set("Cookie", cookie);
    expect(refresh.status).toBe(401);
    const tokens = await db("refresh_tokens").where({ user_id: id });
    expect(tokens).toHaveLength(1);
    expect(tokens[0].revoked_reason).toBeTruthy();
  });

  it("does not issue a password session while the same account is being locked", async () => {
    const { id, input } = await invite();
    expect((await activate(await proofFor(id))).status).toBe(200);
    const trx = await db.transaction();
    let login;
    try {
      // A non-key row update is compatible with a refresh token's foreign-key check.
      // Session issuance has to acquire its own lock and read the committed state.
      await trx("users")
        .where({ id })
        .update({ is_locked: true, session_version: 2 });
      login = request(app)
        .post("/api/v1/auth/login")
        .send({ email: input.email, password: "test-invite-pass" })
        .then((response) => response);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await trx.commit();
      expect((await login).status).toBe(403);
      expect(await db("refresh_tokens").where({ user_id: id })).toHaveLength(0);
    } finally {
      if (!trx.isCompleted()) await trx.rollback();
      await login;
    }
  });

  it("rejects an archived cluster, prevents Admin self-lock and keeps verified scope on a name edit", async () => {
    const archived = randomUUID();
    await db("cinema_clusters").insert({
      id: archived,
      name: "Issue 39 archived",
      location: "Test",
      is_active: false,
    });
    try {
      const writeInput = {
        fullName: "Nguyễn Nhân Viên",
        email: `issue39-${randomUUID()}@example.test`,
        role: "staff",
        cinemaClusterId: archived,
      };
      expect(
        (await write("post", "/api/v1/admin/users/invitations", writeInput))
          .status,
      ).toBe(422);
    } finally {
      await db("cinema_clusters").where({ id: archived }).delete();
    }
    const admin = await db("users")
      .where({ email: "admin@cinema.local" })
      .first();
    expect(
      (
        await write("patch", `/api/v1/admin/users/${admin.id}`, {
          isLocked: true,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await write("patch", `/api/v1/admin/users/${admin.id}`, {
          fullName: admin.full_name,
        })
      ).status,
    ).toBe(200);
    expect(
      (await db("users").where({ id: admin.id }).first()).session_version,
    ).toBe(admin.session_version);
  });

  it("revokes pending proof on lock and requires a fresh invitation after unlock", async () => {
    const { id } = await invite();
    const token = await proofFor(id);
    const path = `/api/v1/admin/users/${id}`;
    const lock = await write("patch", path, { isLocked: true });
    expect(lock.body).toMatchObject({ status: "locked", invitation: null });
    expect((await write("post", path + "/invitations/resend", {})).status).toBe(
      409,
    );
    expect((await activate(token)).status).toBe(400);
    expect(
      (await write("patch", path, { isLocked: false })).body,
    ).toMatchObject({ status: "pending", invitation: null });
    expect((await activate(token)).status).toBe(400);
  });

  it("handles simultaneous invites for the same email without duplicate accounts or deliveries", async () => {
    const cluster = await db("cinema_clusters")
      .where({ is_active: true })
      .first();
    const input = {
      fullName: "Nguyễn Nhân Viên",
      email: `issue39-${randomUUID()}@example.test`,
      role: "staff",
      cinemaClusterId: cluster.id,
    };
    const all = await Promise.all(
      [1, 2].map(() => write("post", "/api/v1/admin/users/invitations", input)),
    );
    const created = all.find(({ status }) => status === 201);
    if (created) accounts.push(created.body.id);
    expect(all.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(
      await db("core_outbox_events").where({ aggregate_id: created.body.id }),
    ).toHaveLength(1);
  });

  it("keeps an identity query and credentials out of Core request logs", async () => {
    const entries = [];
    const loggedApp = createApp({
      config,
      db,
      logger: createLogger({
        destination: { write: (entry) => entries.push(entry) },
      }),
    });
    const q = "sensitive-issue39@example.test";
    const result = await request(loggedApp)
      .get("/api/v1/admin/users")
      .query({ q })
      .set("Authorization", `Bearer ${adminToken}`);
    expect(result.status).toBe(200);
    expect(entries.join("")).toContain("/api/v1/admin/users");
    expect(entries.join("")).not.toContain("sensitive-issue39");
    expect(entries.join("")).not.toContain(adminToken);
  });

  it("keeps public resend generic and rejects expired proofs and identity-matching passwords", async () => {
    const { id, input } = await invite();
    const token = await proofFor(id);
    const publicResend = await request(app)
      .post("/api/v1/auth/resend-verification")
      .send({ email: input.email });
    expect(publicResend.status).toBe(202);
    expect(await db("account_tokens").where({ user_id: id })).toHaveLength(1);
    const invalidPassword = await request(app)
      .post("/api/v1/auth/verify-email")
      .send({ token, password: input.fullName });
    expect(invalidPassword.status).toBe(422);
    expect(
      (await db("account_tokens").where({ user_id: id }).first()).consumed_at,
    ).toBeNull();
    await db("account_tokens")
      .where({ user_id: id })
      .update({ expires_at: db.raw("clock_timestamp()") });
    expect((await activate(token)).body.code).toBe(
      ERROR_CODES.AUTH_VERIFICATION_INVALID,
    );
    expect(
      (await db("users").where({ id }).first()).email_verified_at,
    ).toBeNull();
  });

  it("serializes activation against resend on the same pending account", async () => {
    const { id } = await invite();
    const token = await proofFor(id);
    await db("account_tokens")
      .where({ user_id: id })
      .update({
        created_at: db.raw("clock_timestamp() - interval '61 seconds'"),
      });
    const [activation, resend] = await Promise.all([
      activate(token),
      write("post", `/api/v1/admin/users/${id}/invitations/resend`, {}),
    ]);
    if (activation.status === 200) {
      expect(resend.status).toBe(409);
      expect(
        (await db("users").where({ id }).first()).email_verified_at,
      ).not.toBeNull();
    } else {
      expect(activation.status).toBe(400);
      expect(resend.status).toBe(202);
      expect((await activate(await proofFor(id))).status).toBe(200);
    }
    expect(
      await db("account_tokens")
        .where({ user_id: id })
        .whereNull("consumed_at")
        .whereNull("revoked_at"),
    ).toHaveLength(0);
  });

  it("serializes concurrent security edits by two Admins and leaves an eligible Admin", async () => {
    const admin = await db("users")
      .where({ email: "admin@cinema.local" })
      .first();
    const [peer] = await db("users")
      .insert({
        email: `issue39-${randomUUID()}@example.test`,
        full_name: "Admin thử nghiệm",
        role_code: "admin",
        email_verified_at: db.fn.now(),
        password_hash: admin.password_hash,
      })
      .returning("*");
    accounts.push(peer.id);
    const peerToken = await signAccessToken({ user: peer, config });
    try {
      const results = await Promise.all([
        write("patch", `/api/v1/admin/users/${peer.id}`, { isLocked: true }),
        request(app)
          .patch(`/api/v1/admin/users/${admin.id}`)
          .set("Authorization", `Bearer ${peerToken}`)
          .set("Idempotency-Key", randomUUID())
          .send({ isLocked: true }),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual([200, 401]);
      expect(
        await db("users")
          .whereIn("id", [admin.id, peer.id])
          .where({ is_locked: false }),
      ).toHaveLength(1);
    } finally {
      await db("users")
        .where({ id: admin.id })
        .update({ is_locked: false, session_version: admin.session_version });
    }
  });
});
