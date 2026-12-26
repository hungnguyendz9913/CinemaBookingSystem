import { createHash } from "node:crypto";
import { DEMO_CLUSTERS } from "./01_roles_and_demo_users.js";
import { DEMO_MOVIES } from "./02_catalog.js";
import {
  DEMO_CONCESSION_COMBOS,
  DEMO_PRICE_TABLES,
} from "./03_pricing_and_combos.js";

const ICT_OFFSET_MS = 7 * 60 * 60 * 1000;
const DEMO_ADMIN_ID = "aaaa4444-4444-4444-8444-444444444444";
const DEMO_ADMIN_EMAIL = "admin@cinema.local";
const DEMO_GUEST_CONTACT = Object.freeze({
  contact_name: "Khách Báo Cáo Mẫu",
  contact_email: "reporting.guest@cinema.local",
  contact_phone: "0901999000",
});

export const DEMO_REPORTING_ROOMS = Object.freeze([
  {
    id: "e1111111-1111-4111-8111-111111111111",
    cinema_cluster_id: DEMO_CLUSTERS[0].id,
    name: "Phòng Báo Cáo Q1",
    is_active: true,
  },
  {
    id: "e2222222-2222-4222-8222-222222222222",
    cinema_cluster_id: DEMO_CLUSTERS[1].id,
    name: "Phòng Báo Cáo Thủ Đức",
    is_active: true,
  },
]);

export const DEMO_REPORTING_ROOM_IDS = Object.freeze(
  DEMO_REPORTING_ROOMS.map((room) => room.id),
);

export const DEMO_REPORTING_SHOWTIME_IDS = Object.freeze([
  "f1111111-1111-4111-8111-111111111111", // Q1 - Movie 1 - completed (day -2)
  "f2222222-2222-4222-8222-222222222222", // Q1 - Movie 2 - completed (day -1)
  "f3333333-3333-4333-8333-333333333333", // Q1 - Archived movie - started, 0 bookings (day -1)
  "f4444444-4444-4444-8444-444444444444", // Thu Duc - Movie 1 - completed (day -1)
  "f5555555-5555-4555-8555-555555555555", // Thu Duc - Movie 2 - draft (excluded per BR-94)
]);

export const DEMO_REPORTING_BOOKING_IDS = Object.freeze([
  "71111111-1111-4111-8111-111111111111", // Q1 S1 confirmed (2 Regular + 1 Couple + 1 Combo Solo = 395,000)
  "72222222-2222-4222-8222-222222222222", // Q1 S1 cancelled + completed refund (1 VIP = 100,000)
  "73333333-3333-4333-8333-333333333333", // Q1 S1 expired + reversed late_payment (75,000 - excluded)
  "74444444-4444-4444-8444-444444444444", // Q1 S2 confirmed (1 VIP + 1 Couple = 340,000)
  "75555555-5555-4555-8555-555555555555", // Q1 S2 cancelled + required/pending refund (1 Regular = 95,000)
  "76666666-6666-4666-8666-666666666666", // TD S4 confirmed (2 Regular + 1 VIP = 250,000)
]);

const SEAT_SPECS = Object.freeze([
  ...[1, 2, 3, 4, 5, 6].map((n) => ({
    suffix: String(n).padStart(2, "0"),
    row: "A",
    num: n,
    label: `A${n}`,
    gx: n - 1,
    gy: 0,
    type: "regular",
    couple: null,
  })),
  ...[1, 2].map((n) => ({
    suffix: String(n + 6).padStart(2, "0"),
    row: "B",
    num: n,
    label: `B${n}`,
    gx: n - 1,
    gy: 1,
    type: "vip",
    couple: null,
  })),
  ...[1, 2].map((n) => ({
    suffix: String(n + 8).padStart(2, "0"),
    row: "C",
    num: n,
    label: `C${n}`,
    gx: n - 1,
    gy: 2,
    type: "couple",
    couple: "C1-C2",
  })),
]);

/**
 * Compute a UTC Date matching a given `Asia/Ho_Chi_Minh` local date offset and clock time.
 * @param {Date} referenceNow
 * @param {number} daysFromToday
 * @param {number} hour
 * @param {number} minute
 */
