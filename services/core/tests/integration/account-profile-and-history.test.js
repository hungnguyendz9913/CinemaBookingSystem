import { generateKeyPairSync, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import knex from "knex";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey: TEST_S2S_PRIVATE_KEY } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = TEST_S2S_PRIVATE_KEY.export({
  type: "pkcs8",
  format: "der",
}).toString("base64");

function buildTestConfig(overrides = {}) {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000",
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
    OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
    S2S_ED25519_KEY_ID: "core-s2s-test",
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "test-notification-s2s-api-key-1234",
    ...overrides,
  });
}

describe("Core ACC-01, ACC-02, ACC-03 — Customer profile and owned booking history", () => {
  const schema = `core_acc_prof_${randomUUID().replaceAll("-", "")}`;
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let customerA;
  let customerB;
  let oauthCustomer;
  let adminUser;
  let passwordHash;
  /** @type {string[]} */
  const createdBookingIds = [];
  /** @type {string[]} */
  const createdUserIds = [];

  beforeAll(async () => {
    config = buildTestConfig();
    db = knex({
      ...createKnexConfig(config.CORE_DATABASE_URL),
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

    passwordHash = await bcrypt.hash("CustomerPass123!", 10);
    adminUser = await db("users")
      .where({ email: "admin@cinema.local" })
      .first();

    [customerA] = await db("users")
      .insert({
        email: `acc-a-${randomUUID()}@example.test`,
        full_name: "Nguyễn Văn A",
        phone: "0901234567",
        password_hash: passwordHash,
        role_code: "customer",
        cinema_cluster_id: null,
        email_verified_at: new Date(),
      })
      .returning("*");
    [customerB] = await db("users")
      .insert({
        email: `acc-b-${randomUUID()}@example.test`,
        full_name: "Trần Thị B",
        phone: null,
        password_hash: passwordHash,
        role_code: "customer",
        cinema_cluster_id: null,
        email_verified_at: new Date(),
      })
      .returning("*");
    [oauthCustomer] = await db("users")
      .insert({
        email: `acc-oauth-${randomUUID()}@example.test`,
        full_name: "OAuth Customer",
        phone: null,
        password_hash: null,
        role_code: "customer",
        cinema_cluster_id: null,
        email_verified_at: new Date(),
      })
      .returning("*");

    createdUserIds.push(customerA.id, customerB.id, oauthCustomer.id);
    app = createApp({ config, db, logger: createLogger({ level: "silent" }) });
  });

  beforeEach(async () => {
    await db("users").where({ id: customerA.id }).update({
      full_name: "Nguyễn Văn A",
      phone: "0901234567",
      session_version: 1,
    });
    customerA = await db("users").where({ id: customerA.id }).first();
  });

  afterAll(async () => {
    if (createdBookingIds.length > 0) {
      await db("seat_selection_items")
        .whereIn(
          "seat_selection_id",
          db("seat_selections")
            .whereIn("booking_id", createdBookingIds)
            .select("id"),
        )
        .delete();
      await db("seat_selections")
        .whereIn("booking_id", createdBookingIds)
        .delete();
      await db("seat_reservation_items")
        .whereIn(
          "seat_reservation_id",
          db("seat_reservations")
            .whereIn("booking_id", createdBookingIds)
            .select("id"),
        )
        .delete();
      await db("showtime_seats")
        .whereIn("confirmed_booking_id", createdBookingIds)
        .update({ status: "available", confirmed_booking_id: null });
      await db("seat_reservations")
        .whereIn("booking_id", createdBookingIds)
        .delete();
      await db("bookings").whereIn("id", createdBookingIds).delete();
    }
    if (createdUserIds.length > 0) {
      await db("users").whereIn("id", createdUserIds).delete();
    }
    if (db) {
      await db.schema.dropSchemaIfExists(schema, true);
      await db.destroy();
    }
  });

  async function bearerFor(user) {
    const token = await signAccessToken({ user, config });
    return `Bearer ${token}`;
  }

  async function seedBookingFixture({
    userId,
    guestHash = null,
    showtimeId,
    status,
    totalVnd = 95000,
    isLocked = true,
    contactName = "Snapshot Name",
    contactEmail = "snapshot@example.test",
    contactPhone = "0999888777",
    seatLabel = "A1",
  }) {
    const bookingId = randomUUID();
    createdBookingIds.push(bookingId);
    const showtime = await db("showtimes")
      .where({ id: showtimeId })
      .first("id", "seat_map_version_id");
    const seat = await db("seats")
      .where({ seat_map_version_id: showtime.seat_map_version_id })
      .first("id", "seat_label", "seat_type");

    const now = new Date();
    await db("bookings").insert({
      id: bookingId,
      booking_code: `BK-${randomUUID().slice(0, 12)}`,
      showtime_id: showtimeId,
      user_id: userId,
      checkout_token_hash: guestHash,
      contact_name: contactName,
      contact_email: contactEmail,
      contact_phone: contactPhone,
      status,
      is_locked: isLocked,
      locked_at: isLocked ? now : null,
      ticket_total_vnd: totalVnd ?? 0,
      concession_total_vnd: 0,
      total_amount_vnd: totalVnd ?? 0,
      confirming_payment_id:
        status === "confirmed" || status === "cancelled" ? randomUUID() : null,
      refund_status: status === "cancelled" ? "completed" : "none",
      cancellation_source: status === "cancelled" ? "customer_owner" : null,
      cancelled_by_user_id: status === "cancelled" ? userId : null,
      confirmed_at:
        status === "confirmed" || status === "cancelled" ? now : null,
      expired_at: status === "expired" ? now : null,
      cancelled_at: status === "cancelled" ? now : null,
    });

    const selectionId = randomUUID();
    await db("seat_selections").insert({
      id: selectionId,
      booking_id: bookingId,
      price_table_id: null,
      seat_type: seat.seat_type,
      unit_label: seatLabel,
      unit_price_vnd: totalVnd ?? 0,
      is_active: true,
    });

    let showtimeSeat = await db("showtime_seats")
      .where({ showtime_id: showtimeId, seat_id: seat.id })
      .first("id");
    if (!showtimeSeat) {
      [showtimeSeat] = await db("showtime_seats")
        .insert({
          showtime_id: showtimeId,
          seat_id: seat.id,
          status: "available",
        })
        .returning("id");
    }
    await db("seat_selection_items").insert({
      seat_selection_id: selectionId,
      showtime_seat_id: showtimeSeat.id,
    });

    return bookingId;
  }

  it("ACC-01 returns private no-store profile for Customer, false canChangeEmail for OAuth-only, and rejects non-Customer / unauthenticated", async () => {
    const unauthRes = await request(app).get("/api/v1/account/profile");
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers["cache-control"]).toBe("no-store");

    const adminRes = await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", await bearerFor(adminUser));
    expect(adminRes.status).toBe(403);
    expect(adminRes.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
    expect(adminRes.headers["cache-control"]).toBe("no-store");

    const resA = await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", await bearerFor(customerA));
    expect(resA.status).toBe(200);
    expect(resA.headers["cache-control"]).toBe("no-store");
    expect(resA.body).toEqual({
      fullName: "Nguyễn Văn A",
      email: customerA.email,
      emailVerified: true,
      phone: "0901234567",
      canChangeEmail: true,
      pendingEmailChange: null,
      googleAccount: {
        linked: false,
        linkedAt: null,
        canLink: false,
      },
    });

    const resOAuth = await request(app)
      .get("/api/v1/account/profile")
      .set("Authorization", await bearerFor(oauthCustomer));
    expect(resOAuth.status).toBe(200);
    expect(resOAuth.body.canChangeEmail).toBe(false);
    expect(resOAuth.body.googleAccount).toEqual({
      linked: false,
      linkedAt: null,
      canLink: false,
    });
  });

  it("ACC-02 updates fullName and phone, clears phone via null, rejects invalid/unknown fields, and preserves prior booking snapshots", async () => {
    const auth = await bearerFor(customerA);
    const priorBookingId = await seedBookingFixture({
      userId: customerA.id,
      showtimeId: DEMO_SHOWTIME_IDS[12],
      status: "confirmed",
      contactName: "Original Booking Snapshot",
      contactEmail: customerA.email,
      contactPhone: "0901234567",
    });

    // Update name only -> preserves phone
    const patchNameRes = await request(app)
      .patch("/api/v1/account/profile")
      .set("Authorization", auth)
      .send({ fullName: "  Nguyễn Văn An Mới  " });
    expect(patchNameRes.status).toBe(200);
    expect(patchNameRes.headers["cache-control"]).toBe("no-store");
    expect(patchNameRes.body.fullName).toBe("Nguyễn Văn An Mới");
    expect(patchNameRes.body.phone).toBe("0901234567");

    // Update phone with formatting -> normalized, preserves fullName
    const patchPhoneRes = await request(app)
      .patch("/api/v1/account/profile")
      .set("Authorization", auth)
      .send({ phone: " (+84) 912-345-678 " });
    expect(patchPhoneRes.status).toBe(200);
    expect(patchPhoneRes.body.fullName).toBe("Nguyễn Văn An Mới");
    expect(patchPhoneRes.body.phone).toBe("+84912345678");

    // Clear phone via explicit null
    const clearPhoneRes = await request(app)
      .patch("/api/v1/account/profile")
      .set("Authorization", auth)
      .send({ phone: null });
    expect(clearPhoneRes.status).toBe(200);
    expect(clearPhoneRes.body.phone).toBeNull();

    // Prior booking contact snapshot MUST remain untouched
    const priorRow = await db("bookings")
      .where({ id: priorBookingId })
      .first("contact_name", "contact_email", "contact_phone");
    expect(priorRow).toEqual({
      contact_name: "Original Booking Snapshot",
      contact_email: customerA.email,
      contact_phone: "0901234567",
    });

    // Reject empty patch, blank phone, and unknown write field (email/role)
    const emptyRes = await request(app)
      .patch("/api/v1/account/profile")
      .set("Authorization", auth)
      .send({});
    expect(emptyRes.status).toBe(422);
    expect(emptyRes.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    const blankPhoneRes = await request(app)
      .patch("/api/v1/account/profile")
      .set("Authorization", auth)
      .send({ phone: "   " });
    expect(blankPhoneRes.status).toBe(422);

    const unknownFieldRes = await request(app)
      .patch("/api/v1/account/profile")
      .set("Authorization", auth)
      .send({ fullName: "Valid", email: "hack@example.test" });
    expect(unknownFieldRes.status).toBe(422);
  });

  it("ACC-03 returns strictly owned paginated bookings with status/ICT-date filters and rejects cross-account or invalid queries", async () => {
    const authA = await bearerFor(customerA);
    const authB = await bearerFor(customerB);

    // Seed bookings for Customer A across different showtimes/statuses + Customer B + Guest
    const bConfirmedLater = await seedBookingFixture({
      userId: customerA.id,
      showtimeId: DEMO_SHOWTIME_IDS[2], // future day +1 14:00 ICT
      status: "confirmed",
      totalVnd: 190000,
    });
    const bPendingUnpriced = await seedBookingFixture({
      userId: customerA.id,
      showtimeId: DEMO_SHOWTIME_IDS[1], // future day +1 09:00 ICT
      status: "pending",
      isLocked: false,
      totalVnd: 0,
    });
    const bCancelledYesterday = await seedBookingFixture({
      userId: customerA.id,
      showtimeId: DEMO_SHOWTIME_IDS[12], // yesterday completed
      status: "cancelled",
      totalVnd: 95000,
    });
    const bOtherCustomer = await seedBookingFixture({
      userId: customerB.id,
      showtimeId: DEMO_SHOWTIME_IDS[2],
      status: "confirmed",
      totalVnd: 200000,
    });
    const bGuest = await seedBookingFixture({
      userId: null,
      guestHash: "g".repeat(64),
      showtimeId: DEMO_SHOWTIME_IDS[2],
      status: "confirmed",
      totalVnd: 150000,
    });

    const listA = await request(app)
      .get("/api/v1/account/bookings")
      .set("Authorization", authA);
    expect(listA.status).toBe(200);
    expect(listA.headers["cache-control"]).toBe("no-store");
    expect(listA.body.page).toBe(1);
    expect(listA.body.pageSize).toBe(20);
    const idsA = listA.body.items.map((item) => item.id);
    expect(idsA).toContain(bConfirmedLater);
    expect(idsA).toContain(bPendingUnpriced);
    expect(idsA).toContain(bCancelledYesterday);
    expect(idsA).not.toContain(bOtherCustomer);
    expect(idsA).not.toContain(bGuest);

    // Ordered by scheduledStart descending
    expect(idsA.indexOf(bConfirmedLater)).toBeLessThan(
      idsA.indexOf(bPendingUnpriced),
    );
    expect(idsA.indexOf(bPendingUnpriced)).toBeLessThan(
      idsA.indexOf(bCancelledYesterday),
    );

    // Unpriced pending draft returns totalVnd: null; confirmed returns integer
    const pendingItem = listA.body.items.find((i) => i.id === bPendingUnpriced);
    const confirmedItem = listA.body.items.find(
      (i) => i.id === bConfirmedLater,
    );
    expect(pendingItem.totalVnd).toBeNull();
    expect(pendingItem.seatLabels.length).toBeGreaterThan(0);
    expect(confirmedItem.totalVnd).toBe(190000);
    expect("bookingCode" in confirmedItem).toBe(false);

    // Filter by status=cancelled
    const cancelledOnly = await request(app)
      .get("/api/v1/account/bookings?status=cancelled")
      .set("Authorization", authA);
    expect(cancelledOnly.status).toBe(200);
    expect(cancelledOnly.body.items.map((i) => i.id)).toEqual([
      bCancelledYesterday,
    ]);

    // Filter by ICT calendar date of bConfirmedLater
    const showtimeRow = await db("showtimes")
      .where({ id: DEMO_SHOWTIME_IDS[2] })
      .first("scheduled_start");
    const ictDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(showtimeRow.scheduled_start));

    const byDate = await request(app)
      .get(`/api/v1/account/bookings?dateFrom=${ictDate}&dateTo=${ictDate}`)
      .set("Authorization", authA);
    expect(byDate.status).toBe(200);
    const byDateIds = byDate.body.items.map((i) => i.id);
    expect(byDateIds).toContain(bConfirmedLater);
    expect(byDateIds).toContain(bPendingUnpriced);
    expect(byDateIds).not.toContain(bCancelledYesterday);

    // Customer B sees ONLY Customer B's booking
    const listB = await request(app)
      .get("/api/v1/account/bookings")
      .set("Authorization", authB);
    expect(listB.status).toBe(200);
    expect(listB.body.items.map((i) => i.id)).toEqual([bOtherCustomer]);

    // Reject reversed dates, unsupported userId filter, and pageSize > 100
    expect(
      (
        await request(app)
          .get("/api/v1/account/bookings?dateFrom=2026-12-25&dateTo=2026-12-20")
          .set("Authorization", authA)
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .get(`/api/v1/account/bookings?userId=${customerB.id}`)
          .set("Authorization", authA)
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .get("/api/v1/account/bookings?pageSize=101")
          .set("Authorization", authA)
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .get("/api/v1/account/bookings")
          .set("Authorization", await bearerFor(adminUser))
      ).status,
    ).toBe(403);
  });
});
