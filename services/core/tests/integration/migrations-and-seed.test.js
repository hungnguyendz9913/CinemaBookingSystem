import knex from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { DEMO_CLUSTERS, seed } from "../../src/db/seeds/01_roles_and_demo_users.js";

describe("Core DB migrations, seed idempotency & schema constraints", () => {
  /** @type {import("knex").Knex} */
  let db;

  beforeAll(async () => {
    db = knex(createKnexConfig(process.env.CORE_DATABASE_URL));
    await db.migrate.latest();
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("enforces PostgreSQL statement_timeout = 5s on pooled connections", async () => {
    const result = await db.raw("SHOW statement_timeout");
    expect(result.rows[0].statement_timeout).toBe("5s");
  });

  it("creates all required auth, cluster, and outbox tables with exact cinema_clusters columns", async () => {
    const tables = await db("information_schema.tables")
      .select("table_name")
      .where({ table_schema: "public" });
    const names = tables.map((r) => r.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        "roles",
        "cinema_clusters",
        "users",
        "account_tokens",
        "refresh_tokens",
        "core_outbox_events",
      ]),
    );

    const clusterCols = await db("information_schema.columns")
      .select("column_name")
      .where({ table_schema: "public", table_name: "cinema_clusters" });
    expect(clusterCols.map((c) => c.column_name).sort()).toEqual([
      "created_at",
      "id",
      "is_active",
      "location",
      "name",
      "updated_at",
    ]);
  });

  it("runs seed twice consecutively with DEMO_SEED_ENABLED=true without duplicates", async () => {
    const prev = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seed(db);
      await seed(db);

      const roles = await db("roles").select("code").orderBy("code");
      expect(roles.map((r) => r.code)).toEqual([
        "admin",
        "customer",
        "manager",
        "staff",
      ]);

      const clusters = await db("cinema_clusters").select("id");
      expect(clusters).toHaveLength(2);

      const users = await db("users")
        .whereIn("email", [
          "customer@cinema.local",
          "staff.q1@cinema.local",
          "manager.q1@cinema.local",
          "admin@cinema.local",
        ])
        .select("email", "role_code", "cinema_cluster_id");
      expect(users).toHaveLength(4);
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }
  });

  it("enforces CHECK and FK constraints on users, account_tokens, and core_outbox_events", async () => {
    // staff with NULL cinema_cluster_id -> chk_users_cluster_scope
    await expect(
      db("users").insert({
        email: "bad.staff@cinema.local",
        full_name: "Bad Staff",
        role_code: "staff",
        cinema_cluster_id: null,
      }),
    ).rejects.toThrow(/chk_users_cluster_scope/);

    // customer with non-null cinema_cluster_id -> chk_users_cluster_scope
    await expect(
      db("users").insert({
        email: "bad.customer@cinema.local",
        full_name: "Bad Customer",
        role_code: "customer",
        cinema_cluster_id: DEMO_CLUSTERS[0].id,
      }),
    ).rejects.toThrow(/chk_users_cluster_scope/);

    // verified staff without password_hash -> chk_users_ops_password
    await expect(
      db("users").insert({
        email: "nopass.staff@cinema.local",
        full_name: "No Pass Staff",
        role_code: "staff",
        cinema_cluster_id: DEMO_CLUSTERS[0].id,
        email_verified_at: new Date(),
        password_hash: null,
      }),
    ).rejects.toThrow(/chk_users_ops_password/);

    // invalid role FK
    await expect(
      db("users").insert({
        email: "bad.role@cinema.local",
        full_name: "Bad Role",
        role_code: "superadmin",
      }),
    ).rejects.toThrow(/foreign key|chk_users_cluster_scope/);

    // password_reset token missing issued_session_version
    const [customer] = await db("users")
      .where({ email: "customer@cinema.local" })
      .select("id");
    await expect(
      db("account_tokens").insert({
        user_id: customer.id,
        token_type: "password_reset",
        token_hash: "reset-hash-missing-version",
        expires_at: new Date(Date.now() + 60_000),
      }),
    ).rejects.toThrow(/chk_account_tokens_reset_binding/);

    // invalid outbox status
    await expect(
      db("core_outbox_events").insert({
        operation_id: "33333333-3333-4333-8333-333333333333",
        target_service: "notification",
        event_type: "email_verification.requested",
        aggregate_id: customer.id,
        payload: {},
        request_id: "req-1",
        status: "unknown_status",
      }),
    ).rejects.toThrow(/chk_core_outbox_status/);
  });
});
