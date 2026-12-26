import { generateKeyPairSync, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audiencePageSchema } from "@cinema-booking-system/shared/schemas";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import {
  DEMO_CLUSTERS,
  seed as seedUsers,
} from "../../src/db/seeds/01_roles_and_demo_users.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

function createTestEnv() {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL:
      process.env.CORE_DATABASE_URL ??
      "postgresql://postgres:postgres@127.0.0.1:5432/core_test",
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "true",
    LOG_LEVEL: "silent",
    JWT_ISSUER: "cinema-core",
    JWT_AUDIENCE: "cinema-web",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_ACCESS_SECRET: "a".repeat(64),
    REFRESH_TOKEN_PEPPER: "b".repeat(64),
    RATE_LIMIT_HMAC_KEY: "c".repeat(64),
    OUTBOX_ENCRYPTION_KEY: `k1:${"d".repeat(64)}`,
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    CLOUDINARY_CLOUD_NAME: "cinema-test",
  });
}

describe("OPS-10 scoped showtime audience list integration", () => {
  /** @type {ReturnType<typeof createDb>} */
  let db;
  /** @type {import("express").Express} */
  let app;
  let staffQ1Token;
  let managerQ1Token;
  let staffTdToken;
  let adminToken;
  let customerToken;

  const created = {
    genreIds: /** @type {string[]} */ ([]),
    movieIds: /** @type {string[]} */ ([]),
    roomIds: /** @type {string[]} */ ([]),
    seatMapIds: /** @type {string[]} */ ([]),
    versionIds: /** @type {string[]} */ ([]),
    showtimeIds: /** @type {string[]} */ ([]),
    bookingIds: /** @type {string[]} */ ([]),
    selectionIds: /** @type {string[]} */ ([]),
    ticketIds: /** @type {string[]} */ ([]),
  };

  let q1OnSaleId;
  let q1DraftId;
  let q1PastCutoffId;
  let q1StartedId;
  let q1CompletedId;
  let tdOnSaleId;

  beforeAll(async () => {
    const config = createTestEnv();
    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();

    const prevDemo = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seedUsers(db);
    } finally {
      if (prevDemo === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prevDemo;
    }

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const users = await db("users")
      .whereIn("email", [
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
        "staff.td@cinema.local",
        "admin@cinema.local",
        "customer@cinema.local",
      ])
      .select("id", "email", "role_code", "cinema_cluster_id", "session_version");
    const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));

    const staffQ1 = byEmail["staff.q1@cinema.local"];
    const customerUser = byEmail["customer@cinema.local"];

    staffQ1Token = await signAccessToken({ user: staffQ1, config });
    managerQ1Token = await signAccessToken({ user: byEmail["manager.q1@cinema.local"], config });
    staffTdToken = await signAccessToken({ user: byEmail["staff.td@cinema.local"], config });
    adminToken = await signAccessToken({ user: byEmail["admin@cinema.local"], config });
    customerToken = await signAccessToken({ user: customerUser, config });

    const [genre] = await db("genres")
      .insert({ name: `AudGenre-${randomUUID().slice(0, 6)}` })
      .returning("id");
    created.genreIds.push(genre.id);

    const [movie] = await db("movies")
      .insert({
        title: `Audience Movie ${randomUUID().slice(0, 6)}`,
        description: "Audience test movie",
        duration_minutes: 120,
        is_active: true,
      })
      .returning("id");
    created.movieIds.push(movie.id);
    await db("movie_genres").insert({ movie_id: movie.id, genre_id: genre.id });

    const [roomQ1] = await db("screening_rooms")
      .insert({
        cinema_cluster_id: DEMO_CLUSTERS[0].id,
        name: `AudRoomQ1-${randomUUID().slice(0, 6)}`,
        is_active: true,
      })
      .returning("id");
    const [roomTd] = await db("screening_rooms")
      .insert({
        cinema_cluster_id: DEMO_CLUSTERS[1].id,
        name: `AudRoomTD-${randomUUID().slice(0, 6)}`,
        is_active: true,
      })
      .returning("id");
    created.roomIds.push(roomQ1.id, roomTd.id);

    const [mapQ1] = await db("seat_maps").insert({ screening_room_id: roomQ1.id }).returning("id");
    const [mapTd] = await db("seat_maps").insert({ screening_room_id: roomTd.id }).returning("id");
    created.seatMapIds.push(mapQ1.id, mapTd.id);

    const [verQ1] = await db("seat_map_versions")
      .insert({ seat_map_id: mapQ1.id, version_number: 1, is_current: true })
      .returning("id");
    const [verTd] = await db("seat_map_versions")
      .insert({ seat_map_id: mapTd.id, version_number: 1, is_current: true })
      .returning("id");
    created.versionIds.push(verQ1.id, verTd.id);

    const q1Seats = await db("seats")
      .insert([
        { seat_map_version_id: verQ1.id, row_label: "B", seat_number: 1, seat_label: "B1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 1, seat_type: "regular", couple_group_key: null },
        { seat_map_version_id: verQ1.id, row_label: "C", seat_number: 1, seat_label: "C1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 2, seat_type: "vip", couple_group_key: null },
        { seat_map_version_id: verQ1.id, row_label: "D", seat_number: 1, seat_label: "D1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 3, seat_type: "couple", couple_group_key: "D1-D2" },
        { seat_map_version_id: verQ1.id, row_label: "D", seat_number: 2, seat_label: "D2", segment_index: 0, segment_order: 1, grid_x: 1, grid_y: 3, seat_type: "couple", couple_group_key: "D1-D2" },
        { seat_map_version_id: verQ1.id, row_label: "E", seat_number: 1, seat_label: "E1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 4, seat_type: "regular", couple_group_key: null },
      ])
      .returning("*");

    const [tdSeat] = await db("seats")
      .insert({ seat_map_version_id: verTd.id, row_label: "B", seat_number: 1, seat_label: "B1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 1, seat_type: "regular", couple_group_key: null })
      .returning("*");

    const nowMs = Date.now();
    const hourMs = 3600_000;
    const insertedShowtimes = await db("showtimes")
      .insert([
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs + 4 * hourMs), scheduled_end: new Date(nowMs + 6 * hourMs), status: "on_sale", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs + 8 * hourMs), scheduled_end: new Date(nowMs + 10 * hourMs), status: "draft", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs - 3 * hourMs), scheduled_end: new Date(nowMs - hourMs), status: "on_sale", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs - 6 * hourMs), scheduled_end: new Date(nowMs - 4 * hourMs), status: "started", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs - 9 * hourMs), scheduled_end: new Date(nowMs - 7 * hourMs), status: "completed", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomTd.id, seat_map_version_id: verTd.id, format: "2d", scheduled_start: new Date(nowMs + 4 * hourMs), scheduled_end: new Date(nowMs + 6 * hourMs), status: "on_sale", created_by: staffQ1.id },
      ])
      .returning("id");
    [q1OnSaleId, q1DraftId, q1PastCutoffId, q1StartedId, q1CompletedId, tdOnSaleId] = insertedShowtimes.map((r) => r.id);
    created.showtimeIds.push(...insertedShowtimes.map((r) => r.id));

    const now = new Date();
    const confirmedBookingId = randomUUID();
    const cancelledBookingId = randomUUID();
    const tdBookingId = randomUUID();
    created.bookingIds.push(confirmedBookingId, cancelledBookingId, tdBookingId);

    await db("bookings").insert([
      {
        id: confirmedBookingId,
        booking_code: `AUD1${randomUUID().slice(0, 8).toUpperCase()}`,
        showtime_id: q1OnSaleId,
        user_id: customerUser.id,
        contact_name: "Nguyễn Khách Hàng",
        contact_email: "customer@cinema.local",
        contact_phone: "0901000001",
        status: "confirmed",
        is_locked: true,
        locked_at: now,
        confirmed_at: now,
        confirming_payment_id: randomUUID(),
        ticket_total_vnd: 390000,
        concession_total_vnd: 0,
        total_amount_vnd: 390000,
      },
      {
        id: cancelledBookingId,
        booking_code: `AUD2${randomUUID().slice(0, 8).toUpperCase()}`,
        showtime_id: q1OnSaleId,
        user_id: customerUser.id,
        contact_name: "Trần Khách Hủy",
        contact_email: "cancelled@example.com",
        status: "cancelled",
        is_locked: true,
        locked_at: now,
        confirmed_at: now,
        cancelled_at: now,
        cancellation_source: "customer_owner",
        cancelled_by_user_id: customerUser.id,
        confirming_payment_id: randomUUID(),
        refund_status: "required",
        ticket_total_vnd: 90000,
        concession_total_vnd: 0,
        total_amount_vnd: 90000,
      },
      {
        id: tdBookingId,
        booking_code: `AUD3${randomUUID().slice(0, 8).toUpperCase()}`,
        showtime_id: tdOnSaleId,
        user_id: customerUser.id,
        contact_name: "Nguyễn Khách Hàng",
        contact_email: "customer@cinema.local",
        status: "confirmed",
        is_locked: true,
        locked_at: now,
        confirmed_at: now,
        confirming_payment_id: randomUUID(),
        ticket_total_vnd: 90000,
        concession_total_vnd: 0,
        total_amount_vnd: 90000,
      },
    ]);

    const q1ShowtimeSeats = await db("showtime_seats")
      .insert([
        { showtime_id: q1OnSaleId, seat_id: q1Seats[0].id, status: "booked", confirmed_booking_id: confirmedBookingId },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[1].id, status: "booked", confirmed_booking_id: confirmedBookingId },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[2].id, status: "booked", confirmed_booking_id: confirmedBookingId },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[3].id, status: "booked", confirmed_booking_id: confirmedBookingId },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[4].id, status: "available", confirmed_booking_id: null },
      ])
      .returning("id");
    const [tdShowtimeSeat] = await db("showtime_seats")
      .insert({ showtime_id: tdOnSaleId, seat_id: tdSeat.id, status: "booked", confirmed_booking_id: tdBookingId })
      .returning("id");

    const selReg = randomUUID();
    const selVip = randomUUID();
    const selCouple = randomUUID();
    const selCanc = randomUUID();
    const selTd = randomUUID();
    created.selectionIds.push(selReg, selVip, selCouple, selCanc, selTd);

    await db("seat_selections").insert([
      { id: selReg, booking_id: confirmedBookingId, seat_type: "regular", unit_label: "B1", unit_price_vnd: 90000, is_active: true },
      { id: selVip, booking_id: confirmedBookingId, seat_type: "vip", unit_label: "C1", unit_price_vnd: 120000, is_active: true },
      { id: selCouple, booking_id: confirmedBookingId, seat_type: "couple", unit_label: "D1-D2", unit_price_vnd: 180000, is_active: true },
      { id: selCanc, booking_id: cancelledBookingId, seat_type: "regular", unit_label: "E1", unit_price_vnd: 90000, is_active: true },
      { id: selTd, booking_id: tdBookingId, seat_type: "regular", unit_label: "B1", unit_price_vnd: 90000, is_active: true },
    ]);

    await db("seat_selection_items").insert([
      { seat_selection_id: selReg, showtime_seat_id: q1ShowtimeSeats[0].id },
      { seat_selection_id: selVip, showtime_seat_id: q1ShowtimeSeats[1].id },
      { seat_selection_id: selCouple, showtime_seat_id: q1ShowtimeSeats[2].id },
      { seat_selection_id: selCouple, showtime_seat_id: q1ShowtimeSeats[3].id },
      { seat_selection_id: selCanc, showtime_seat_id: q1ShowtimeSeats[4].id },
      { seat_selection_id: selTd, showtime_seat_id: tdShowtimeSeat.id },
    ]);

    const tReg = randomUUID();
    const tVip = randomUUID();
    const tCouple = randomUUID();
    const tCanc = randomUUID();
    const tTd = randomUUID();
    created.ticketIds.push(tReg, tVip, tCouple, tCanc, tTd);

    await db("tickets").insert([
      { id: tReg, booking_id: confirmedBookingId, showtime_id: q1OnSaleId, seat_selection_id: selReg, qr_token: `tkt_aud_${randomUUID().replace(/-/g, "")}`, status: "valid", issued_at: new Date(nowMs - 400_000) },
      { id: tVip, booking_id: confirmedBookingId, showtime_id: q1OnSaleId, seat_selection_id: selVip, qr_token: `tkt_aud_${randomUUID().replace(/-/g, "")}`, status: "valid", issued_at: new Date(nowMs - 300_000) },
      { id: tCouple, booking_id: confirmedBookingId, showtime_id: q1OnSaleId, seat_selection_id: selCouple, qr_token: `tkt_aud_${randomUUID().replace(/-/g, "")}`, status: "valid", issued_at: new Date(nowMs - 200_000) },
      { id: tCanc, booking_id: cancelledBookingId, showtime_id: q1OnSaleId, seat_selection_id: selCanc, qr_token: `tkt_aud_${randomUUID().replace(/-/g, "")}`, status: "cancelled", issued_at: new Date(nowMs - 500_000), cancelled_at: now },
      { id: tTd, booking_id: tdBookingId, showtime_id: tdOnSaleId, seat_selection_id: selTd, qr_token: `tkt_aud_${randomUUID().replace(/-/g, "")}`, status: "valid", issued_at: new Date(nowMs - 100_000) },
    ]);
  });

  afterAll(async () => {
    try {
      if (created.ticketIds.length > 0) {
        await db("check_ins").whereIn("ticket_id", created.ticketIds).del();
        await db("tickets").whereIn("id", created.ticketIds).del();
      }
      if (created.showtimeIds.length > 0) {
        await db("check_in_replays").whereIn("showtime_id", created.showtimeIds).del();
      }
      if (created.selectionIds.length > 0) {
        await db("seat_selection_items").whereIn("seat_selection_id", created.selectionIds).del();
        await db("seat_selections").whereIn("id", created.selectionIds).del();
      }
      if (created.showtimeIds.length > 0) {
        await db("showtime_seats").whereIn("showtime_id", created.showtimeIds).del();
      }
      if (created.bookingIds.length > 0) {
        await db("bookings").whereIn("id", created.bookingIds).del();
      }
      if (created.showtimeIds.length > 0) {
        await db("showtimes").whereIn("id", created.showtimeIds).del();
      }
      if (created.versionIds.length > 0) {
        await db("seats").whereIn("seat_map_version_id", created.versionIds).del();
        await db("seat_map_versions").whereIn("id", created.versionIds).del();
      }
      if (created.seatMapIds.length > 0) {
        await db("seat_maps").whereIn("id", created.seatMapIds).del();
      }
      if (created.roomIds.length > 0) {
        await db("screening_rooms").whereIn("id", created.roomIds).del();
      }
      if (created.movieIds.length > 0) {
        await db("movie_genres").whereIn("movie_id", created.movieIds).del();
        await db("movies").whereIn("id", created.movieIds).del();
      }
      if (created.genreIds.length > 0) {
        await db("genres").whereIn("id", created.genreIds).del();
      }
    } finally {
      await db?.destroy();
    }
  });

  it("returns paginated, privacy-restricted audience list with Couple 1-row projection for Staff and Manager", async () => {
    for (const token of [staffQ1Token, managerQ1Token]) {
      const res = await request(app)
        .get(`/api/v1/operations/showtimes/${q1OnSaleId}/audience`)
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      const parsed = audiencePageSchema.parse(res.body);
      expect(parsed.page).toBe(1);
      expect(parsed.pageSize).toBe(20);
      expect(parsed.totalItems).toBe(4);

      const coupleItem = parsed.items.find((item) => item.seatType === "couple");
      expect(coupleItem).toBeDefined();
      expect(coupleItem?.seatLabels).toEqual(["D1", "D2"]);

      const rawJson = JSON.stringify(res.body);
      expect(rawJson).not.toContain("tkt_aud_");
      expect(rawJson).not.toContain("customer@cinema.local");
      expect(rawJson).not.toContain("0901000001");
    }
  });

  it("supports status, q search, and pagination bounds without leaking raw contact info", async () => {
    const cancelledRes = await request(app)
      .get(`/api/v1/operations/showtimes/${q1OnSaleId}/audience`)
      .query({ status: "cancelled", page: 1, pageSize: 10 })
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(cancelledRes.status).toBe(200);
    expect(cancelledRes.body.items).toHaveLength(1);
    expect(cancelledRes.body.items[0].status).toBe("cancelled");

    const searchSeatRes = await request(app)
      .get(`/api/v1/operations/showtimes/${q1OnSaleId}/audience`)
      .query({ q: "D2" })
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(searchSeatRes.status).toBe(200);
    expect(searchSeatRes.body.items.some((item) => item.seatLabels.includes("D2"))).toBe(true);

    const emptyRes = await request(app)
      .get(`/api/v1/operations/showtimes/${q1OnSaleId}/audience`)
      .query({ q: "ZZZ999" })
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
    });
  });

  it("allows audience inspection outside check-in window (draft, past-cutoff on_sale, started, completed)", async () => {
    for (const showtimeId of [q1DraftId, q1PastCutoffId, q1StartedId, q1CompletedId]) {
      const res = await request(app)
        .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
        .set("Authorization", `Bearer ${staffQ1Token}`);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("returns identical 404 for cross-cluster showtimes and missing showtimes", async () => {
    const missingId = randomUUID();

    const crossClusterRes = await request(app)
      .get(`/api/v1/operations/showtimes/${tdOnSaleId}/audience`)
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(crossClusterRes.status).toBe(404);
    expect(crossClusterRes.body.code).toBe("RESOURCE_NOT_FOUND");

    const missingRes = await request(app)
      .get(`/api/v1/operations/showtimes/${missingId}/audience`)
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.code).toBe("RESOURCE_NOT_FOUND");

    const ownClusterRes = await request(app)
      .get(`/api/v1/operations/showtimes/${tdOnSaleId}/audience`)
      .set("Authorization", `Bearer ${staffTdToken}`);
    expect(ownClusterRes.status).toBe(200);
  });

  it("blocks Admin (403), Customer (403), Guest (401), and invalid params/queries (422)", async () => {
    const guestRes = await request(app).get(
      `/api/v1/operations/showtimes/${q1OnSaleId}/audience`,
    );
    expect(guestRes.status).toBe(401);

    for (const token of [adminToken, customerToken]) {
      const forbiddenRes = await request(app)
        .get(`/api/v1/operations/showtimes/${q1OnSaleId}/audience`)
        .set("Authorization", `Bearer ${token}`);
      expect(forbiddenRes.status).toBe(403);
      expect(forbiddenRes.body.code).toBe("AUTH_FORBIDDEN");
    }

    const badUuidRes = await request(app)
      .get("/api/v1/operations/showtimes/not-a-uuid/audience")
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(badUuidRes.status).toBe(422);

    const badQueryCases = [
      { pageSize: 101 },
      { page: 0 },
      { status: "expired" },
      { q: "   " },
      { cinemaClusterId: DEMO_CLUSTERS[0].id },
    ];
    for (const query of badQueryCases) {
      const invalidRes = await request(app)
        .get(`/api/v1/operations/showtimes/${q1OnSaleId}/audience`)
        .query(query)
        .set("Authorization", `Bearer ${staffQ1Token}`);
      expect(invalidRes.status).toBe(422);
      expect(invalidRes.body.code).toBe("VALIDATION_ERROR");
    }
  });
});