function ictInstant(referenceNow, daysFromToday, hour, minute) {
  const shifted = new Date(referenceNow.getTime() + ICT_OFFSET_MS);
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() + daysFromToday,
      hour - 7,
      minute,
      0,
      0,
    ),
  );
}

/** @param {"e1" | "e2"} roomPrefix @param {string} suffix */
const seatUuid = (roomPrefix, suffix) =>
  `${roomPrefix}0001${suffix}-1111-4111-8111-1111111111${suffix}`;

/** @param {number} showtimeNum @param {string} suffix */
const showtimeSeatUuid = (showtimeNum, suffix) =>
  `f${showtimeNum}0001${suffix}-1111-4111-8111-1111111111${suffix}`;

/**
 * Resolve the canonical seeded Demo Admin account without ever picking an unrelated user.
 * @param {import("knex").Knex} knex
 */
async function findCanonicalDemoAdmin(knex) {
  const byId = await knex("users")
    .where({ id: DEMO_ADMIN_ID, role_code: "admin" })
    .first("id");
  if (byId) return byId;
  return knex("users")
    .where({ email: DEMO_ADMIN_EMAIL, role_code: "admin" })
    .first("id");
}

/**
 * Idempotent multi-cluster demo reporting seed (`OPS-12`, `BR-94` to `BR-97`, `BR-106`).
 * Seeds dedicated historical rooms, 10-seat layouts (Regular/VIP/Couple), past completed/started
 * showtimes (plus 1 excluded draft showtime), guest bookings (`user_id = null` so unrelated
 * customer booking histories are never polluted), completed & pending cancellation refunds,
 * unused-payment reversal exclusion data, concessions, and tickets only when
 * DEMO_SEED_ENABLED=true outside production. Uses onConflict().ignore() to preserve edits.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  if (
    process.env.DEMO_SEED_ENABLED !== "true" ||
    process.env.NODE_ENV === "production"
  ) {
    return;
  }

  const adminUser = await findCanonicalDemoAdmin(knex);
  if (!adminUser) return;

  const requiredClusterIds = [DEMO_CLUSTERS[0].id, DEMO_CLUSTERS[1].id];
  const requiredMovieIds = [DEMO_MOVIES[0].id, DEMO_MOVIES[1].id, DEMO_MOVIES[2].id];
  const [existingClusters, existingMovies, comboSolo, standardPriceTable] =
    await Promise.all([
      knex("cinema_clusters").whereIn("id", requiredClusterIds).select("id"),
      knex("movies").whereIn("id", requiredMovieIds).select("id"),
      knex("concession_combos")
        .where({ id: DEMO_CONCESSION_COMBOS[0].id })
        .first("id", "name"),
      knex("price_tables")
        .where({ id: DEMO_PRICE_TABLES[0].id })
        .first("id"),
    ]);

  if (
    existingClusters.length < requiredClusterIds.length ||
    existingMovies.length < requiredMovieIds.length
  ) {
    return;
  }

  await knex("screening_rooms")
    .insert([...DEMO_REPORTING_ROOMS])
    .onConflict("id")
    .ignore();

  await knex("seat_maps")
    .insert([
      {
        id: "e1000001-1111-4111-8111-111111111111",
        screening_room_id: DEMO_REPORTING_ROOMS[0].id,
      },
      {
        id: "e2000002-2222-4222-8222-222222222222",
        screening_room_id: DEMO_REPORTING_ROOMS[1].id,
      },
    ])
    .onConflict("screening_room_id")
    .ignore();

  const seatMaps = await knex("seat_maps")
    .whereIn("screening_room_id", [...DEMO_REPORTING_ROOM_IDS])
    .select("id", "screening_room_id");
  const seatMapByRoomId = new Map(
    seatMaps.map((row) => [row.screening_room_id, row.id]),
  );
  const q1MapId = seatMapByRoomId.get(DEMO_REPORTING_ROOMS[0].id);
  const tdMapId = seatMapByRoomId.get(DEMO_REPORTING_ROOMS[1].id);
  if (!q1MapId || !tdMapId) return;

  await knex("seat_map_versions")
    .insert([
      {
        id: "e1000011-1111-4111-8111-111111111111",
        seat_map_id: q1MapId,
        version_number: 1,
        is_current: true,
        created_by: adminUser.id,
      },
      {
        id: "e2000022-2222-4222-8222-222222222222",
        seat_map_id: tdMapId,
        version_number: 1,
        is_current: true,
        created_by: adminUser.id,
      },
    ])
    .onConflict(["seat_map_id", "version_number"])
    .ignore();

  const versions = await knex("seat_map_versions")
    .whereIn("seat_map_id", [q1MapId, tdMapId])
    .where({ is_current: true })
    .select("id", "seat_map_id");
  const versionByMapId = new Map(versions.map((row) => [row.seat_map_id, row.id]));
  const q1VersionId = versionByMapId.get(q1MapId);
  const tdVersionId = versionByMapId.get(tdMapId);
  if (!q1VersionId || !tdVersionId) return;

  /** @type {Array<{ versionId: string, prefix: "e1" | "e2" }>} */
  const roomSeatConfigs = [
    { versionId: q1VersionId, prefix: "e1" },
    { versionId: tdVersionId, prefix: "e2" },
  ];
  await knex("seats")
    .insert(
      roomSeatConfigs.flatMap(({ versionId, prefix }) =>
        SEAT_SPECS.map((spec) => ({
          id: seatUuid(prefix, spec.suffix),
          seat_map_version_id: versionId,
          row_label: spec.row,
          seat_number: spec.num,
          seat_label: spec.label,
          segment_index: 0,
          segment_order: spec.gx,
          grid_x: spec.gx,
          grid_y: spec.gy,
          seat_type: spec.type,
          couple_group_key: spec.couple,
          is_active: true,
        })),
      ),
    )
    .onConflict("id")
    .ignore();

  const now = new Date();
  const d2 = (h, m) => ictInstant(now, -2, h, m);
  const d1 = (h, m) => ictInstant(now, -1, h, m);

  const showtimeSpecs = [
    { idx: 0, movie: 0, room: 0, ver: q1VersionId, fmt: "2d", start: d2(14, 0), end: d2(16, 0), status: "completed" },
    { idx: 1, movie: 1, room: 0, ver: q1VersionId, fmt: "3d", start: d1(18, 0), end: d1(20, 15), status: "completed" },
    { idx: 2, movie: 2, room: 0, ver: q1VersionId, fmt: "2d", start: d1(10, 0), end: d1(11, 45), status: "started" },
    { idx: 3, movie: 0, room: 1, ver: tdVersionId, fmt: "2d", start: d1(15, 0), end: d1(17, 0), status: "completed" },
    { idx: 4, movie: 1, room: 1, ver: tdVersionId, fmt: "2d", start: d2(9, 0), end: d2(11, 15), status: "draft" },
  ];

  await knex("showtimes")
    .insert(
      showtimeSpecs.map((s) => ({
        id: DEMO_REPORTING_SHOWTIME_IDS[s.idx],
        movie_id: DEMO_MOVIES[s.movie].id,
        screening_room_id: DEMO_REPORTING_ROOMS[s.room].id,
        seat_map_version_id: s.ver,
        format: s.fmt,
        scheduled_start: s.start,
        scheduled_end: s.end,
        status: s.status,
        created_by: adminUser.id,
      })),
    )
    .onConflict()
    .ignore();

  const existingShowtimes = await knex("showtimes")
    .whereIn("id", [...DEMO_REPORTING_SHOWTIME_IDS])
    .select("id");
  if (existingShowtimes.length < DEMO_REPORTING_SHOWTIME_IDS.length) return;

  const comboVnd = comboSolo ? 65000 : 0;
  const bookingDefs = [
    {
      idx: 0, code: "RPTQ1001", showtimeIdx: 0, status: "confirmed",
      ticketVnd: 330000, concessionVnd: comboVnd,
      paymentUuid: "81111111-1111-4111-8111-111111111111",
      attemptId: "81000001-1111-4111-8111-111111111111",
      opId: "81000101-1111-4111-8111-111111111111",
      lockedAt: d2(12, 0), confirmedAt: d2(12, 1),
      refundStatus: "none", compStatus: "none", compReason: null, compAt: null,
    },
    {
      idx: 1, code: "RPTQ1002", showtimeIdx: 0, status: "cancelled",
      ticketVnd: 100000, concessionVnd: 0,
      paymentUuid: "82222222-2222-4222-8222-222222222222",
      attemptId: "82000002-2222-4222-8222-222222222222",
      opId: "82000102-2222-4222-8222-222222222222",
      lockedAt: d2(10, 0), confirmedAt: d2(10, 1), cancelledAt: d2(11, 0),
      refundStatus: "completed", cancelSource: "booking_code",
      cancelReason: "Khách vãng lai hủy đơn mẫu đã hoàn tiền",
      compStatus: "completed", compReason: "user_cancellation", compAt: d2(11, 5),
    },
    {
      idx: 2, code: "RPTQ1003", showtimeIdx: 0, status: "expired",
      ticketVnd: 75000, concessionVnd: 0,
      paymentUuid: "83333333-3333-4333-8333-333333333333",
      attemptId: "83000003-3333-4333-8333-333333333333",
      opId: "83000103-3333-4333-8333-333333333333",
      expiredAt: d2(9, 15),
      refundStatus: "none", compStatus: "completed",
      compReason: "late_payment", compAt: d2(9, 20),
    },
    {
      idx: 3, code: "RPTQ1004", showtimeIdx: 1, status: "confirmed",
      ticketVnd: 340000, concessionVnd: 0,
      paymentUuid: "84444444-4444-4444-8444-444444444444",
      attemptId: "84000004-4444-4444-8444-444444444444",
      opId: "84000104-4444-4444-8444-444444444444",
      lockedAt: d1(15, 0), confirmedAt: d1(15, 1),
      refundStatus: "none", compStatus: "none", compReason: null, compAt: null,
    },
    {
      idx: 4, code: "RPTQ1005", showtimeIdx: 1, status: "cancelled",
      ticketVnd: 95000, concessionVnd: 0,
      paymentUuid: "85555555-5555-4555-8555-555555555555",
      attemptId: "85000005-5555-4555-8555-555555555555",
      opId: "85000105-5555-4555-8555-555555555555",
      lockedAt: d1(13, 0), confirmedAt: d1(13, 1), cancelledAt: d1(14, 0),
      refundStatus: "required", cancelSource: "admin",
      cancelledByUserId: adminUser.id,
      cancelReason: "Hoàn tiền chờ xử lý mẫu cho báo cáo",
      compStatus: "required", compReason: "user_cancellation", compAt: null,
    },
    {
      idx: 5, code: "RPTTD001", showtimeIdx: 3, status: "confirmed",
      ticketVnd: 250000, concessionVnd: 0,
      paymentUuid: "86666666-6666-4666-8666-666666666666",
      attemptId: "86000006-6666-4666-8666-666666666666",
      opId: "86000106-6666-4666-8666-666666666666",
      lockedAt: d1(12, 0), confirmedAt: d1(12, 1),
      refundStatus: "none", compStatus: "none", compReason: null, compAt: null,
    },
  ];

  await knex("bookings")
    .insert(
      bookingDefs.map((b) => {
        const isEverConfirmed = b.status === "confirmed" || b.status === "cancelled";
        return {
          id: DEMO_REPORTING_BOOKING_IDS[b.idx],
          booking_code: b.code,
          showtime_id: DEMO_REPORTING_SHOWTIME_IDS[b.showtimeIdx],
          user_id: null,
          checkout_token_hash: createHash("sha256").update(`demo-report:${b.code}`).digest("hex"),
          ...DEMO_GUEST_CONTACT,
          status: b.status,
          is_locked: isEverConfirmed,
          locked_at: b.lockedAt ?? null,
          ticket_total_vnd: b.ticketVnd,
          concession_total_vnd: b.concessionVnd,
          total_amount_vnd: b.ticketVnd + b.concessionVnd,
          confirming_payment_id: isEverConfirmed ? b.paymentUuid : null,
          refund_status: b.refundStatus,
          cancellation_source: b.cancelSource ?? null,
          cancelled_by_user_id: b.cancelledByUserId ?? null,
          cancellation_reason: b.cancelReason ?? null,
          confirmed_at: b.confirmedAt ?? null,
          expired_at: b.expiredAt ?? null,
          cancelled_at: b.cancelledAt ?? null,
        };
      }),
    )
    .onConflict("id")
    .ignore();

  await knex("booking_payments")
    .insert(
      bookingDefs.map((b) => {
        const total = b.ticketVnd + b.concessionVnd;
        return {
          id: b.attemptId,
          booking_id: DEMO_REPORTING_BOOKING_IDS[b.idx],
          operation_id: b.opId,
          payment_id: b.paymentUuid,
          execution_mode: "simulated",
          amount_vnd: total,
          collected_amount_vnd: total,
          attempt_status: "succeeded",
          compensation_status: b.compStatus,
          compensation_reason: b.compReason,
          compensation_completed_at: b.compAt,
        };
      }),
    )
    .onConflict("id")
    .ignore();

  if (comboSolo) {
    await knex("concession_selections")
      .insert({
        id: "7100c001-1111-4111-8111-111111111111",
        booking_id: DEMO_REPORTING_BOOKING_IDS[0],
        concession_combo_id: comboSolo.id,
        combo_name_snapshot: comboSolo.name,
        unit_price_vnd: 65000,
        quantity: 1,
        subtotal_vnd: 65000,
      })
      .onConflict("id")
      .ignore();
  }

  const bookedSeatOwners = new Map([
    ["1:01", DEMO_REPORTING_BOOKING_IDS[0]],
    ["1:02", DEMO_REPORTING_BOOKING_IDS[0]],
    ["1:09", DEMO_REPORTING_BOOKING_IDS[0]],
    ["1:10", DEMO_REPORTING_BOOKING_IDS[0]],
    ["2:07", DEMO_REPORTING_BOOKING_IDS[3]],
    ["2:09", DEMO_REPORTING_BOOKING_IDS[3]],
    ["2:10", DEMO_REPORTING_BOOKING_IDS[3]],
    ["4:01", DEMO_REPORTING_BOOKING_IDS[5]],
    ["4:02", DEMO_REPORTING_BOOKING_IDS[5]],
    ["4:07", DEMO_REPORTING_BOOKING_IDS[5]],
  ]);

  /** @type {Array<{ num: number, showtimeId: string, roomPrefix: "e1" | "e2" }>} */
  const showtimeSeatConfigs = [
    { num: 1, showtimeId: DEMO_REPORTING_SHOWTIME_IDS[0], roomPrefix: "e1" },
    { num: 2, showtimeId: DEMO_REPORTING_SHOWTIME_IDS[1], roomPrefix: "e1" },
    { num: 3, showtimeId: DEMO_REPORTING_SHOWTIME_IDS[2], roomPrefix: "e1" },
    { num: 4, showtimeId: DEMO_REPORTING_SHOWTIME_IDS[3], roomPrefix: "e2" },
    { num: 5, showtimeId: DEMO_REPORTING_SHOWTIME_IDS[4], roomPrefix: "e2" },
  ];

  await knex("showtime_seats")
    .insert(
      showtimeSeatConfigs.flatMap((cfg) =>
        SEAT_SPECS.map((spec) => {
          const bookingId = bookedSeatOwners.get(`${cfg.num}:${spec.suffix}`) ?? null;
          return {
            id: showtimeSeatUuid(cfg.num, spec.suffix),
            showtime_id: cfg.showtimeId,
            seat_id: seatUuid(cfg.roomPrefix, spec.suffix),
            status: bookingId ? "booked" : "available",
            active_reservation_id: null,
            confirmed_booking_id: bookingId,
          };
        }),
      ),
    )
    .onConflict(["showtime_id", "seat_id"])
    .ignore();

  const priceTableId = standardPriceTable ? standardPriceTable.id : null;
  const selectionDefs = [
    { id: "61110001-1111-4111-8111-111111111111", b: 0, s: 0, type: "regular", label: "A1", price: 75000, seats: [showtimeSeatUuid(1, "01")], tid: "51110001-1111-4111-8111-111111111111", qr: "demo-rpt-qr-q1-s1-a1", status: "valid", at: d2(12, 1) },
    { id: "61110002-1111-4111-8111-111111111111", b: 0, s: 0, type: "regular", label: "A2", price: 75000, seats: [showtimeSeatUuid(1, "02")], tid: "51110002-1111-4111-8111-111111111111", qr: "demo-rpt-qr-q1-s1-a2", status: "valid", at: d2(12, 1) },
    { id: "61110003-1111-4111-8111-111111111111", b: 0, s: 0, type: "couple", label: "C1-C2", price: 180000, seats: [showtimeSeatUuid(1, "09"), showtimeSeatUuid(1, "10")], tid: "51110003-1111-4111-8111-111111111111", qr: "demo-rpt-qr-q1-s1-c1c2", status: "valid", at: d2(12, 1) },
    { id: "62220001-2222-4222-8222-222222222222", b: 1, s: 0, type: "vip", label: "B1", price: 100000, seats: [showtimeSeatUuid(1, "07")], tid: "52220001-2222-4222-8222-222222222222", qr: "demo-rpt-qr-q1-s1-b1-cancel", status: "cancelled", at: d2(10, 1), cancelAt: d2(11, 0) },
    { id: "64440001-4444-4444-8444-444444444444", b: 3, s: 1, type: "vip", label: "B1", price: 120000, seats: [showtimeSeatUuid(2, "07")], tid: "54440001-4444-4444-8444-444444444444", qr: "demo-rpt-qr-q1-s2-b1", status: "valid", at: d1(15, 1) },
    { id: "64440002-4444-4444-8444-444444444444", b: 3, s: 1, type: "couple", label: "C1-C2", price: 220000, seats: [showtimeSeatUuid(2, "09"), showtimeSeatUuid(2, "10")], tid: "54440002-4444-4444-8444-444444444444", qr: "demo-rpt-qr-q1-s2-c1c2", status: "valid", at: d1(15, 1) },
    { id: "65550001-5555-4555-8555-555555555555", b: 4, s: 1, type: "regular", label: "A1", price: 95000, seats: [showtimeSeatUuid(2, "01")], tid: "55550001-5555-4555-8555-555555555555", qr: "demo-rpt-qr-q1-s2-a1-cancel", status: "cancelled", at: d1(13, 1), cancelAt: d1(14, 0) },
    { id: "66660001-6666-4666-8666-666666666666", b: 5, s: 3, type: "regular", label: "A1", price: 75000, seats: [showtimeSeatUuid(4, "01")], tid: "56660001-6666-4666-8666-666666666666", qr: "demo-rpt-qr-td-s4-a1", status: "valid", at: d1(12, 1) },
    { id: "66660002-6666-4666-8666-666666666666", b: 5, s: 3, type: "regular", label: "A2", price: 75000, seats: [showtimeSeatUuid(4, "02")], tid: "56660002-6666-4666-8666-666666666666", qr: "demo-rpt-qr-td-s4-a2", status: "valid", at: d1(12, 1) },
    { id: "66660003-6666-4666-8666-666666666666", b: 5, s: 3, type: "vip", label: "B1", price: 100000, seats: [showtimeSeatUuid(4, "07")], tid: "56660003-6666-4666-8666-666666666666", qr: "demo-rpt-qr-td-s4-b1", status: "valid", at: d1(12, 1) },
  ];

  await knex("seat_selections")
    .insert(
      selectionDefs.map((sel) => ({
        id: sel.id,
        booking_id: DEMO_REPORTING_BOOKING_IDS[sel.b],
        price_table_id: priceTableId,
        seat_type: sel.type,
        unit_label: sel.label,
        unit_price_vnd: sel.price,
        is_active: sel.status !== "cancelled",
      })),
    )
    .onConflict("id")
    .ignore();

  await knex("seat_selection_items")
    .insert(
      selectionDefs.flatMap((sel) =>
        sel.seats.map((showtimeSeatId) => ({
          seat_selection_id: sel.id,
          showtime_seat_id: showtimeSeatId,
        })),
      ),
    )
    .onConflict(["seat_selection_id", "showtime_seat_id"])
    .ignore();

  await knex("tickets")
    .insert(
      selectionDefs.map((sel) => ({
        id: sel.tid,
        booking_id: DEMO_REPORTING_BOOKING_IDS[sel.b],
        showtime_id: DEMO_REPORTING_SHOWTIME_IDS[sel.s],
        seat_selection_id: sel.id,
        qr_token: sel.qr,
        status: sel.status,
        issued_at: sel.at,
        cancelled_at: sel.cancelAt ?? null,
      })),
    )
    .onConflict("id")
    .ignore();
}
