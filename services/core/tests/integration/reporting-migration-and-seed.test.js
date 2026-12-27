import { randomUUID } from "node:crypto";
import knex from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";
import { rollBackThrough } from "./helpers/rollback-migrations.js";
import { cleanupDemoReportingData } from "./helpers/reporting-fixtures.js";
import { seed as seedUsers } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { seed as seedCatalog } from "../../src/db/seeds/02_catalog.js";
import { seed as seedPricing } from "../../src/db/seeds/03_pricing_and_combos.js";

const REPORTING_INDEXES = [
  "idx_bookings_confirmed_showtime_refund",
  "idx_tickets_showtime_net_sales",
  "idx_showtime_seats_showtime_booked",
];

describe("Core reporting migration (202612260003) and demo seed (05_demo_reporting_data)", () => {
  /** @type {import("knex").Knex} */
  let db;

  beforeAll(async () => {
    db = knex(createKnexConfig(process.env.CORE_DATABASE_URL));
    await db.migrate.latest();
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("creates the three partial reporting indexes and supports clean rollback and reapply", async () => {
    const queryIndexes = async () => {
      const rows = await db("pg_indexes")
        .where({ schemaname: "public" })
        .whereIn("indexname", REPORTING_INDEXES)
        .select("indexname")
        .orderBy("indexname");
      return rows.map((row) => row.indexname);
    };

    expect(await queryIndexes()).toEqual([...REPORTING_INDEXES].sort());

    try {
      await rollBackThrough(db, "202612260003_add_reporting_indexes.js");
      expect(await queryIndexes()).toEqual([]);
      // Parent tables must remain intact on index rollback
      expect(await db.schema.hasTable("bookings")).toBe(true);
      expect(await db.schema.hasTable("tickets")).toBe(true);
      expect(await db.schema.hasTable("showtime_seats")).toBe(true);
    } finally {
      await db.migrate.latest();
    }

    expect(await queryIndexes()).toEqual([...REPORTING_INDEXES].sort());
  });

  it("seeds deterministic multi-cluster reporting fixtures idempotently under DEMO_SEED_ENABLED gate", async () => {
    const mod = await import("../../src/db/seeds/05_demo_reporting_data.js");
    const prevSeed = process.env.DEMO_SEED_ENABLED;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "test";

    try {
      process.env.DEMO_SEED_ENABLED = "true";
      await seedUsers(db);
      await seedCatalog(db);
      await seedPricing(db);

      // Clean any prior reporting demo rows before testing disabled gate
      await cleanupDemoReportingData(db);

      // Insert earlier non-demo admin & customer accounts to verify seed never binds to arbitrary earliest users
      const earlyAdminId = randomUUID();
      const earlyCustomerId = randomUUID();
      const earlierTs = new Date("2020-01-01T00:00:00Z");
      await db("users").insert([
        {
          id: earlyAdminId,
          email: `early.admin.${earlyAdminId.slice(0, 8)}@example.test`,
          full_name: "Early Admin",
          password_hash: "x".repeat(60),
          role_code: "admin",
          cinema_cluster_id: null,
          email_verified_at: earlierTs,
          created_at: earlierTs,
        },
        {
          id: earlyCustomerId,
          email: `early.customer.${earlyCustomerId.slice(0, 8)}@example.test`,
          full_name: "Early Customer",
          password_hash: "x".repeat(60),
          role_code: "customer",
          cinema_cluster_id: null,
          email_verified_at: earlierTs,
          created_at: earlierTs,
        },
      ]);

      try {
        process.env.DEMO_SEED_ENABLED = "false";
        await mod.seed(db);
        const disabledShowtimes = await db("showtimes")
          .whereIn("id", mod.DEMO_REPORTING_SHOWTIME_IDS)
          .select("id");
        expect(disabledShowtimes).toHaveLength(0);

        // Run seed twice consecutively -> idempotent with zero duplicates
        process.env.DEMO_SEED_ENABLED = "true";
        await mod.seed(db);
        await mod.seed(db);

        const showtimes = await db("showtimes")
          .whereIn("id", mod.DEMO_REPORTING_SHOWTIME_IDS)
          .select("id", "status", "created_by");
        expect(showtimes).toHaveLength(mod.DEMO_REPORTING_SHOWTIME_IDS.length);
        expect(showtimes.some((s) => s.status === "completed")).toBe(true);
        expect(showtimes.some((s) => s.status === "started")).toBe(true);
        expect(showtimes.some((s) => s.status === "draft")).toBe(true);
        // Must bind strictly to canonical demo Admin (aaaa4444-...), never earlyAdminId
        expect(
          showtimes.every(
            (s) => s.created_by === "aaaa4444-4444-4444-8444-444444444444",
          ),
        ).toBe(true);

        const bookings = await db("bookings")
          .whereIn("id", mod.DEMO_REPORTING_BOOKING_IDS)
          .select(
            "id",
            "user_id",
            "checkout_token_hash",
            "status",
            "refund_status",
            "cancelled_by_user_id",
            "total_amount_vnd",
          );
        expect(bookings).toHaveLength(mod.DEMO_REPORTING_BOOKING_IDS.length);
        // Seeded reporting bookings stay guest-owned (user_id = null) so Customer history (#37) is never polluted
        expect(bookings.every((b) => b.user_id === null)).toBe(true);
        expect(
          bookings.filter((b) => b.cancelled_by_user_id !== null).every(
            (b) =>
              b.cancelled_by_user_id === "aaaa4444-4444-4444-8444-444444444444",
          ),
        ).toBe(true);
        const demoTickets = await db("tickets").whereIn("booking_id", mod.DEMO_REPORTING_BOOKING_IDS);
        expect(demoTickets.length).toBeGreaterThan(0);
        expect(demoTickets.some((ticket) => ticket.status === "checked_in")).toBe(false);
        for (const booking of bookings) {
          expect(booking.checkout_token_hash).toMatch(/^[a-f0-9]{64}$/);
        }
        expect(bookings.some((b) => b.status === "confirmed")).toBe(true);
        expect(
          bookings.some(
            (b) => b.status === "cancelled" && b.refund_status === "completed",
          ),
        ).toBe(true);
        expect(
          bookings.some(
            (b) => b.status === "cancelled" && b.refund_status === "required",
          ),
        ).toBe(true);
        expect(bookings.some((b) => b.status === "expired")).toBe(true);

        // Preserve operator edits to seeded demo records across reruns (`onConflict().ignore()`)
        const editedRoomId = mod.DEMO_REPORTING_ROOM_IDS[0];
        await db("screening_rooms")
          .where({ id: editedRoomId })
          .update({ name: "Phòng Báo Cáo Q1 Đã Chỉnh" });

        await mod.seed(db);

        const editedRoom = await db("screening_rooms")
          .where({ id: editedRoomId })
          .first("name");
        expect(editedRoom?.name).toBe("Phòng Báo Cáo Q1 Đã Chỉnh");
      } finally {
        await cleanupDemoReportingData(db);
        await db("users").whereIn("id", [earlyAdminId, earlyCustomerId]).del();
      }
    } finally {
      if (prevSeed === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prevSeed;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
