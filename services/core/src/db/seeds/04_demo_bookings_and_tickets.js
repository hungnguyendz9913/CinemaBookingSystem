import { createHash } from "node:crypto";
import { DEMO_USERS } from "./01_roles_and_demo_users.js";
import { DEMO_SHOWTIME_IDS } from "./03_venue_and_showtimes.js";

const CUSTOMER_USER_ID = DEMO_USERS[0].id;

export const DEMO_CHECKIN_SHOWTIME_IDS = Object.freeze({
  Q1_ON_SALE: DEMO_SHOWTIME_IDS[2],
  Q1_OTHER_ON_SALE: DEMO_SHOWTIME_IDS[6],
  Q1_PAST_CUTOFF: DEMO_SHOWTIME_IDS[0],
  TD_ON_SALE: DEMO_SHOWTIME_IDS[9],
});

/**
 * Deterministic seat templates in rows B-E so they never collide with room seed's row A (A1).
 */
export const DEMO_CHECKIN_SEATS = Object.freeze([
  {
    row_label: "B",
    seat_number: 1,
    seat_label: "B1",
    segment_index: 0,
    segment_order: 0,
    grid_x: 0,
    grid_y: 1,
    seat_type: "regular",
    couple_group_key: null,
  },
  {
    row_label: "C",
    seat_number: 1,
    seat_label: "C1",
    segment_index: 0,
    segment_order: 0,
    grid_x: 0,
    grid_y: 2,
    seat_type: "vip",
    couple_group_key: null,
  },
  {
    row_label: "D",
    seat_number: 1,
    seat_label: "D1",
    segment_index: 0,
    segment_order: 0,
    grid_x: 0,
    grid_y: 3,
    seat_type: "couple",
    couple_group_key: "D1-D2",
  },
  {
    row_label: "D",
    seat_number: 2,
    seat_label: "D2",
    segment_index: 0,
    segment_order: 1,
    grid_x: 1,
    grid_y: 3,
    seat_type: "couple",
    couple_group_key: "D1-D2",
  },
  {
    row_label: "E",
    seat_number: 1,
    seat_label: "E1",
    segment_index: 0,
    segment_order: 0,
    grid_x: 0,
    grid_y: 4,
    seat_type: "regular",
    couple_group_key: null,
  },
]);

export const DEMO_CHECKIN_QR_TOKENS = Object.freeze({
  Q1_REGULAR_VALID: "tkt_demo_q1_regular_valid",
  Q1_VIP_VALID: "tkt_demo_q1_vip_valid",
  Q1_COUPLE_VALID: "tkt_demo_q1_couple_valid",
  Q1_REGULAR_CANCELLED: "tkt_demo_q1_regular_cancelled",
  Q1_OTHER_SHOWTIME: "tkt_demo_q1_other_showtime",
  Q1_PAST_CUTOFF: "tkt_demo_q1_past_cutoff",
  TD_REGULAR_VALID: "tkt_demo_td_regular_valid",
});

const BOOKING_IDS = Object.freeze({
  Q1_CONFIRMED: "b1111111-1111-4111-8111-111111111111",
  Q1_CANCELLED: "b2222222-2222-4222-8222-222222222222",
  Q1_OTHER: "b3333333-3333-4333-8333-333333333333",
  Q1_PAST: "b4444444-4444-4444-8444-444444444444",
  TD_CONFIRMED: "b5555555-5555-4555-8555-555555555555",
});

const SELECTION_IDS = Object.freeze({
  Q1_REGULAR: "c1111111-1111-4111-8111-111111111111",
  Q1_VIP: "c2222222-2222-4222-8222-222222222222",
  Q1_COUPLE: "c3333333-3333-4333-8333-333333333333",
  Q1_CANCELLED: "c4444444-4444-4444-8444-444444444444",
  Q1_OTHER: "c5555555-5555-4555-8555-555555555555",
  Q1_PAST: "c6666666-6666-4666-8666-666666666666",
  TD_REGULAR: "c7777777-7777-4777-8777-777777777777",
});

const TICKET_IDS = Object.freeze({
  Q1_REGULAR: "d1111111-1111-4111-8111-000000000001",
  Q1_VIP: "d1111111-1111-4111-8111-000000000002",
  Q1_COUPLE: "d1111111-1111-4111-8111-000000000003",
  Q1_CANCELLED: "d1111111-1111-4111-8111-000000000004",
  Q1_OTHER: "d1111111-1111-4111-8111-000000000005",
  Q1_PAST: "d1111111-1111-4111-8111-000000000006",
  TD_REGULAR: "d1111111-1111-4111-8111-000000000007",
});

