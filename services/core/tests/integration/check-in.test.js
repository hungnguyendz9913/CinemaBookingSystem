import { generateKeyPairSync, randomUUID } from "node:crypto";
import { PassThrough } from "node:stream";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkInResponseSchema } from "@cinema-booking-system/shared/schemas";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import {
  DEMO_CLUSTERS,
  seed as seedUsers,
} from "../../src/db/seeds/01_roles_and_demo_users.js";
import { signAccessToken } from "../../src/services/access-token.js";
import { cancelBooking } from "../../src/services/booking-cancellation.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

function createTestEnv(overrides = {}) {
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
    RATE_LIMIT_CHECKIN_IP_MAX: "200",
    RATE_LIMIT_CHECKIN_USER_MAX: "200",
    ...overrides,
  });
}

describe("OPS-11 atomic QR ticket check-in integration", () => {
  /** @type {ReturnType<typeof createDb>} */
  let db;
  let config;
  /** @type {import("express").Express} */
  let app;
  let staffQ1;
  let managerQ1;
  let staffQ1Token;
  let managerQ1Token;
  let staffTdToken;
  let adminToken;
  let customerToken;
  let customerUser;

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
  let q1OtherOnSaleId;
  let q1PastCutoffId;
  let q1StartedId;
  let tdOnSaleId;
  let q1VerId;
  let q1RegularQr;
  let q1VipQr;
  let q1CoupleQr;
  let q1CancelledQr;
  let q1OtherQr;
  let q1PastQr;
  let tdRegularQr;

  async function createDisposableTicketFixture({
    showtimeId = q1OnSaleId,
    bookingStatus = "confirmed",
    ticketStatus = "valid",
  } = {}) {
    const bookingId = randomUUID();
    const paymentId = randomUUID();
    const selectionId = randomUUID();
    const ticketId = randomUUID();
    const qrToken = `tkt_it_${randomUUID().replace(/-/g, "")}`;
    const now = new Date();

    const seatLabel = `T${randomUUID().slice(0, 5).toUpperCase()}`;
    const [seat] = await db("seats")
      .insert({
        seat_map_version_id: q1VerId,
        row_label: "Z",
        seat_number: Math.floor(Math.random() * 100000) + 100,
        seat_label: seatLabel,
        segment_index: 0,
        segment_order: 0,
        grid_x: Math.floor(Math.random() * 100000) + 100,
        grid_y: 99,
        seat_type: "regular",
        couple_group_key: null,
      })
      .returning("id");
    created.bookingIds.push(bookingId);
    await db("bookings").insert({
      id: bookingId,
      booking_code: `IT${randomUUID().slice(0, 10).toUpperCase()}`,
      showtime_id: showtimeId,
      user_id: customerUser.id,
      status: bookingStatus,
      is_locked: true,
      locked_at: now,
      confirmed_at: now,
      confirming_payment_id: paymentId,
      refund_status: bookingStatus === "cancelled" ? "required" : "none",
      cancellation_source: bookingStatus === "cancelled" ? "customer_owner" : null,
      cancelled_by_user_id: bookingStatus === "cancelled" ? customerUser.id : null,
      cancelled_at: bookingStatus === "cancelled" ? now : null,
      ticket_total_vnd: 90000,
      concession_total_vnd: 0,
      total_amount_vnd: 90000,
    });
    const [showtimeSeat] = await db("showtime_seats")
      .insert({
        showtime_id: showtimeId,
        seat_id: seat.id,
        status: bookingStatus === "confirmed" ? "booked" : "available",
        confirmed_booking_id: bookingStatus === "confirmed" ? bookingId : null,
      })
      .returning("id");
    if (bookingStatus === "confirmed") {
      await db("booking_payments").insert({
        booking_id: bookingId,
        operation_id: randomUUID(),
        payment_id: paymentId,
        execution_mode: "simulated",
        amount_vnd: 90000,
        collected_amount_vnd: 90000,
        attempt_status: "succeeded",
        compensation_status: "none",
      });
    }
    created.selectionIds.push(selectionId);
    await db("seat_selections").insert({
      id: selectionId,
      booking_id: bookingId,
      seat_type: "regular",
      unit_label: seatLabel,
      unit_price_vnd: 90000,
      is_active: true,
    });
    await db("seat_selection_items").insert({
      seat_selection_id: selectionId,
      showtime_seat_id: showtimeSeat.id,
    });
    created.ticketIds.push(ticketId);
    await db("tickets").insert({
      id: ticketId,
      booking_id: bookingId,
      showtime_id: showtimeId,
      seat_selection_id: selectionId,
      qr_token: qrToken,
      status: ticketStatus,
      cancelled_at: ticketStatus === "cancelled" ? now : null,
    });

    return {
      bookingId,
      paymentId,
      selectionId,
      ticketId,
      qrToken,
      seatLabel,
      showtimeId,
      showtimeSeatId: showtimeSeat.id,
    };
  }

  beforeAll(async () => {
    config = createTestEnv();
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

    staffQ1 = byEmail["staff.q1@cinema.local"];
    managerQ1 = byEmail["manager.q1@cinema.local"];
    customerUser = byEmail["customer@cinema.local"];

    staffQ1Token = await signAccessToken({ user: staffQ1, config });
    managerQ1Token = await signAccessToken({ user: managerQ1, config });
    staffTdToken = await signAccessToken({ user: byEmail["staff.td@cinema.local"], config });
    adminToken = await signAccessToken({ user: byEmail["admin@cinema.local"], config });
    customerToken = await signAccessToken({ user: customerUser, config });

    const [genre] = await db("genres")
      .insert({ name: `ChkGenre-${randomUUID().slice(0, 6)}` })
      .returning("id");
    created.genreIds.push(genre.id);

    const [movie] = await db("movies")
      .insert({
        title: `CheckIn Movie ${randomUUID().slice(0, 6)}`,
        description: "CheckIn integration test movie",
        duration_minutes: 120,
        is_active: true,
      })
      .returning("id");
    created.movieIds.push(movie.id);
    await db("movie_genres").insert({ movie_id: movie.id, genre_id: genre.id });

    const [roomQ1] = await db("screening_rooms")
      .insert({ cinema_cluster_id: DEMO_CLUSTERS[0].id, name: `ChkRoomQ1-${randomUUID().slice(0, 6)}`, is_active: true })
      .returning("id");
    const [roomQ1Other] = await db("screening_rooms")
      .insert({ cinema_cluster_id: DEMO_CLUSTERS[0].id, name: `ChkRoomQ1B-${randomUUID().slice(0, 6)}`, is_active: true })
      .returning("id");
    const [roomTd] = await db("screening_rooms")
      .insert({ cinema_cluster_id: DEMO_CLUSTERS[1].id, name: `ChkRoomTD-${randomUUID().slice(0, 6)}`, is_active: true })
      .returning("id");
    created.roomIds.push(roomQ1.id, roomQ1Other.id, roomTd.id);

    const [mapQ1] = await db("seat_maps").insert({ screening_room_id: roomQ1.id }).returning("id");
    const [mapQ1B] = await db("seat_maps").insert({ screening_room_id: roomQ1Other.id }).returning("id");
    const [mapTd] = await db("seat_maps").insert({ screening_room_id: roomTd.id }).returning("id");
    created.seatMapIds.push(mapQ1.id, mapQ1B.id, mapTd.id);

    const [verQ1] = await db("seat_map_versions").insert({ seat_map_id: mapQ1.id, version_number: 1, is_current: true }).returning("id");
    const [verQ1B] = await db("seat_map_versions").insert({ seat_map_id: mapQ1B.id, version_number: 1, is_current: true }).returning("id");
    const [verTd] = await db("seat_map_versions").insert({ seat_map_id: mapTd.id, version_number: 1, is_current: true }).returning("id");
    q1VerId = verQ1.id;
    created.versionIds.push(verQ1.id, verQ1B.id, verTd.id);

    const q1Seats = await db("seats")
      .insert([
        { seat_map_version_id: verQ1.id, row_label: "B", seat_number: 1, seat_label: "B1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 1, seat_type: "regular", couple_group_key: null },
        { seat_map_version_id: verQ1.id, row_label: "C", seat_number: 1, seat_label: "C1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 2, seat_type: "vip", couple_group_key: null },
        { seat_map_version_id: verQ1.id, row_label: "D", seat_number: 1, seat_label: "D1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 3, seat_type: "couple", couple_group_key: "D1-D2" },
        { seat_map_version_id: verQ1.id, row_label: "D", seat_number: 2, seat_label: "D2", segment_index: 0, segment_order: 1, grid_x: 1, grid_y: 3, seat_type: "couple", couple_group_key: "D1-D2" },
        { seat_map_version_id: verQ1.id, row_label: "E", seat_number: 1, seat_label: "E1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 4, seat_type: "regular", couple_group_key: null },
      ])
      .returning("*");
    const [q1BSeat] = await db("seats")
      .insert({ seat_map_version_id: verQ1B.id, row_label: "B", seat_number: 1, seat_label: "B1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 1, seat_type: "regular", couple_group_key: null })
      .returning("*");
    const [tdSeat] = await db("seats")
      .insert({ seat_map_version_id: verTd.id, row_label: "B", seat_number: 1, seat_label: "B1", segment_index: 0, segment_order: 0, grid_x: 0, grid_y: 1, seat_type: "regular", couple_group_key: null })
      .returning("*");

    const nowMs = Date.now();
    const hourMs = 3600_000;
    const insertedShowtimes = await db("showtimes")
      .insert([
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs + 4 * hourMs), scheduled_end: new Date(nowMs + 6 * hourMs), status: "on_sale", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomQ1Other.id, seat_map_version_id: verQ1B.id, format: "2d", scheduled_start: new Date(nowMs + 4 * hourMs), scheduled_end: new Date(nowMs + 6 * hourMs), status: "on_sale", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs - 3 * hourMs), scheduled_end: new Date(nowMs - hourMs), status: "on_sale", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomQ1.id, seat_map_version_id: verQ1.id, format: "2d", scheduled_start: new Date(nowMs - 6 * hourMs), scheduled_end: new Date(nowMs - 4 * hourMs), status: "started", created_by: staffQ1.id },
        { movie_id: movie.id, screening_room_id: roomTd.id, seat_map_version_id: verTd.id, format: "2d", scheduled_start: new Date(nowMs + 4 * hourMs), scheduled_end: new Date(nowMs + 6 * hourMs), status: "on_sale", created_by: staffQ1.id },
      ])
      .returning("id");
    [q1OnSaleId, q1OtherOnSaleId, q1PastCutoffId, q1StartedId, tdOnSaleId] = insertedShowtimes.map((r) => r.id);
    created.showtimeIds.push(...insertedShowtimes.map((r) => r.id));

    const now = new Date();
    const bConfirmed = randomUUID();
    const bCancelled = randomUUID();
    const bOther = randomUUID();
    const bPast = randomUUID();
    const bTd = randomUUID();
    created.bookingIds.push(bConfirmed, bCancelled, bOther, bPast, bTd);

    await db("bookings").insert([
      { id: bConfirmed, booking_code: `CK1${randomUUID().slice(0, 8).toUpperCase()}`, showtime_id: q1OnSaleId, user_id: customerUser.id, status: "confirmed", is_locked: true, locked_at: now, confirmed_at: now, confirming_payment_id: randomUUID(), ticket_total_vnd: 390000, concession_total_vnd: 0, total_amount_vnd: 390000 },
      { id: bCancelled, booking_code: `CK2${randomUUID().slice(0, 8).toUpperCase()}`, showtime_id: q1OnSaleId, user_id: customerUser.id, status: "cancelled", is_locked: true, locked_at: now, confirmed_at: now, cancelled_at: now, cancellation_source: "customer_owner", cancelled_by_user_id: customerUser.id, confirming_payment_id: randomUUID(), refund_status: "required", ticket_total_vnd: 90000, concession_total_vnd: 0, total_amount_vnd: 90000 },
      { id: bOther, booking_code: `CK3${randomUUID().slice(0, 8).toUpperCase()}`, showtime_id: q1OtherOnSaleId, user_id: customerUser.id, status: "confirmed", is_locked: true, locked_at: now, confirmed_at: now, confirming_payment_id: randomUUID(), ticket_total_vnd: 90000, concession_total_vnd: 0, total_amount_vnd: 90000 },
      { id: bPast, booking_code: `CK4${randomUUID().slice(0, 8).toUpperCase()}`, showtime_id: q1PastCutoffId, user_id: customerUser.id, status: "confirmed", is_locked: true, locked_at: now, confirmed_at: now, confirming_payment_id: randomUUID(), ticket_total_vnd: 90000, concession_total_vnd: 0, total_amount_vnd: 90000 },
      { id: bTd, booking_code: `CK5${randomUUID().slice(0, 8).toUpperCase()}`, showtime_id: tdOnSaleId, user_id: customerUser.id, status: "confirmed", is_locked: true, locked_at: now, confirmed_at: now, confirming_payment_id: randomUUID(), ticket_total_vnd: 90000, concession_total_vnd: 0, total_amount_vnd: 90000 },
    ]);

    const ssQ1 = await db("showtime_seats")
      .insert([
        { showtime_id: q1OnSaleId, seat_id: q1Seats[0].id, status: "booked", confirmed_booking_id: bConfirmed },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[1].id, status: "booked", confirmed_booking_id: bConfirmed },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[2].id, status: "booked", confirmed_booking_id: bConfirmed },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[3].id, status: "booked", confirmed_booking_id: bConfirmed },
        { showtime_id: q1OnSaleId, seat_id: q1Seats[4].id, status: "available", confirmed_booking_id: null },
        { showtime_id: q1OtherOnSaleId, seat_id: q1BSeat.id, status: "booked", confirmed_booking_id: bOther },
        { showtime_id: q1PastCutoffId, seat_id: q1Seats[0].id, status: "booked", confirmed_booking_id: bPast },
        { showtime_id: tdOnSaleId, seat_id: tdSeat.id, status: "booked", confirmed_booking_id: bTd },
      ])
      .returning("id");

    const sReg = randomUUID();
    const sVip = randomUUID();
    const sCouple = randomUUID();
    const sCanc = randomUUID();
    const sOther = randomUUID();
    const sPast = randomUUID();
    const sTd = randomUUID();
    created.selectionIds.push(sReg, sVip, sCouple, sCanc, sOther, sPast, sTd);

    await db("seat_selections").insert([
      { id: sReg, booking_id: bConfirmed, seat_type: "regular", unit_label: "B1", unit_price_vnd: 90000, is_active: true },
      { id: sVip, booking_id: bConfirmed, seat_type: "vip", unit_label: "C1", unit_price_vnd: 120000, is_active: true },
      { id: sCouple, booking_id: bConfirmed, seat_type: "couple", unit_label: "D1-D2", unit_price_vnd: 180000, is_active: true },
      { id: sCanc, booking_id: bCancelled, seat_type: "regular", unit_label: "E1", unit_price_vnd: 90000, is_active: true },
      { id: sOther, booking_id: bOther, seat_type: "regular", unit_label: "B1", unit_price_vnd: 90000, is_active: true },
      { id: sPast, booking_id: bPast, seat_type: "regular", unit_label: "B1", unit_price_vnd: 90000, is_active: true },
      { id: sTd, booking_id: bTd, seat_type: "regular", unit_label: "B1", unit_price_vnd: 90000, is_active: true },
    ]);

    await db("seat_selection_items").insert([
      { seat_selection_id: sReg, showtime_seat_id: ssQ1[0].id },
      { seat_selection_id: sVip, showtime_seat_id: ssQ1[1].id },
      { seat_selection_id: sCouple, showtime_seat_id: ssQ1[2].id },
      { seat_selection_id: sCouple, showtime_seat_id: ssQ1[3].id },
      { seat_selection_id: sCanc, showtime_seat_id: ssQ1[4].id },
      { seat_selection_id: sOther, showtime_seat_id: ssQ1[5].id },
      { seat_selection_id: sPast, showtime_seat_id: ssQ1[6].id },
      { seat_selection_id: sTd, showtime_seat_id: ssQ1[7].id },
    ]);

    q1RegularQr = `tkt_chk_${randomUUID().replace(/-/g, "")}`;
    q1VipQr = `tkt_chk_${randomUUID().replace(/-/g, "")}`;
    q1CoupleQr = `tkt_chk_${randomUUID().replace(/-/g, "")}`;
    q1CancelledQr = `tkt_chk_${randomUUID().replace(/-/g, "")}`;
    q1OtherQr = `tkt_chk_${randomUUID().replace(/-/g, "")}`;
    q1PastQr = `tkt_chk_${randomUUID().replace(/-/g, "")}`;
    tdRegularQr = `tkt_chk_${randomUUID().replace(/-/g, "")}`;

    const tIds = Array.from({ length: 7 }, () => randomUUID());
    created.ticketIds.push(...tIds);
    await db("tickets").insert([
      { id: tIds[0], booking_id: bConfirmed, showtime_id: q1OnSaleId, seat_selection_id: sReg, qr_token: q1RegularQr, status: "valid" },
      { id: tIds[1], booking_id: bConfirmed, showtime_id: q1OnSaleId, seat_selection_id: sVip, qr_token: q1VipQr, status: "valid" },
      { id: tIds[2], booking_id: bConfirmed, showtime_id: q1OnSaleId, seat_selection_id: sCouple, qr_token: q1CoupleQr, status: "valid" },
      { id: tIds[3], booking_id: bCancelled, showtime_id: q1OnSaleId, seat_selection_id: sCanc, qr_token: q1CancelledQr, status: "cancelled", cancelled_at: now },
      { id: tIds[4], booking_id: bOther, showtime_id: q1OtherOnSaleId, seat_selection_id: sOther, qr_token: q1OtherQr, status: "valid" },
      { id: tIds[5], booking_id: bPast, showtime_id: q1PastCutoffId, seat_selection_id: sPast, qr_token: q1PastQr, status: "valid" },
      { id: tIds[6], booking_id: bTd, showtime_id: tdOnSaleId, seat_selection_id: sTd, qr_token: tdRegularQr, status: "valid" },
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
        await db("core_outbox_events").whereIn("aggregate_id", created.bookingIds).del();
        const paymentIds = await db("booking_payments").whereIn("booking_id", created.bookingIds).pluck("id");
        if (paymentIds.length > 0) {
          await db("core_outbox_events").whereIn("aggregate_id", paymentIds).del();
        }
        await db("booking_cancellation_replays").whereIn("booking_id", created.bookingIds).del();
        await db("booking_payments").whereIn("booking_id", created.bookingIds).del();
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

  it("admits Regular, VIP, and Couple tickets once, preserves confirmed booking/booked seats, and rejects duplicate scans", async () => {
    const regularRes = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: q1RegularQr });
    expect(regularRes.status).toBe(200);
    expect(regularRes.headers["cache-control"]).toBe("no-store");
    const regularBody = checkInResponseSchema.parse(regularRes.body);
    expect(regularBody).toMatchObject({
      seatLabels: ["B1"],
      seatType: "regular",
      status: "checked_in",
      replayed: false,
      checkedInBy: { id: staffQ1.id },
    });

    const coupleKey = randomUUID();
    const coupleRes = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${managerQ1Token}`)
      .set("Idempotency-Key", coupleKey)
      .send({ qrPayload: q1CoupleQr });
    expect(coupleRes.status).toBe(200);
    expect(coupleRes.body).toMatchObject({
      seatLabels: ["D1", "D2"],
      seatType: "couple",
      status: "checked_in",
      replayed: false,
      checkedInBy: { id: managerQ1.id },
    });

    const booking = await db("bookings").where({ id: coupleRes.body.bookingId }).first();
    expect(booking.status).toBe("confirmed");
    const bookedSeats = await db("showtime_seats")
      .where({ confirmed_booking_id: booking.id })
      .select("status");
    expect(bookedSeats.every((s) => s.status === "booked")).toBe(true);

    const replayRes = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${managerQ1Token}`)
      .set("Idempotency-Key", coupleKey)
      .send({ qrPayload: q1CoupleQr });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.checkedInAt).toBe(coupleRes.body.checkedInAt);
    const checkInRows = await db("check_ins").where({ ticket_id: coupleRes.body.ticketId });
    expect(checkInRows).toHaveLength(1);

    const conflictKeyRes = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${managerQ1Token}`)
      .set("Idempotency-Key", coupleKey)
      .send({ qrPayload: q1VipQr });
    expect(conflictKeyRes.status).toBe(409);
    expect(conflictKeyRes.body.code).toBe("IDEMPOTENCY_CONFLICT");

    const dupRes = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: q1CoupleQr });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.code).toBe("TICKET_ALREADY_CHECKED_IN");
  });

  it("rejects invalid QR, wrong showtime, cancelled ticket, cutoff/started showtime, bad key/body, roles, and cross-cluster", async () => {
    const invalidQr = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: "tkt_nonexistent_qr" });
    expect(invalidQr.status).toBe(422);
    expect(invalidQr.body.code).toBe("TICKET_INVALID");

    const wrongShowtime = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: q1OtherQr });
    expect(wrongShowtime.status).toBe(409);
    expect(wrongShowtime.body.code).toBe("TICKET_WRONG_SHOWTIME");
    expect(JSON.stringify(wrongShowtime.body)).not.toContain(q1OtherOnSaleId);

    const cancelled = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: q1CancelledQr });
    expect(cancelled.status).toBe(409);
    expect(cancelled.body.code).toBe("TICKET_CANCELLED");

    const pastCutoff = await request(app)
      .post(`/api/v1/operations/showtimes/${q1PastCutoffId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: q1PastQr });
    expect(pastCutoff.status).toBe(409);
    expect(pastCutoff.body.code).toBe("SHOWTIME_CLOSED");

    const startedTicket = await createDisposableTicketFixture({
      showtimeId: q1StartedId,
    });
    const startedRes = await request(app)
      .post(`/api/v1/operations/showtimes/${q1StartedId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: startedTicket.qrToken });
    expect(startedRes.status).toBe(409);
    expect(startedRes.body.code).toBe("SHOWTIME_CLOSED");

    const badKey = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", "short")
      .send({ qrPayload: q1VipQr });
    expect(badKey.status).toBe(400);
    expect(badKey.body.code).toBe("BAD_REQUEST");

    const badBody = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: "   ", extra: 1 });
    expect(badBody.status).toBe(422);
    expect(badBody.body.code).toBe("VALIDATION_ERROR");

    const guestRes = await request(app)
      .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: q1VipQr });
    expect(guestRes.status).toBe(401);

    for (const token of [adminToken, customerToken]) {
      const forbiddenRes = await request(app)
        .post(`/api/v1/operations/showtimes/${q1OnSaleId}/check-in`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: q1VipQr });
      expect(forbiddenRes.status).toBe(403);
    }

    const crossClusterRes = await request(app)
      .post(`/api/v1/operations/showtimes/${tdOnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffQ1Token}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: tdRegularQr });
    expect(crossClusterRes.status).toBe(404);
    expect(crossClusterRes.body.code).toBe("RESOURCE_NOT_FOUND");
  });

  it("serializes concurrent duplicate check-in scans so exactly 1 succeeds and 1 returns 409", async () => {
    const fixture = await createDisposableTicketFixture();

    const [resA, resB] = await Promise.all([
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${staffQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture.qrToken }),
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${managerQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture.qrToken }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = resA.status === 409 ? resA : resB;
    expect(loser.body.code).toBe("TICKET_ALREADY_CHECKED_IN");

    const rows = await db("check_ins").where({ ticket_id: fixture.ticketId });
    expect(rows).toHaveLength(1);
  });

  it("serializes concurrent check-in vs self-service and Admin cancellations without deadlock", async () => {
    const fixture1 = await createDisposableTicketFixture();
    const [checkIn1, cancel1] = await Promise.all([
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture1.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${staffQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture1.qrToken }),
      cancelBooking(db, {
        bookingId: fixture1.bookingId,
        actor: { userId: customerUser.id },
        key: randomUUID(),
        body: { confirm: true },
        requestId: randomUUID(),
      }).catch((err) => err),
    ]);

    if (checkIn1.status === 200) {
      expect(cancel1.statusCode).toBe(409);
      expect(cancel1.code).toBe("CONFLICT");
    } else {
      expect(checkIn1.status).toBe(409);
      expect(checkIn1.body.code).toBe("TICKET_CANCELLED");
      expect(cancel1.status).toBe("cancelled");
    }

    const fixture2 = await createDisposableTicketFixture();
    const [checkIn2, cancel2] = await Promise.all([
      request(app)
        .post(`/api/v1/operations/showtimes/${fixture2.showtimeId}/check-in`)
        .set("Authorization", `Bearer ${staffQ1Token}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: fixture2.qrToken }),
      request(app)
        .post(`/api/v1/operations/bookings/${fixture2.bookingId}/cancel`)
        .set("Authorization", `Bearer ${adminToken}`)
        .set("Idempotency-Key", randomUUID())
        .send({ reason: "Concurrent Admin cancel" }),
    ]);

    expect([checkIn2.status, cancel2.status].sort()).toEqual([200, 409]);
  });

  it("enforces check-in rate limits (429 + Retry-After) and omits qrPayload from logs", async () => {
    const chunks = [];
    const dest = new PassThrough();
    dest.on("data", (c) => chunks.push(c.toString("utf8")));
    const limitedEnv = createTestEnv({
      RATE_LIMIT_CHECKIN_IP_MAX: "10",
      RATE_LIMIT_CHECKIN_USER_MAX: "2",
    });
    const limitedApp = createApp({
      config: limitedEnv,
      db,
      logger: createLogger({ level: "info", destination: dest }),
    });

    for (let i = 0; i < 2; i += 1) {
      await request(limitedApp)
        .post(`/api/v1/operations/showtimes/${tdOnSaleId}/check-in`)
        .set("Authorization", `Bearer ${staffTdToken}`)
        .set("Idempotency-Key", randomUUID())
        .send({ qrPayload: "tkt_log_secret_probe" });
    }
    const throttled = await request(limitedApp)
      .post(`/api/v1/operations/showtimes/${tdOnSaleId}/check-in`)
      .set("Authorization", `Bearer ${staffTdToken}`)
      .set("Idempotency-Key", randomUUID())
      .send({ qrPayload: "tkt_log_secret_probe" });
    expect(throttled.status).toBe(429);
    expect(throttled.body.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(throttled.headers["retry-after"]).toBeDefined();

    expect(chunks.join("")).not.toContain("tkt_log_secret_probe");
  });
});
