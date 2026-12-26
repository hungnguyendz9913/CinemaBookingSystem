import { generateKeyPairSync, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  operationsReportOptionsResponseSchema,
  operationsReportResponseSchema,
} from "@cinema-booking-system/shared/schemas";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { buildReportSnapshotQueries } from "../../src/repositories/reporting-repository.js";
import { DEMO_CLUSTERS, seed as seedAuth } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { DEMO_MOVIES, seed as seedCatalog } from "../../src/db/seeds/02_catalog.js";
import { DEMO_CONCESSION_COMBOS, seed as seedPricing } from "../../src/db/seeds/03_pricing_and_combos.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");

const CLUSTER_Q1 = DEMO_CLUSTERS[0].id;
const CLUSTER_TD = DEMO_CLUSTERS[1].id;

async function createTestRoom(
  db,
  adminId,
  cinemaClusterId,
  label,
  regularCount,
  { couple = false, isActive = true } = {},
) {
  const name = `RPT Room ${label} ${Date.now()}`;
  const [room] = await db("screening_rooms")
    .insert({ cinema_cluster_id: cinemaClusterId, name, is_active: isActive })
    .returning(["id"]);
  const [seatMap] = await db("seat_maps").insert({ screening_room_id: room.id }).returning(["id"]);
  const [version] = await db("seat_map_versions")
    .insert({
      seat_map_id: seatMap.id,
      version_number: 1,
      is_current: true,
      created_by: adminId,
    })
    .returning(["id"]);
  function seat(row, index) {
    return {
      id: randomUUID(),
      seat_map_version_id: version.id,
      row_label: row,
      seat_number: index + 1,
      seat_label: row + (index + 1),
      seat_type: row === "C" ? "couple" : "regular",
      segment_index: 0,
      segment_order: index,
      grid_x: index,
      grid_y: row === "C" ? 1 : 0,
      couple_group_key: row === "C" ? "C1-C2" : null,
      is_active: true,
    };
  }

  const seats = Array.from({ length: regularCount }, (_, i) => seat("A", i));
  if (couple) seats.push(seat("C", 0), seat("C", 1));
  await db("seats").insert(seats);
  return { roomId: room.id, versionId: version.id, seats };
}

