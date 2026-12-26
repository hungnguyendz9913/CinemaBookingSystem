import { randomUUID } from "node:crypto";
import knex from "knex";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { createLogger } from "../../src/config/logger.js";
import { seed as seedUsers } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { createProofCleanupWorker } from "../../src/workers/proof-cleanup-worker.js";
import { rollBackThrough } from "./helpers/rollback-migrations.js";

const MIGRATION_NAME = "202612260002_create_oauth_tables.js";

describe("Core DB migration: oauth_identities, oauth_flows, constraints & cleanup (EXT-04)", () => {
  const schema = `core_oauth_mig_${randomUUID().replaceAll("-", "")}`;
  /** @type {import("knex").Knex} */
  let db;
  let customerId;
  let secondUserId;

  beforeAll(async () => {
    db = knex({
      ...createKnexConfig(process.env.CORE_DATABASE_URL),
      searchPath: [schema, "public"],
    });
    await db.schema.createSchema(schema);
    await db.migrate.latest();
    const prev = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seedUsers(db);
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }
    const customer = await db("users")
      .where({ email: "customer@cinema.local" })
      .first("id");
    customerId = customer.id;

    const [second] = await db("users")
      .insert({
        email: "second.oauth.mig@cinema.local",
        full_name: "Second Customer",
        role_code: "customer",
        email_verified_at: new Date(),
      })
      .returning(["id"]);
    secondUserId = second.id;
  });

  beforeEach(async () => {
    if (await db.schema.withSchema(schema).hasTable("oauth_flows")) {
      await db("oauth_flows").del();
    }
    if (await db.schema.withSchema(schema).hasTable("oauth_identities")) {
      await db("oauth_identities").del();
    }
  });

  afterAll(async () => {
    if (db) {
      await db.schema.dropSchemaIfExists(schema, true);
      await db.destroy();
    }
  });

  it("creates oauth_identities and oauth_flows matching doc/database-design.md §2.2 exactly", async () => {
    expect(
      await db.schema.withSchema(schema).hasTable("oauth_identities"),
    ).toBe(true);
    expect(await db.schema.withSchema(schema).hasTable("oauth_flows")).toBe(
      true,
    );

    const identityCols = await db("information_schema.columns")
      .select("column_name")
      .where({ table_schema: schema, table_name: "oauth_identities" });
    expect(identityCols.map((c) => c.column_name).sort()).toEqual([
      "created_at",
      "id",
      "provider",
      "provider_subject",
      "user_id",
      "verified_email",
    ]);

    const flowCols = await db("information_schema.columns")
      .select("column_name")
      .where({ table_schema: schema, table_name: "oauth_flows" });
    expect(flowCols.map((c) => c.column_name).sort()).toEqual([
      "browser_binding_hash",
      "consumed_at",
      "created_at",
      "expires_at",
      "id",
      "nonce_hash",
      "pkce_verifier_ciphertext",
      "purpose",
      "refresh_family_id",
      "session_version",
      "state_hash",
      "target_user_id",
    ]);

    const indexes = await db("pg_indexes")
      .where({ schemaname: schema, tablename: "oauth_flows" })
      .select("indexname");
    expect(indexes.map((r) => r.indexname)).toEqual(
      expect.arrayContaining(["idx_oauth_flows_expires_at"]),
    );
  });

  it("enforces oauth_identities provider check, unique constraints, and ON DELETE CASCADE", async () => {
    await expect(
      db("oauth_identities").insert({
        user_id: customerId,
        provider: "github",
        provider_subject: "sub-invalid-provider",
        verified_email: "customer@cinema.local",
      }),
    ).rejects.toThrow(/chk_oauth_identities_provider/);

    await db("oauth_identities").insert({
      user_id: customerId,
      provider: "google",
      provider_subject: "google-sub-001",
      verified_email: "customer@cinema.local",
    });

    await expect(
      db("oauth_identities").insert({
        user_id: secondUserId,
        provider: "google",
        provider_subject: "google-sub-001",
        verified_email: "second.oauth.mig@cinema.local",
      }),
    ).rejects.toThrow(/uq_oauth_provider_sub/);

    await expect(
      db("oauth_identities").insert({
        user_id: customerId,
        provider: "google",
        provider_subject: "google-sub-002",
        verified_email: "customer@cinema.local",
      }),
    ).rejects.toThrow(/uq_oauth_user_provider/);

    const [ephemeralUser] = await db("users")
      .insert({
        email: "cascade.identity@cinema.local",
        full_name: "Cascade User",
        role_code: "customer",
        email_verified_at: new Date(),
      })
      .returning(["id"]);

    await db("oauth_identities").insert({
      user_id: ephemeralUser.id,
      provider: "google",
      provider_subject: "google-sub-cascade",
      verified_email: "cascade.identity@cinema.local",
    });
    await db("users").where({ id: ephemeralUser.id }).del();

    const remaining = await db("oauth_identities").where({
      provider_subject: "google-sub-cascade",
    });
    expect(remaining).toHaveLength(0);
  });

  it("enforces oauth_flows unique state_hash, purpose checks, link binding checks, and ON DELETE CASCADE", async () => {
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const cipher = Buffer.from("encrypted-pkce-bytes");

    await expect(
      db("oauth_flows").insert({
        state_hash: "s".repeat(64),
        browser_binding_hash: "b".repeat(64),
        nonce_hash: "n".repeat(64),
        pkce_verifier_ciphertext: cipher,
        purpose: "register",
        expires_at: expiresAt,
      }),
    ).rejects.toThrow(/chk_oauth_flows_purpose/);

    await expect(
      db("oauth_flows").insert({
        state_hash: "a".repeat(64),
        browser_binding_hash: "b".repeat(64),
        nonce_hash: "n".repeat(64),
        pkce_verifier_ciphertext: cipher,
        purpose: "sign_in",
        target_user_id: customerId,
        expires_at: expiresAt,
      }),
    ).rejects.toThrow(/chk_oauth_flows_purpose_binding/);

    await expect(
      db("oauth_flows").insert({
        state_hash: "c".repeat(64),
        browser_binding_hash: "b".repeat(64),
        nonce_hash: "n".repeat(64),
        pkce_verifier_ciphertext: cipher,
        purpose: "link",
        target_user_id: customerId,
        refresh_family_id: null,
        session_version: 1,
        expires_at: expiresAt,
      }),
    ).rejects.toThrow(/chk_oauth_flows_purpose_binding/);

    await db("oauth_flows").insert({
      state_hash: "d".repeat(64),
      browser_binding_hash: "b".repeat(64),
      nonce_hash: "n".repeat(64),
      pkce_verifier_ciphertext: cipher,
      purpose: "sign_in",
      expires_at: expiresAt,
    });

    await expect(
      db("oauth_flows").insert({
        state_hash: "d".repeat(64),
        browser_binding_hash: "e".repeat(64),
        nonce_hash: "f".repeat(64),
        pkce_verifier_ciphertext: cipher,
        purpose: "sign_in",
        expires_at: expiresAt,
      }),
    ).rejects.toThrow(/uq_oauth_flows_state_hash/);

    const [ephemeralUser] = await db("users")
      .insert({
        email: "cascade.flow@cinema.local",
        full_name: "Cascade Flow User",
        role_code: "customer",
        email_verified_at: new Date(),
      })
      .returning(["id"]);

    await db("oauth_flows").insert({
      state_hash: "e".repeat(64),
      browser_binding_hash: "b".repeat(64),
      nonce_hash: "n".repeat(64),
      pkce_verifier_ciphertext: cipher,
      purpose: "link",
      target_user_id: ephemeralUser.id,
      refresh_family_id: randomUUID(),
      session_version: 1,
      expires_at: expiresAt,
    });

    await db("users").where({ id: ephemeralUser.id }).del();
    const remainingFlows = await db("oauth_flows").where({
      state_hash: "e".repeat(64),
    });
    expect(remainingFlows).toHaveLength(0);
  });

  it("supports clean rollBackThrough and re-apply without disturbing users", async () => {
    try {
      await rollBackThrough(db, MIGRATION_NAME);
      expect(await db.schema.withSchema(schema).hasTable("oauth_flows")).toBe(
        false,
      );
      expect(
        await db.schema.withSchema(schema).hasTable("oauth_identities"),
      ).toBe(false);
      const user = await db("users").where({ id: customerId }).first("id");
      expect(user?.id).toBe(customerId);
    } finally {
      await db.migrate.latest();
    }

    expect(await db.schema.withSchema(schema).hasTable("oauth_flows")).toBe(
      true,
    );
    expect(
      await db.schema.withSchema(schema).hasTable("oauth_identities"),
    ).toBe(true);
  });

  it("scrubs expired pkce_verifier_ciphertext, deletes rows aged > 24h, and preserves live flows via proof-cleanup-worker", async () => {
    const now = Date.now();
    const liveState = "1".repeat(64);
    const recentlyExpiredState = "2".repeat(64);
    const agedExpiredState = "3".repeat(64);
    const agedConsumedState = "4".repeat(64);

    await db("oauth_flows").insert([
      {
        state_hash: liveState,
        browser_binding_hash: "b".repeat(64),
        nonce_hash: "n".repeat(64),
        pkce_verifier_ciphertext: Buffer.from("live-cipher"),
        purpose: "sign_in",
        expires_at: new Date(now + 5 * 60 * 1000),
      },
      {
        state_hash: recentlyExpiredState,
        browser_binding_hash: "b".repeat(64),
        nonce_hash: "n".repeat(64),
        pkce_verifier_ciphertext: Buffer.from("expired-cipher"),
        purpose: "sign_in",
        expires_at: new Date(now - 5 * 60 * 1000),
      },
      {
        state_hash: agedExpiredState,
        browser_binding_hash: "b".repeat(64),
        nonce_hash: "n".repeat(64),
        pkce_verifier_ciphertext: Buffer.from("aged-expired-cipher"),
        purpose: "sign_in",
        expires_at: new Date(now - 25 * 60 * 60 * 1000),
      },
      {
        state_hash: agedConsumedState,
        browser_binding_hash: "b".repeat(64),
        nonce_hash: "n".repeat(64),
        pkce_verifier_ciphertext: null,
        purpose: "sign_in",
        expires_at: new Date(now - 24.5 * 60 * 60 * 1000),
        consumed_at: new Date(now - 25 * 60 * 60 * 1000),
      },
    ]);

    const worker = createProofCleanupWorker({
      db,
      logger: createLogger({ level: "silent" }),
    });
    const summary = /** @type {any} */ (await worker.runOnce());
    expect(summary.scrubbedOauthFlows).toBeGreaterThanOrEqual(1);
    expect(summary.deletedOauthFlows).toBe(2);

    const remaining = await db("oauth_flows")
      .select("state_hash", "pkce_verifier_ciphertext")
      .orderBy("state_hash");
    expect(remaining).toHaveLength(2);
    expect(remaining[0].state_hash).toBe(liveState);
    expect(Buffer.from(remaining[0].pkce_verifier_ciphertext).toString()).toBe(
      "live-cipher",
    );
    expect(remaining[1].state_hash).toBe(recentlyExpiredState);
    expect(remaining[1].pkce_verifier_ciphertext).toBeNull();
  });
});
