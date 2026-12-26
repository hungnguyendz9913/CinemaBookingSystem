import {
  DEMO_REPORTING_BOOKING_IDS,
  DEMO_REPORTING_ROOM_IDS,
  DEMO_REPORTING_SHOWTIME_IDS,
} from "../../../src/db/seeds/05_demo_reporting_data.js";

/**
 * Test-only teardown helper cleaning all deterministic reporting demo records in reverse FK order
 * without touching unrelated database rows.
 * @param {import("knex").Knex} knex
 */
export async function cleanupDemoReportingData(knex) {
  const bookingIds = [...DEMO_REPORTING_BOOKING_IDS];
  const showtimeIds = [...DEMO_REPORTING_SHOWTIME_IDS];
  const roomIds = [...DEMO_REPORTING_ROOM_IDS];

  await knex("tickets").whereIn("booking_id", bookingIds).del();
  await knex("concession_selections").whereIn("booking_id", bookingIds).del();
  await knex("seat_selections").whereIn("booking_id", bookingIds).del();
  await knex("booking_payments").whereIn("booking_id", bookingIds).del();
  await knex("showtime_seats").whereIn("showtime_id", showtimeIds).del();
  await knex("bookings").whereIn("id", bookingIds).del();
  await knex("showtimes").whereIn("id", showtimeIds).del();

  const seatMaps = await knex("seat_maps")
    .whereIn("screening_room_id", roomIds)
    .select("id");
  const seatMapIds = seatMaps.map((row) => row.id);
  if (seatMapIds.length > 0) {
    const versions = await knex("seat_map_versions")
      .whereIn("seat_map_id", seatMapIds)
      .select("id");
    const versionIds = versions.map((row) => row.id);
    if (versionIds.length > 0) {
      await knex("seats").whereIn("seat_map_version_id", versionIds).del();
      await knex("seat_map_versions").whereIn("id", versionIds).del();
    }
    await knex("seat_maps").whereIn("id", seatMapIds).del();
  }

  await knex("screening_rooms").whereIn("id", roomIds).del();
}
