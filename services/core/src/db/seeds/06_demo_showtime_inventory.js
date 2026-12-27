import { DEMO_SHOWTIME_IDS } from "./03_venue_and_showtimes.js";

/**
 * Fill missing seat inventory for upcoming demo showtimes from the active seats of their pinned layout,
 * as showtime creation does. This seed must stay last. The booking fixtures add layout seats and
 * insert booked rows with conflict-ignore, so rows filled earlier would leave those seats available.
 * Past showtimes are skipped because reports count every inventory row as capacity (BR-97).
 * Existing held and booked rows are never changed.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  const demoSeedEnabled =
    process.env.DEMO_SEED_ENABLED === "true" &&
    process.env.NODE_ENV !== "production";

  if (!demoSeedEnabled) {
    return;
  }

  await knex.raw(
    `
      INSERT INTO showtime_seats (showtime_id, seat_id)
      SELECT s.id, seat.id
      FROM showtimes s
      JOIN seats seat ON seat.seat_map_version_id = s.seat_map_version_id AND seat.is_active
      WHERE s.id = ANY(?::uuid[])
        AND s.status IN ('draft', 'on_sale')
        AND s.scheduled_start > clock_timestamp()
      ON CONFLICT (showtime_id, seat_id) DO NOTHING
    `,
    [[...DEMO_SHOWTIME_IDS]],
  );
}
