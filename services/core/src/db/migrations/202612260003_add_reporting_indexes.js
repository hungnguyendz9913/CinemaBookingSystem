/**
 * Partial reporting indexes supporting OPS-12 business reports and statistics
 * (doc/database-design.md §§5.3, 7 DB-REV-05; BR-94 to BR-97).
 *
 * Keeps aggregation queries index-assisted across confirmed bookings, net sold
 * tickets, and booked physical showtime seats without mutating table rows.
 *
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE INDEX idx_bookings_confirmed_showtime_refund
      ON bookings (showtime_id, status, refund_status)
      WHERE confirmed_at IS NOT NULL;

    CREATE INDEX idx_tickets_showtime_net_sales
      ON tickets (showtime_id)
      WHERE status IN ('valid', 'checked_in');

    CREATE INDEX idx_showtime_seats_showtime_booked
      ON showtime_seats (showtime_id)
      WHERE status = 'booked';
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`
    DROP INDEX IF EXISTS idx_showtime_seats_showtime_booked;
    DROP INDEX IF EXISTS idx_tickets_showtime_net_sales;
    DROP INDEX IF EXISTS idx_bookings_confirmed_showtime_refund;
  `);
}