describe("Core Operations Business Reports API (OPS-12, OPS-13) — PostgreSQL integration", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminToken;
  let managerQ1Token;
  let staffQ1Token;
  let customerToken;
  let adminId;
  let customerId;

  const createdBookingIds = [];
  const createdShowtimeIds = [];
  const createdRoomIds = [];
  const createdMovieIds = [];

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
      OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
      S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
      NOTIFICATION_SERVICE_URL: "http://notification:4002",
      NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    });

    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seedAuth(db);
    await seedCatalog(db);
    await seedPricing(db);

    const [admin, manager, staff, customer] = await Promise.all([
      db("users").where({ email: "admin@cinema.local" }).first(),
      db("users").where({ email: "manager.q1@cinema.local" }).first(),
      db("users").where({ email: "staff.q1@cinema.local" }).first(),
      db("users").where({ email: "customer@cinema.local" }).first(),
    ]);
    adminId = admin.id;
    customerId = customer.id;

    const sign = async (user) =>
      signAccessToken({
        user: {
          id: user.id,
          role: user.role_code,
          cinemaClusterId: user.cinema_cluster_id,
          sessionVersion: user.session_version,
        },
        config,
      });

    [adminToken, managerQ1Token, staffQ1Token, customerToken] = await Promise.all([
      sign(admin),
      sign(manager),
      sign(staff),
      sign(customer),
    ]);

    app = createApp({ config, db, logger: createLogger({ level: "silent" }) });
  });

  afterAll(async () => {
    if (createdBookingIds.length > 0) {
      await db("tickets").whereIn("booking_id", createdBookingIds).del();
      await db("concession_selections").whereIn("booking_id", createdBookingIds).del();
      await db("seat_selections").whereIn("booking_id", createdBookingIds).del();
      await db("booking_payments").whereIn("booking_id", createdBookingIds).del();
    }
    if (createdShowtimeIds.length > 0) {
      await db("seat_reservation_items")
        .whereIn(
          "seat_reservation_id",
          db("seat_reservations").whereIn("showtime_id", createdShowtimeIds).select("id"),
        )
        .del();
      await db("showtime_seats").whereIn("showtime_id", createdShowtimeIds).del();
      await db("seat_reservations").whereIn("showtime_id", createdShowtimeIds).del();
    }
    if (createdBookingIds.length > 0) {
      await db("bookings").whereIn("id", createdBookingIds).del();
    }
    if (createdShowtimeIds.length > 0) {
      await db("showtimes").whereIn("id", createdShowtimeIds).del();
    }
    if (createdRoomIds.length > 0) {
      const maps = await db("seat_maps").whereIn("screening_room_id", createdRoomIds).select("id");
      const mapIds = maps.map((m) => m.id);
      if (mapIds.length > 0) {
        const versions = await db("seat_map_versions").whereIn("seat_map_id", mapIds).select("id");
        const versionIds = versions.map((v) => v.id);
        if (versionIds.length > 0) {
          await db("seats").whereIn("seat_map_version_id", versionIds).del();
          await db("seat_map_versions").whereIn("id", versionIds).del();
        }
        await db("seat_maps").whereIn("id", mapIds).del();
      }
      await db("screening_rooms").whereIn("id", createdRoomIds).del();
    }
    if (createdMovieIds.length > 0) {
      await db("movies").whereIn("id", createdMovieIds).del();
    }
    await db.destroy();
  });

  function readReport(token, path) {
    return request(app)
      .get("/api/v1/operations/reports" + path)
      .set("Authorization", `Bearer ${token}`);
  }

  const readOptions = (query = "", token = adminToken) => readReport(token, "/options" + query);

  it("enforces 401 for unauthenticated/tampered tokens and 403 AUTH_FORBIDDEN for Customer and Staff on OPS-12 & OPS-13", async () => {
    const query = "?dateFrom=2025-06-01&dateTo=2025-06-30";

    const unauthReport = await request(app).get(`/api/v1/operations/reports${query}`);
    expect(unauthReport.status).toBe(401);
    expect(unauthReport.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

    const tampered = await request(app)
      .get(`/api/v1/operations/reports${query}`)
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(tampered.status).toBe(401);

    for (const token of [customerToken, staffQ1Token]) {
      const rep = await readReport(token, query);
      expect(rep.status).toBe(403);
      expect(rep.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);

      const opt = await readReport(token, "/options");
      expect(opt.status).toBe(403);
      expect(opt.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
    }
  });

  it("rejects invalid filters, impossible dates, reversed ranges, unknown keys, and oversized pageSize with 422 VALIDATION_ERROR", async () => {
    const invalidQueries = [
      "",
      "?dateFrom=2025-06-01",
      "?dateFrom=2025-02-30&dateTo=2025-03-01",
      "?dateFrom=2025-06-20&dateTo=2025-06-10",
      "?dateFrom=2025-06-01&dateTo=2025-06-10&cinemaClusterId=11111111-1111-4111-8111-111111111111",
      "?dateFrom=2025-06-01&dateTo=2025-06-10&groupBy=room",
      "?dateFrom=2025-06-01&dateTo=2025-06-10&pageSize=101",
      "?dateFrom=2025-06-01&dateTo=2025-06-10&page=0",
      "?dateFrom=2025-06-01&dateTo=2025-06-10&cinemaId=not-a-uuid",
    ];

    for (const q of invalidQueries) {
      const res = await readReport(adminToken, q);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("enforces Manager single-cluster isolation (404 RESOURCE_NOT_FOUND on foreign cinemaId) on both OPS-12 and OPS-13", async () => {
    const foreignReport = await readReport(
      managerQ1Token,
      `?dateFrom=2025-06-01&dateTo=2025-06-30&cinemaId=${CLUSTER_TD}`,
    );
    expect(foreignReport.status).toBe(404);
    expect(foreignReport.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
    expect(foreignReport.headers["cache-control"]).toBe("no-store");

    const foreignOptions = await readReport(managerQ1Token, `/options?cinemaId=${CLUSTER_TD}`);
    expect(foreignOptions.status).toBe(404);
    expect(foreignOptions.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    const ownOptions = await readOptions("", managerQ1Token);
    expect(ownOptions.status).toBe(200);
    expect(ownOptions.headers["cache-control"]).toBe("no-store");
    expect(operationsReportOptionsResponseSchema.safeParse(ownOptions.body).success).toBe(true);
    expect(ownOptions.body.scope.isSystemWide).toBe(false);
    expect(ownOptions.body.cinemas.items).toHaveLength(1);
    expect(ownOptions.body.cinemas.items[0].id).toBe(CLUSTER_Q1);
  });

  it("paginates both scoped option lists and serves the complete HTTP response within PERF-06", async () => {
    const start = performance.now();
    const response = await readOptions("");
    const elapsed = performance.now() - start;

    expect(response.status).toBe(200);
    expect(elapsed).toBeLessThan(200);
    expect(operationsReportOptionsResponseSchema.parse(response.body)).toEqual(response.body);

    const second = await readOptions("?page=2&pageSize=1");
    expect(second.status).toBe(200);
    for (const field of ["movies", "cinemas"]) {
      const first = response.body[field];
      expect(first.totalItems).toBeGreaterThan(1);
      expect(second.body[field]).toEqual({
        items: first.items.slice(1, 2),
        page: 2,
        pageSize: 1,
        totalItems: first.totalItems,
      });
    }

    const scoped = await readOptions("?page=2&pageSize=1", managerQ1Token);
    expect(scoped.body.cinemas).toEqual({
      items: [],
      page: 2,
      pageSize: 1,
      totalItems: 1,
    });
    expect(scoped.body.scope.cinema.id).toBe(CLUSTER_Q1);

    for (const bad of ["?page=0", "?pageSize=101"]) {
      expect((await readOptions(bad)).status).toBe(422);
    }
  });

  describe.sequential("Historical reports (BR-94..97, BR-106)", () => {
    const ts = new Date("2025-04-10T06:00:00Z");
    let archivedMovie, tdOnlyMovie, q1DraftOnlyMovie, cancelledId;

    async function movie(title, description, duration = 95, active = true) {
      const [row] = await db("movies")
        .insert({
          title: `${title} ${Date.now()}`,
          description,
          duration_minutes: duration,
          is_active: active,
        })
        .returning(["id", "title"]);
      createdMovieIds.push(row.id);
      return row;
    }

    async function room(clusterId, label, count, options) {
      const result = await createTestRoom(db, adminId, clusterId, label, count, options);
      createdRoomIds.push(result.roomId);
      return result;
    }

    async function showtime(room, movieId, start, status, format = "2d") {
      const id = randomUUID();
      const scheduledStart = new Date(start);
      await db("showtimes").insert({
        id,
        movie_id: movieId,
        screening_room_id: room.roomId,
        seat_map_version_id: room.versionId,
        format,
        status,
        created_by: adminId,
        scheduled_start: scheduledStart,
        scheduled_end: new Date(scheduledStart.getTime() + 2 * 60 * 60 * 1000),
      });
      createdShowtimeIds.push(id);
      const seats = room.seats.map((seat) => ({
        id: randomUUID(),
        showtime_id: id,
        seat_id: seat.id,
        status: "available",
        active_reservation_id: null,
        confirmed_booking_id: null,
      }));
      await db("showtime_seats").insert(seats);
      return { id, seats };
    }

    async function booking(show, status, ticketPrice, combo = 0) {
      const id = randomUUID();
      const paid = status === "confirmed" || status === "cancelled";
      const amount = ticketPrice + combo;
      const paymentId = randomUUID();
      const cancelled = status === "cancelled";
      const expired = status === "expired";
      createdBookingIds.push(id);
      await db("bookings").insert({
        id,
        booking_code: `RPTT${createdBookingIds.length}${Date.now().toString().slice(-6)}`,
        showtime_id: show.id,
        user_id: customerId,
        status,
        is_locked: paid,
        locked_at: paid ? ts : null,
        ticket_total_vnd: ticketPrice,
        concession_total_vnd: combo,
        total_amount_vnd: amount,
        confirming_payment_id: paid ? paymentId : null,
        confirmed_at: paid ? ts : null,
        refund_status: cancelled ? "completed" : "none",
        ...(expired && { expired_at: ts }),
        ...(cancelled && {
          cancellation_source: "customer_owner",
          cancelled_by_user_id: customerId,
          cancellation_reason: "Pending refund test",
          cancelled_at: ts,
        }),
      });
      if (status !== "pending") {
        // A late payment is reversed and never confirms the expired booking.
        await db("booking_payments").insert({
          id: randomUUID(),
          booking_id: id,
          operation_id: randomUUID(),
          payment_id: paymentId,
          execution_mode: "simulated",
          amount_vnd: amount,
          collected_amount_vnd: amount,
          attempt_status: "succeeded",
          compensation_status: cancelled || expired ? "completed" : "none",
          ...(expired && { compensation_reason: "late_payment", compensation_completed_at: ts }),
          ...(cancelled && { compensation_reason: "user_cancellation", compensation_completed_at: ts }),
        });
      }
      return id;
    }

    async function ticket(show, bookingId, seats, price, status) {
      const active = status !== "cancelled";
      const selectionId = randomUUID();
      const couple = seats.length === 2;
      if (active) {
        await db("showtime_seats")
          .whereIn(
            "id",
            seats.map((s) => s.id),
          )
          .update({ status: "booked", confirmed_booking_id: bookingId });
      }
      await db("seat_selections").insert({
        id: selectionId,
        booking_id: bookingId,
        seat_type: couple ? "couple" : "regular",
        unit_label: couple ? "C1-C2" : "A1",
        unit_price_vnd: price,
        is_active: active,
      });
      await db("seat_selection_items").insert(
        seats.map((seat) => ({
          seat_selection_id: selectionId,
          showtime_seat_id: seat.id,
        })),
      );
      await db("tickets").insert({
        id: randomUUID(),
        booking_id: bookingId,
        showtime_id: show.id,
        seat_selection_id: selectionId,
        qr_token: `qr-${randomUUID()}`,
        status,
        issued_at: ts,
        ...(!active && { cancelled_at: ts }),
      });
    }

    async function setRefund(status) {
      await db("bookings").where({ id: cancelledId }).update({ refund_status: status });
      await db("booking_payments")
        .where({ booking_id: cancelledId })
        .update({
          compensation_status: status,
          compensation_completed_at: status === "completed" ? ts : null,
        });
    }

    beforeAll(async () => {
      archivedMovie = await movie(
        "Phim Lưu Trữ Báo Cáo",
        "Archived movie retained in historical reports (BR-106)",
        100,
        false,
      );
      tdOnlyMovie = await movie("Phim Riêng Thủ Đức", "Screened exclusively in Thu Duc cluster");
      q1DraftOnlyMovie = await movie("Phim Nháp Q1", "Only draft showtime in Q1");
      const small = await room(CLUSTER_Q1, "10", 8, { couple: true });
      const large = await room(CLUSTER_Q1, "20", 20, { isActive: false });
      const midnight = await room(CLUSTER_Q1, "Midnight", 10);
      const thuDuc = await room(CLUSTER_TD, "TD", 10);

      // One second separates the two local reporting days.
      const last = await showtime(small, archivedMovie.id, "2025-04-10T23:59:59+07:00", "completed");
      await showtime(midnight, DEMO_MOVIES[0].id, "2025-04-11T00:00:00+07:00", "on_sale");
      const started = await showtime(large, archivedMovie.id, "2025-04-10T07:00:00Z", "started");
      await showtime(small, archivedMovie.id, "2025-04-10T03:00:00Z", "draft");
      const other = await showtime(thuDuc, DEMO_MOVIES[1].id, "2025-04-10T12:00:00Z", "completed", "3d");
      await showtime(thuDuc, tdOnlyMovie.id, "2025-04-12T08:00:00Z", "completed");
      await showtime(small, q1DraftOnlyMovie.id, "2025-04-12T08:00:00Z", "draft");

      const coupleId = await booking(last, "confirmed", 140_000, 60_000);
      cancelledId = await booking(last, "cancelled", 100_000);
      await booking(last, "expired", 80_000);
      const pendingId = await booking(started, "pending", 150_000);
      const checkedInId = await booking(other, "confirmed", 150_000);
      await ticket(last, coupleId, last.seats.slice(8, 10), 140_000, "valid");
      await ticket(last, cancelledId, [last.seats[0]], 100_000, "cancelled");
      await ticket(other, checkedInId, [other.seats[0]], 150_000, "checked_in");

      await db("concession_selections").insert({
        id: randomUUID(),
        booking_id: coupleId,
        concession_combo_id: DEMO_CONCESSION_COMBOS[0].id,
        combo_name_snapshot: DEMO_CONCESSION_COMBOS[0].name,
        unit_price_vnd: 60_000,
        quantity: 1,
        subtotal_vnd: 60_000,
      });

      const resId = randomUUID();
      await db("seat_reservations").insert({
        id: resId,
        booking_id: pendingId,
        showtime_id: started.id,
        status: "active",
        expires_at: new Date("2025-04-10T08:00:00Z"),
      });
      await db("showtime_seats")
        .whereIn(
          "id",
          started.seats.slice(0, 2).map((s) => s.id),
        )
        .update({ status: "held", active_reservation_id: resId });
    });

    it("counts a Couple once, excludes drafts and reversals, and applies the refund only on completion (§5.3)", async () => {
      // The two held seats contribute to capacity only. Restore the shared fixture even on failure.
      await setRefund("required");
      try {
        const beforeRefund = await readReport(
          managerQ1Token,
          "?dateFrom=2025-04-10&dateTo=2025-04-10&groupBy=movie",
        );
        expect(beforeRefund.status).toBe(200);
        expect(beforeRefund.headers["cache-control"]).toBe("no-store");
        expect(operationsReportResponseSchema.safeParse(beforeRefund.body).success).toBe(true);
        expect(beforeRefund.body.totals).toEqual({
          showtimeCount: 2,
          grossRevenueVnd: 300_000,
          completedRefundsVnd: 0,
          pendingRefundsVnd: 100_000,
          netRevenueVnd: 300_000,
          netTicketsSold: 1,
          bookedPhysicalSeats: 2,
          sellablePhysicalSeats: 30,
          occupancyPercent: 6.67,
        });
        // Archived movie (`BR-106`) must still be returned in breakdown with status: 'archived'
        expect(beforeRefund.body.breakdown.items).toHaveLength(1);
        expect(beforeRefund.body.breakdown.items[0].movie).toEqual({
          id: archivedMovie.id,
          title: archivedMovie.title,
          status: "archived",
        });
      } finally {
        await setRefund("completed");
      }
      const afterRefund = await readReport(
        managerQ1Token,
        "?dateFrom=2025-04-10&dateTo=2025-04-10&groupBy=movie",
      );
      expect(afterRefund.status).toBe(200);
      expect(afterRefund.body.totals).toEqual({
        showtimeCount: 2,
        grossRevenueVnd: 300_000,
        completedRefundsVnd: 100_000,
        pendingRefundsVnd: 0,
        netRevenueVnd: 200_000,
        netTicketsSold: 1,
        bookedPhysicalSeats: 2,
        sellablePhysicalSeats: 30,
        occupancyPercent: 6.67,
      });
    });

    it("assigns midnight to the next ICT day with 0% occupancy", async () => {
      const nextDay = await readReport(managerQ1Token, "?dateFrom=2025-04-11&dateTo=2025-04-11&groupBy=date");
      expect(nextDay.status).toBe(200);
      expect(nextDay.body.totals).toEqual({
        showtimeCount: 1,
        grossRevenueVnd: 0,
        completedRefundsVnd: 0,
        pendingRefundsVnd: 0,
        netRevenueVnd: 0,
        netTicketsSold: 0,
        bookedPhysicalSeats: 0,
        sellablePhysicalSeats: 10,
        occupancyPercent: 0,
      });
      expect(nextDay.body.breakdown.items[0].date).toBe("2025-04-11");
    });

    it("returns unavailable occupancy and an empty breakdown for zero capacity", async () => {
      const emptyDay = await readReport(
        managerQ1Token,
        "?dateFrom=2025-04-15&dateTo=2025-04-15&groupBy=movie",
      );
      expect(emptyDay.status).toBe(200);
      expect(emptyDay.body.totals.showtimeCount).toBe(0);
      expect(emptyDay.body.totals.sellablePhysicalSeats).toBe(0);
      expect(emptyDay.body.totals.occupancyPercent).toBeNull();
      expect(emptyDay.body.breakdown.items).toEqual([]);
      expect(emptyDay.body.breakdown.totalItems).toBe(0);
    });

    it("keeps Admin totals across cinema pages and scopes cinema_movie within PERF-06", async () => {
      const startedAt = performance.now();
      const adminSystemWide = await readReport(
        adminToken,
        "?dateFrom=2025-04-10&dateTo=2025-04-11&groupBy=cinema&page=1&pageSize=1",
      );
      const elapsedMs = performance.now() - startedAt;

      expect(adminSystemWide.status).toBe(200);
      expect(elapsedMs).toBeLessThan(200);
      expect(adminSystemWide.body.scope).toEqual({
        role: "admin",
        isSystemWide: true,
        cinema: null,
      });
      // Totals must span ALL clusters regardless of pageSize=1 pagination!
      // Q1 (200k net, 300k gross, 100k refunded, 1 ticket, 2/40 seats) + TD (150k net, 150k gross, 0 refunded, 1 ticket, 1/10 seats)
      // Combined: gross=450k, completed=100k, net=350k, tickets=2, booked=3, sellable=50 -> 6%
      expect(adminSystemWide.body.totals).toEqual({
        showtimeCount: 4,
        grossRevenueVnd: 450_000,
        completedRefundsVnd: 100_000,
        pendingRefundsVnd: 0,
        netRevenueVnd: 350_000,
        netTicketsSold: 2,
        bookedPhysicalSeats: 3,
        sellablePhysicalSeats: 50,
        occupancyPercent: 6,
      });
      expect(adminSystemWide.body.breakdown.items).toHaveLength(1);
      expect(adminSystemWide.body.breakdown.totalItems).toBe(2);

      const adminPage2 = await readReport(
        adminToken,
        "?dateFrom=2025-04-10&dateTo=2025-04-11&groupBy=cinema&page=2&pageSize=1",
      );
      expect(adminPage2.status).toBe(200);
      expect(adminPage2.body.breakdown.items).toHaveLength(1);
      expect(adminPage2.body.breakdown.items[0].cinema.id).not.toBe(
        adminSystemWide.body.breakdown.items[0].cinema.id,
      );

      const adminCinemaMovie = await readReport(
        adminToken,
        `?dateFrom=2025-04-10&dateTo=2025-04-11&groupBy=cinema_movie&cinemaId=${CLUSTER_TD}`,
      );
      expect(adminCinemaMovie.status).toBe(200);
      expect(adminCinemaMovie.body.scope.cinema.id).toBe(CLUSTER_TD);
      expect(adminCinemaMovie.body.totals.netRevenueVnd).toBe(150_000);
      expect(adminCinemaMovie.body.totals.occupancyPercent).toBe(10);
      expect(adminCinemaMovie.body.breakdown.items).toHaveLength(1);
      expect(adminCinemaMovie.body.breakdown.items[0].cinema.id).toBe(CLUSTER_TD);
      expect(adminCinemaMovie.body.breakdown.items[0].movie.id).toBe(DEMO_MOVIES[1].id);
    });

    it("excludes foreign and draft-only movies from Manager options", async () => {
      const managerOptionsScoped = await readOptions("", managerQ1Token);
      expect(managerOptionsScoped.status).toBe(200);
      const managerMovieIds = managerOptionsScoped.body.movies.items.map((m) => m.id);
      expect(managerMovieIds).toContain(archivedMovie.id);
      expect(managerMovieIds).not.toContain(tdOnlyMovie.id);
      expect(managerMovieIds).not.toContain(q1DraftOnlyMovie.id);
    });

    it("filters Admin options by cluster, includes archived movies and escapes LIKE wildcards", async () => {
      const adminOptions = await readOptions(`?q=${encodeURIComponent("Lưu Trữ")}`);
      expect(adminOptions.status).toBe(200);
      expect(adminOptions.headers["cache-control"]).toBe("no-store");
      expect(operationsReportOptionsResponseSchema.safeParse(adminOptions.body).success).toBe(true);
      expect(adminOptions.body.scope.isSystemWide).toBe(true);
      expect(adminOptions.body.cinemas.items.length).toBeGreaterThanOrEqual(2);
      expect(
        adminOptions.body.movies.items.some((m) => m.id === archivedMovie.id && m.status === "archived"),
      ).toBe(true);

      const adminTdScopedOptions = await readOptions(`?cinemaId=${CLUSTER_TD}`);
      expect(adminTdScopedOptions.status).toBe(200);
      expect(adminTdScopedOptions.body.movies.items.map((m) => m.id)).toContain(tdOnlyMovie.id);
      expect(adminTdScopedOptions.body.movies.items.map((m) => m.id)).not.toContain(archivedMovie.id);

      const wildcardOptions = await readOptions(`?q=${encodeURIComponent("%")}`);
      expect(wildcardOptions.status).toBe(200);
      expect(wildcardOptions.body.movies.items).toEqual([]);
    });

    it("returns 404 for a nonexistent Admin cinema filter", async () => {
      const missingCinema = await readReport(
        adminToken,
        "?dateFrom=2025-04-10&dateTo=2025-04-11&cinemaId=99999999-9999-4999-8999-999999999999",
      );
      expect(missingCinema.status).toBe(404);
      expect(missingCinema.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);
    });

    it("executes both full production SQL queries within 200 ms each", async () => {
      const { totalsSql, totalsBindings, breakdownSql, breakdownBindings } = buildReportSnapshotQueries({
        dateFrom: "2025-04-10",
        dateTo: "2025-04-11",
        cinemaClusterId: null,
        movieId: null,
        groupBy: "cinema_movie",
        page: 1,
        pageSize: 20,
      });
      const totalsExplain = await db.raw(`EXPLAIN (ANALYZE, FORMAT JSON) ${totalsSql}`, totalsBindings);
      const breakdownExplain = await db.raw(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${breakdownSql}`,
        breakdownBindings,
      );
      expect(totalsExplain.rows[0]["QUERY PLAN"][0]["Execution Time"]).toBeLessThan(200);
      expect(breakdownExplain.rows[0]["QUERY PLAN"][0]["Execution Time"]).toBeLessThan(200);
    });
  });
});