/**
 * Build deterministic demo bookings, seat selections, selection items, and tickets for check-in testing.
 * Keeps `DEMO_SHOWTIME_IDS[1]` completely untouched so public discovery/share seat tests remain invariant.
 * @param {Date} now
 */
export function buildDemoCheckInFixtures(now = new Date()) {
  const issuedAtBase = now.getTime();
  const guestTokenHash = createHash("sha256")
    .update("demo-guest-checkin-fixture")
    .digest("hex");

  const bookings = [
    {
      id: BOOKING_IDS.Q1_CONFIRMED,
      booking_code: "CHKQ1VALID01",
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      user_id: CUSTOMER_USER_ID,
      checkout_token_hash: null,
      client_key_hash: null,
      contact_name: "Nguyễn Khách Hàng",
      contact_email: "customer@cinema.local",
      contact_phone: "0901000001",
      status: "confirmed",
      is_locked: true,
      locked_at: new Date(issuedAtBase - 600_000),
      ticket_total_vnd: 390000,
      concession_total_vnd: 0,
      total_amount_vnd: 390000,
      confirming_payment_id: "f1111111-1111-4111-8111-111111111111",
      refund_status: "none",
      cancellation_source: null,
      cancelled_by_user_id: null,
      cancellation_reason: null,
      confirmed_at: new Date(issuedAtBase - 500_000),
      expired_at: null,
      cancelled_at: null,
    },
    {
      id: BOOKING_IDS.Q1_CANCELLED,
      booking_code: "CHKQ1CANC01",
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      user_id: null,
      checkout_token_hash: guestTokenHash,
      client_key_hash: null,
      contact_name: "Trần Khách Hủy",
      contact_email: "cancelled.guest@example.com",
      contact_phone: "0901999888",
      status: "cancelled",
      is_locked: true,
      locked_at: new Date(issuedAtBase - 900_000),
      ticket_total_vnd: 90000,
      concession_total_vnd: 0,
      total_amount_vnd: 90000,
      confirming_payment_id: "f2222222-2222-4222-8222-222222222222",
      refund_status: "required",
      cancellation_source: "booking_code",
      cancelled_by_user_id: null,
      cancellation_reason: null,
      confirmed_at: new Date(issuedAtBase - 800_000),
      expired_at: null,
      cancelled_at: new Date(issuedAtBase - 400_000),
    },
    {
      id: BOOKING_IDS.Q1_OTHER,
      booking_code: "CHKQ1OTHER01",
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_OTHER_ON_SALE,
      user_id: CUSTOMER_USER_ID,
      checkout_token_hash: null,
      client_key_hash: null,
      contact_name: "Nguyễn Khách Hàng",
      contact_email: "customer@cinema.local",
      contact_phone: "0901000001",
      status: "confirmed",
      is_locked: true,
      locked_at: new Date(issuedAtBase - 600_000),
      ticket_total_vnd: 120000,
      concession_total_vnd: 0,
      total_amount_vnd: 120000,
      confirming_payment_id: "f3333333-3333-4333-8333-333333333333",
      refund_status: "none",
      cancellation_source: null,
      cancelled_by_user_id: null,
      cancellation_reason: null,
      confirmed_at: new Date(issuedAtBase - 500_000),
      expired_at: null,
      cancelled_at: null,
    },
    {
      id: BOOKING_IDS.Q1_PAST,
      booking_code: "CHKQ1PAST01",
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_PAST_CUTOFF,
      user_id: CUSTOMER_USER_ID,
      checkout_token_hash: null,
      client_key_hash: null,
      contact_name: "Nguyễn Khách Hàng",
      contact_email: "customer@cinema.local",
      contact_phone: "0901000001",
      status: "confirmed",
      is_locked: true,
      locked_at: new Date(issuedAtBase - 7200_000),
      ticket_total_vnd: 90000,
      concession_total_vnd: 0,
      total_amount_vnd: 90000,
      confirming_payment_id: "f4444444-4444-4444-8444-444444444444",
      refund_status: "none",
      cancellation_source: null,
      cancelled_by_user_id: null,
      cancellation_reason: null,
      confirmed_at: new Date(issuedAtBase - 7000_000),
      expired_at: null,
      cancelled_at: null,
    },
    {
      id: BOOKING_IDS.TD_CONFIRMED,
      booking_code: "CHKTDVALID01",
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.TD_ON_SALE,
      user_id: CUSTOMER_USER_ID,
      checkout_token_hash: null,
      client_key_hash: null,
      contact_name: "Nguyễn Khách Hàng",
      contact_email: "customer@cinema.local",
      contact_phone: "0901000001",
      status: "confirmed",
      is_locked: true,
      locked_at: new Date(issuedAtBase - 600_000),
      ticket_total_vnd: 90000,
      concession_total_vnd: 0,
      total_amount_vnd: 90000,
      confirming_payment_id: "f5555555-5555-4555-8555-555555555555",
      refund_status: "none",
      cancellation_source: null,
      cancelled_by_user_id: null,
      cancellation_reason: null,
      confirmed_at: new Date(issuedAtBase - 500_000),
      expired_at: null,
      cancelled_at: null,
    },
  ];

  const seatSelections = [
    {
      id: SELECTION_IDS.Q1_REGULAR,
      booking_id: BOOKING_IDS.Q1_CONFIRMED,
      price_table_id: null,
      seat_type: "regular",
      unit_label: "B1",
      unit_price_vnd: 90000,
      is_active: true,
    },
    {
      id: SELECTION_IDS.Q1_VIP,
      booking_id: BOOKING_IDS.Q1_CONFIRMED,
      price_table_id: null,
      seat_type: "vip",
      unit_label: "C1",
      unit_price_vnd: 120000,
      is_active: true,
    },
    {
      id: SELECTION_IDS.Q1_COUPLE,
      booking_id: BOOKING_IDS.Q1_CONFIRMED,
      price_table_id: null,
      seat_type: "couple",
      unit_label: "D1-D2",
      unit_price_vnd: 180000,
      is_active: true,
    },
    {
      id: SELECTION_IDS.Q1_CANCELLED,
      booking_id: BOOKING_IDS.Q1_CANCELLED,
      price_table_id: null,
      seat_type: "regular",
      unit_label: "E1",
      unit_price_vnd: 90000,
      is_active: true,
    },
    {
      id: SELECTION_IDS.Q1_OTHER,
      booking_id: BOOKING_IDS.Q1_OTHER,
      price_table_id: null,
      seat_type: "regular",
      unit_label: "B1",
      unit_price_vnd: 120000,
      is_active: true,
    },
    {
      id: SELECTION_IDS.Q1_PAST,
      booking_id: BOOKING_IDS.Q1_PAST,
      price_table_id: null,
      seat_type: "regular",
      unit_label: "B1",
      unit_price_vnd: 90000,
      is_active: true,
    },
    {
      id: SELECTION_IDS.TD_REGULAR,
      booking_id: BOOKING_IDS.TD_CONFIRMED,
      price_table_id: null,
      seat_type: "regular",
      unit_label: "B1",
      unit_price_vnd: 90000,
      is_active: true,
    },
  ];

  const seatSelectionItems = [
    {
      seat_selection_id: SELECTION_IDS.Q1_REGULAR,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_label: "B1",
      booked_by_booking_id: BOOKING_IDS.Q1_CONFIRMED,
    },
    {
      seat_selection_id: SELECTION_IDS.Q1_VIP,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_label: "C1",
      booked_by_booking_id: BOOKING_IDS.Q1_CONFIRMED,
    },
    {
      seat_selection_id: SELECTION_IDS.Q1_COUPLE,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_label: "D1",
      booked_by_booking_id: BOOKING_IDS.Q1_CONFIRMED,
    },
    {
      seat_selection_id: SELECTION_IDS.Q1_COUPLE,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_label: "D2",
      booked_by_booking_id: BOOKING_IDS.Q1_CONFIRMED,
    },
    {
      seat_selection_id: SELECTION_IDS.Q1_CANCELLED,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_label: "E1",
      booked_by_booking_id: null,
    },
    {
      seat_selection_id: SELECTION_IDS.Q1_OTHER,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_OTHER_ON_SALE,
      seat_label: "B1",
      booked_by_booking_id: BOOKING_IDS.Q1_OTHER,
    },
    {
      seat_selection_id: SELECTION_IDS.Q1_PAST,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_PAST_CUTOFF,
      seat_label: "B1",
      booked_by_booking_id: BOOKING_IDS.Q1_PAST,
    },
    {
      seat_selection_id: SELECTION_IDS.TD_REGULAR,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.TD_ON_SALE,
      seat_label: "B1",
      booked_by_booking_id: BOOKING_IDS.TD_CONFIRMED,
    },
  ];

  const tickets = [
    {
      id: TICKET_IDS.Q1_REGULAR,
      booking_id: BOOKING_IDS.Q1_CONFIRMED,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_selection_id: SELECTION_IDS.Q1_REGULAR,
      qr_token: DEMO_CHECKIN_QR_TOKENS.Q1_REGULAR_VALID,
      status: "valid",
      issued_at: new Date(issuedAtBase - 480_000),
      cancelled_at: null,
    },
    {
      id: TICKET_IDS.Q1_VIP,
      booking_id: BOOKING_IDS.Q1_CONFIRMED,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_selection_id: SELECTION_IDS.Q1_VIP,
      qr_token: DEMO_CHECKIN_QR_TOKENS.Q1_VIP_VALID,
      status: "valid",
      issued_at: new Date(issuedAtBase - 470_000),
      cancelled_at: null,
    },
    {
      id: TICKET_IDS.Q1_COUPLE,
      booking_id: BOOKING_IDS.Q1_CONFIRMED,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_selection_id: SELECTION_IDS.Q1_COUPLE,
      qr_token: DEMO_CHECKIN_QR_TOKENS.Q1_COUPLE_VALID,
      status: "valid",
      issued_at: new Date(issuedAtBase - 460_000),
      cancelled_at: null,
    },
    {
      id: TICKET_IDS.Q1_CANCELLED,
      booking_id: BOOKING_IDS.Q1_CANCELLED,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE,
      seat_selection_id: SELECTION_IDS.Q1_CANCELLED,
      qr_token: DEMO_CHECKIN_QR_TOKENS.Q1_REGULAR_CANCELLED,
      status: "cancelled",
      issued_at: new Date(issuedAtBase - 750_000),
      cancelled_at: new Date(issuedAtBase - 400_000),
    },
    {
      id: TICKET_IDS.Q1_OTHER,
      booking_id: BOOKING_IDS.Q1_OTHER,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_OTHER_ON_SALE,
      seat_selection_id: SELECTION_IDS.Q1_OTHER,
      qr_token: DEMO_CHECKIN_QR_TOKENS.Q1_OTHER_SHOWTIME,
      status: "valid",
      issued_at: new Date(issuedAtBase - 450_000),
      cancelled_at: null,
    },
    {
      id: TICKET_IDS.Q1_PAST,
      booking_id: BOOKING_IDS.Q1_PAST,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.Q1_PAST_CUTOFF,
      seat_selection_id: SELECTION_IDS.Q1_PAST,
      qr_token: DEMO_CHECKIN_QR_TOKENS.Q1_PAST_CUTOFF,
      status: "valid",
      issued_at: new Date(issuedAtBase - 6900_000),
      cancelled_at: null,
    },
    {
      id: TICKET_IDS.TD_REGULAR,
      booking_id: BOOKING_IDS.TD_CONFIRMED,
      showtime_id: DEMO_CHECKIN_SHOWTIME_IDS.TD_ON_SALE,
      seat_selection_id: SELECTION_IDS.TD_REGULAR,
      qr_token: DEMO_CHECKIN_QR_TOKENS.TD_REGULAR_VALID,
      status: "valid",
      issued_at: new Date(issuedAtBase - 440_000),
      cancelled_at: null,
    },
  ];

  return { bookings, seatSelections, seatSelectionItems, tickets };
}

