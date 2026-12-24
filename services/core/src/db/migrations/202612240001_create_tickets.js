/**
 * Electronic tickets table (doc/database-design.md §§2.5, 5.1; FR-08, BR-46, DEC-07).
 * @param {import("knex").Knex} db
 */
export async function up(db) {
  await db.raw(`
    CREATE TABLE tickets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT,
      seat_selection_id UUID NOT NULL REFERENCES seat_selections(id) ON DELETE RESTRICT,
      qr_token VARCHAR(128) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'checked_in', 'cancelled')),
      issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      cancelled_at TIMESTAMPTZ NULL,
      CONSTRAINT uq_tickets_qr UNIQUE (qr_token),
      CONSTRAINT uq_tickets_selection UNIQUE (seat_selection_id),
      CONSTRAINT chk_tickets_cancelled_at CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)
    );

    CREATE INDEX idx_tickets_booking ON tickets (booking_id);
    CREATE INDEX idx_tickets_showtime ON tickets (showtime_id);
  `);
}

/**
 * @param {import("knex").Knex} db
 */
export async function down(db) {
  await db.raw(`
    LOCK TABLE tickets IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS (SELECT FROM tickets) THEN
        RAISE EXCEPTION 'Cannot discard issued electronic tickets';
      END IF;
    END $$;
    DROP TABLE tickets;
  `);
}
