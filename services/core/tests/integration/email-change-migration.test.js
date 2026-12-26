import { randomUUID } from "node:crypto";
import knex from "knex";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { seed as seedUsers } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { seed as seedCatalog } from "../../src/db/seeds/02_catalog.js";
import { seed as seedVenues } from "../../src/db/seeds/03_venue_and_showtimes.js";
import {
  DEMO_CUSTOMER_BOOKINGS,
  seed as seedCustomerBookings,
} from "../../src/db/seeds/04_demo_customer_bookings.js";
import { rollBackThrough } from "./helpers/rollback-migrations.js";

const MIGRATION_NAME = "202612250002_create_email_change_requests.js";

describe("Core DB migration: email_change_requests, refresh reason, and booking history indexes", () => {
  const schema = `core_ec_mig_${randomUUID().replaceAll("-", "")}`;
  /** @type {import("knex").Knex} */
  let db;
  let customerId;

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
      await seedCatalog(db);
      await seedVenues(db);
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }
    const customer = await db("users")
      .where({ email: "customer@cinema.local" })
      .first("id");
    customerId = customer.id;
  });

  beforeEach(async () => {
    await db.raw("DELETE FROM email_change_requests WHERE user_id = ?", [
      customerId,
    ]);
  });

  afterAll(async () => {
    if (db) {
      await db.schema.dropSchemaIfExists(schema, true);
      await db.destroy();
    }
  });

  it("creates email_change_requests table with required constraints and indexes", async () => {
    const hasTable = await db.schema
      .withSchema(schema)
      .hasTable("email_change_requests");
    expect(hasTable).toBe(true);

    const indexes = await db("pg_indexes")
      .where({ schemaname: schema })
      .whereIn("tablename", ["email_change_requests", "bookings"])
      .select("indexname");
    const names = indexes.map((r) => r.indexname);
    expect(names).toEqual(
      expect.arrayContaining([
        "uq_email_change_open_user",
        "uq_email_change_current_proof",
        "uq_email_change_proposed_proof",
        "idx_email_change_user_created",
        "idx_email_change_closed",
        "idx_email_change_pending_expiry",
        "idx_bookings_user_created",
        "idx_bookings_user_status",
      ]),
    );
  });

  it("enforces one open pending request per user, distinct proof hashes, and scrubbing on closed rows", async () => {
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await db("email_change_requests").insert({
      user_id: customerId,
      proposed_email: "first.new@example.test",
      issued_session_version: 1,
      current_proof_hash: "a".repeat(64),
      proposed_proof_hash: "b".repeat(64),
      status: "pending",
      expires_at: expiresAt,
    });

    // Second open pending row for the same user must fail partial unique index
    await expect(
      db("email_change_requests").insert({
        user_id: customerId,
        proposed_email: "second.new@example.test",
        issued_session_version: 1,
        current_proof_hash: "c".repeat(64),
        proposed_proof_hash: "d".repeat(64),
        status: "pending",
        expires_at: expiresAt,
      }),
    ).rejects.toThrow(/uq_email_change_open_user/);

    // Closed row with unscrubbed email/hashes must fail chk_email_change_pending_fields
    await expect(
      db("email_change_requests").insert({
        user_id: customerId,
        proposed_email: "unscrubbed@example.test",
        issued_session_version: 1,
        current_proof_hash: null,
        proposed_proof_hash: null,
        status: "expired",
        expires_at: expiresAt,
        closed_at: new Date(),
      }),
    ).rejects.toThrow(/chk_email_change_pending_fields/);

    // Completed row missing one mailbox confirmation must fail chk_email_change_completed_confirmations
    await expect(
      db("email_change_requests").insert({
        user_id: customerId,
        proposed_email: null,
        issued_session_version: 1,
        current_proof_hash: null,
        proposed_proof_hash: null,
        current_confirmed_at: new Date(),
        proposed_confirmed_at: null,
        status: "completed",
        expires_at: expiresAt,
        closed_at: new Date(),
      }),
    ).rejects.toThrow(/chk_email_change_completed_confirmations/);

    // Properly scrubbed closed row succeeds alongside the open pending row
    await db("email_change_requests").insert({
      user_id: customerId,
      proposed_email: null,
      issued_session_version: 1,
      current_proof_hash: null,
      proposed_proof_hash: null,
      status: "replaced",
      expires_at: expiresAt,
      closed_at: new Date(),
    });
  });

  it("preserves revoked sessions and the original reason constraint across rollback and reapply", async () => {
    const tokenId = randomUUID();
    await db("refresh_tokens").insert({
      id: tokenId,
      user_id: customerId,
      family_id: randomUUID(),
      token_hash: `email-change-reason-${randomUUID()}`,
      expires_at: new Date(Date.now() + 3600_000),
      revoked_at: new Date(),
      revoked_reason: null,
    });

    const retained = await db("refresh_tokens").where({ id: tokenId }).first();
    await expect(
      db("refresh_tokens")
        .where({ id: tokenId })
        .update({ revoked_reason: "email_change" }),
    ).rejects.toMatchObject({ code: "23514" });
    await db("email_change_requests").where({ user_id: customerId }).delete();

    await rollBackThrough(db, MIGRATION_NAME);
    expect(
      await db.schema.withSchema(schema).hasTable("email_change_requests"),
    ).toBe(false);
    // Existing users table remains intact
    const survivingUser = await db("users")
      .where({ id: customerId })
      .first("id");
    expect(survivingUser?.id).toBe(customerId);
    expect(await db("refresh_tokens").where({ id: tokenId }).first()).toEqual(
      retained,
    );
    expect(await db.schema.withSchema(schema).hasTable("tickets")).toBe(true);

    await db.migrate.latest();
    expect(await db("refresh_tokens").where({ id: tokenId }).first()).toEqual(
      retained,
    );
    expect(
      await db.schema.withSchema(schema).hasTable("email_change_requests"),
    ).toBe(true);
  });

  it("scrubs abandoned requests and prunes terminal metadata only after 24 hours", async () => {
    const now = Date.now();
    const row = {
      user_id: customerId,
      issued_session_version: 1,
      proposed_email: "old@example.test",
      current_proof_hash: "a",
      proposed_proof_hash: "b",
      created_at: new Date(now - 3600000),
      expires_at: new Date(now - 1800000),
    };
    await db("email_change_requests").insert(row);
    const { cleanupEmailChanges } =
      await import("../../src/workers/email-change-cleanup.js");
    await cleanupEmailChanges(db);
    const expired = await db("email_change_requests")
      .where({ user_id: customerId })
      .first();
    expect(expired).toMatchObject({
      status: "expired",
      proposed_email: null,
      current_proof_hash: null,
      proposed_proof_hash: null,
    });
    await db("email_change_requests")
      .where({ id: expired.id })
      .update({
        created_at: new Date(now - 27 * 3600000),
        expires_at: new Date(now - 26 * 3600000),
        closed_at: new Date(now - 25 * 3600000),
      });
    await db("email_change_requests").insert({
      ...row,
      created_at: new Date(now),
      expires_at: new Date(now + 1800000),
    });
    await cleanupEmailChanges(db);
    expect(
      await db("email_change_requests")
        .where({ user_id: customerId })
        .select("status"),
    ).toEqual([{ status: "pending" }]);
  });

  it("runs 04_demo_customer_bookings seed idempotently without duplicating rows or overwriting edits", async () => {
    const prev = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seedCustomerBookings(db);
      await seedCustomerBookings(db);

      const seededIds = DEMO_CUSTOMER_BOOKINGS.map((b) => b.id);
      const rows = await db("bookings")
        .whereIn("id", seededIds)
        .select("id", "status", "user_id", "total_amount_vnd");
      expect(rows).toHaveLength(DEMO_CUSTOMER_BOOKINGS.length);
      for (const row of rows) {
        expect(row.user_id).toBe(customerId);
      }

      // BR-95 reads the confirming attempt, including for pre-existing demo bookings.
      const cancelledSpec = DEMO_CUSTOMER_BOOKINGS[1];
      const readAttempts = () =>
        db("booking_payments").where({ booking_id: cancelledSpec.id });
      const [attempt] = await readAttempts();
      expect(attempt).toMatchObject({
        payment_id: cancelledSpec.confirmingPaymentId,
        compensation_status: "completed",
        attempt_status: "succeeded",
      });
      expect(Number(attempt.collected_amount_vnd)).toBe(
        cancelledSpec.totalAmountVnd,
      );
      await readAttempts().del();
      await seedCustomerBookings(db);
      await seedCustomerBookings(db);
      expect(await readAttempts()).toHaveLength(1);

      // Edit a demo booking contact snapshot and verify rerun preserves it
      await db("bookings")
        .where({ id: seededIds[0] })
        .update({ contact_name: "Edited Snapshot Name" });
      await seedCustomerBookings(db);
      const updated = await db("bookings")
        .where({ id: seededIds[0] })
        .first("contact_name");
      expect(updated.contact_name).toBe("Edited Snapshot Name");

      // An existing #43 installation can contain issued tickets before #37 is applied.
      const booking = DEMO_CUSTOMER_BOOKINGS[0];
      const readTickets = () =>
        db("tickets").whereIn("booking_id", seededIds).orderBy("booking_id");
      const tickets = await readTickets();
      expect(tickets).toHaveLength(2);
      for (const [i, spec] of DEMO_CUSTOMER_BOOKINGS.entries()) {
        const source = await db("bookings").where({ id: spec.id }).first();
        expect(tickets[i]).toMatchObject({
          booking_id: spec.id,
          showtime_id: spec.showtimeId,
          seat_selection_id: spec.selectionId,
          status: i === 0 ? "valid" : "cancelled",
          issued_at: source.confirmed_at,
          cancelled_at: source.cancelled_at,
        });
        expect(tickets[i].qr_token).toBeTruthy();
      }
      const [ticket, cancelled] = tickets;
      expect(ticket.qr_token).not.toBe(cancelled.qr_token);
      await db("tickets").where({ id: cancelled.id }).del();
      await seedCustomerBookings(db);
      const restored = await readTickets();
      expect(restored[0]).toEqual(ticket);
      expect(restored[1]).toMatchObject({
        status: "cancelled",
        seat_selection_id: cancelled.seat_selection_id,
      });
      await seedCustomerBookings(db);
      expect(await readTickets()).toEqual(restored);
      await db.migrate.down({ name: MIGRATION_NAME });
      expect(await db("tickets").where({ id: ticket.id }).first()).toEqual(
        ticket,
      );
      await db.migrate.latest();
      expect(await db("tickets").where({ id: ticket.id }).first()).toEqual(
        ticket,
      );
      expect(
        (await db("bookings").where({ id: booking.id }).first()).contact_name,
      ).toBe("Edited Snapshot Name");
    } finally {
      if (prev === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prev;
    }
  });
});