/**
 * Idempotent demo booking & ticket seed for SCR-OPS-04 / UC-22 check-in verification.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  const demoSeedEnabled =
    process.env.DEMO_SEED_ENABLED === "true" &&
    process.env.NODE_ENV !== "production";
  if (!demoSeedEnabled) {
    return;
  }

  const targetShowtimeIds = Object.values(DEMO_CHECKIN_SHOWTIME_IDS);
  const showtimes = await knex("showtimes")
    .whereIn("id", targetShowtimeIds)
    .select("id", "seat_map_version_id");
  if (showtimes.length < targetShowtimeIds.length) {
    return;
  }
  const customer = await knex("users")
    .where({ id: CUSTOMER_USER_ID })
    .first("id");
  if (!customer) {
    return;
  }

  const versionIds = [...new Set(showtimes.map((s) => s.seat_map_version_id))];
  const seatRows = [];
  for (const versionId of versionIds) {
    for (const template of DEMO_CHECKIN_SEATS) {
      seatRows.push({ ...template, seat_map_version_id: versionId, is_active: true });
    }
  }
  await knex.raw(
    `
      INSERT INTO seats (
        seat_map_version_id, row_label, seat_number, seat_label,
        segment_index, segment_order, grid_x, grid_y,
        seat_type, couple_group_key, is_active
      )
      SELECT
        v.seat_map_version_id, v.row_label, v.seat_number, v.seat_label,
        v.segment_index, v.segment_order, v.grid_x, v.grid_y,
        v.seat_type, v.couple_group_key, v.is_active
      FROM jsonb_to_recordset(?::jsonb) AS v(
        seat_map_version_id uuid,
        row_label varchar(10),
        seat_number integer,
        seat_label varchar(20),
        segment_index integer,
        segment_order integer,
        grid_x integer,
        grid_y integer,
        seat_type varchar(20),
        couple_group_key varchar(30),
        is_active boolean
      )
      ON CONFLICT (seat_map_version_id, seat_label) WHERE is_active = TRUE DO NOTHING
    `,
    [JSON.stringify(seatRows)],
  );

  const persistedSeats = await knex("seats")
    .whereIn("seat_map_version_id", versionIds)
    .where({ is_active: true })
    .whereIn(
      "seat_label",
      DEMO_CHECKIN_SEATS.map((s) => s.seat_label),
    )
    .select("id", "seat_map_version_id", "seat_label");

  const seatIdByVersionAndLabel = new Map(
    persistedSeats.map((s) => [`${s.seat_map_version_id}:${s.seat_label}`, s.id]),
  );

  const fixtures = buildDemoCheckInFixtures(new Date());
  await knex("bookings").insert(fixtures.bookings).onConflict("id").ignore();
  await knex("seat_selections")
    .insert(fixtures.seatSelections)
    .onConflict("id")
    .ignore();

  const versionByShowtimeId = new Map(
    showtimes.map((s) => [s.id, s.seat_map_version_id]),
  );
  const showtimeSeatRows = [];
  for (const item of fixtures.seatSelectionItems) {
    const versionId = versionByShowtimeId.get(item.showtime_id);
    const seatId = seatIdByVersionAndLabel.get(`${versionId}:${item.seat_label}`);
    if (!seatId) continue;
    showtimeSeatRows.push({
      showtime_id: item.showtime_id,
      seat_id: seatId,
      status: item.booked_by_booking_id ? "booked" : "available",
      active_reservation_id: null,
      confirmed_booking_id: item.booked_by_booking_id,
    });
  }
  await knex("showtime_seats")
    .insert(showtimeSeatRows)
    .onConflict(["showtime_id", "seat_id"])
    .ignore();

  const persistedShowtimeSeats = await knex("showtime_seats as ss")
    .join("seats as s", "s.id", "ss.seat_id")
    .whereIn("ss.showtime_id", targetShowtimeIds)
    .whereIn(
      "s.seat_label",
      DEMO_CHECKIN_SEATS.map((s) => s.seat_label),
    )
    .select("ss.id", "ss.showtime_id", "s.seat_label");
  const showtimeSeatIdByKey = new Map(
    persistedShowtimeSeats.map((row) => [
      `${row.showtime_id}:${row.seat_label}`,
      row.id,
    ]),
  );

  const selectionItems = fixtures.seatSelectionItems
    .map((item) => {
      const showtimeSeatId = showtimeSeatIdByKey.get(
        `${item.showtime_id}:${item.seat_label}`,
      );
      if (!showtimeSeatId) return null;
      return {
        seat_selection_id: item.seat_selection_id,
        showtime_seat_id: showtimeSeatId,
      };
    })
    .filter((item) => item !== null);

  if (selectionItems.length > 0) {
    await knex("seat_selection_items")
      .insert(selectionItems)
      .onConflict(["seat_selection_id", "showtime_seat_id"])
      .ignore();
  }

  await knex("tickets").insert(fixtures.tickets).onConflict("id").ignore();
}
