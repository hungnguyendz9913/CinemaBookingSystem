/**
 * Shared scheduling and booking tables (database-design.md §§2.4–2.5).
 * The pricing migration owns the seat_selections.price_table_id foreign key.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE bookings (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_code VARCHAR(32) NOT NULL UNIQUE,
      showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT,
      user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
      checkout_token_hash VARCHAR(128),
      client_key_hash VARCHAR(128),
      contact_name VARCHAR(150),
      contact_email VARCHAR(255),
      contact_phone VARCHAR(30),
      status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','expired','cancelled')),
      is_locked BOOLEAN NOT NULL DEFAULT FALSE,
      locked_at TIMESTAMPTZ,
      ticket_total_vnd BIGINT NOT NULL DEFAULT 0 CHECK (ticket_total_vnd >= 0),
      concession_total_vnd BIGINT NOT NULL DEFAULT 0 CHECK (concession_total_vnd >= 0),
      total_amount_vnd BIGINT NOT NULL DEFAULT 0 CHECK (total_amount_vnd = ticket_total_vnd + concession_total_vnd),
      confirming_payment_id UUID UNIQUE,
      refund_status VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (refund_status IN ('none','required','completed')),
      cancellation_source VARCHAR(20) CHECK (cancellation_source IN ('booking_code','customer_owner','admin')),
      cancelled_by_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
      cancellation_reason VARCHAR(255),
      confirmed_at TIMESTAMPTZ,
      expired_at TIMESTAMPTZ,
      cancelled_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_bookings_guest_token CHECK (user_id IS NOT NULL OR checkout_token_hash IS NOT NULL),
      CONSTRAINT chk_bookings_confirming_payment CHECK (
        (status IN ('confirmed','cancelled')) = (confirming_payment_id IS NOT NULL)
      ),
      CONSTRAINT chk_bookings_lock CHECK ((NOT is_locked OR locked_at IS NOT NULL) AND (status <> 'confirmed' OR is_locked)),
      CONSTRAINT chk_bookings_refund_scope CHECK (refund_status = 'none' OR status = 'cancelled'),
      CONSTRAINT chk_bookings_status_timestamps CHECK (
        (status NOT IN ('confirmed','cancelled') OR confirmed_at IS NOT NULL)
        AND (status <> 'expired' OR expired_at IS NOT NULL)
        AND (status <> 'cancelled' OR cancelled_at IS NOT NULL)
      ),
      CONSTRAINT chk_bookings_cancellation_audit CHECK (
        (status = 'cancelled') = (cancellation_source IS NOT NULL)
        AND (cancellation_source IS DISTINCT FROM 'admin' OR
          (cancelled_by_user_id IS NOT NULL AND coalesce(length(btrim(cancellation_reason)), 0) BETWEEN 1 AND 255))
        AND (cancellation_source IS DISTINCT FROM 'customer_owner' OR cancelled_by_user_id IS NOT NULL)
      )
    );
    CREATE INDEX idx_bookings_showtime_status ON bookings (showtime_id, status);

    CREATE TABLE seat_reservations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT,
      status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','consumed','expired','released')),
      expires_at TIMESTAMPTZ NOT NULL,
      closed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX uq_active_hold_per_booking ON seat_reservations (booking_id) WHERE status = 'active';
    CREATE INDEX idx_reservations_status_exp ON seat_reservations (status, expires_at);
    CREATE INDEX idx_reservations_showtime_status ON seat_reservations (showtime_id, status);
    CREATE INDEX idx_reservations_booking ON seat_reservations (booking_id);

    CREATE TABLE showtime_seats (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      showtime_id UUID NOT NULL REFERENCES showtimes(id) ON DELETE RESTRICT,
      seat_id UUID NOT NULL REFERENCES seats(id) ON DELETE RESTRICT,
      status VARCHAR(20) NOT NULL DEFAULT 'available',
      active_reservation_id UUID REFERENCES seat_reservations(id) ON DELETE RESTRICT,
      confirmed_booking_id UUID REFERENCES bookings(id) ON DELETE RESTRICT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT uq_showtime_seats_pair UNIQUE (showtime_id, seat_id),
      CONSTRAINT chk_showtime_seats_ownership CHECK (
        (status = 'available' AND active_reservation_id IS NULL AND confirmed_booking_id IS NULL)
        OR (status = 'held' AND active_reservation_id IS NOT NULL AND confirmed_booking_id IS NULL)
        OR (status = 'booked' AND active_reservation_id IS NULL AND confirmed_booking_id IS NOT NULL)
      )
    );
    CREATE INDEX idx_showtime_seats_showtime ON showtime_seats (showtime_id, status);
    CREATE INDEX idx_showtime_seats_active_res ON showtime_seats (active_reservation_id) WHERE active_reservation_id IS NOT NULL;
    CREATE INDEX idx_showtime_seats_confirmed_bkg ON showtime_seats (confirmed_booking_id) WHERE confirmed_booking_id IS NOT NULL;

    CREATE TABLE seat_reservation_items (
      seat_reservation_id UUID NOT NULL REFERENCES seat_reservations(id) ON DELETE CASCADE,
      showtime_seat_id UUID NOT NULL REFERENCES showtime_seats(id) ON DELETE RESTRICT,
      PRIMARY KEY (seat_reservation_id, showtime_seat_id)
    );
    CREATE INDEX idx_seat_reservation_items_showtime_seat ON seat_reservation_items (showtime_seat_id);

    CREATE TABLE seat_selections (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
      price_table_id UUID,
      seat_type VARCHAR(20) NOT NULL CHECK (seat_type IN ('regular','vip','couple')),
      unit_label VARCHAR(30) NOT NULL,
      unit_price_vnd INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_vnd >= 0),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX idx_seat_selections_booking ON seat_selections (booking_id);

    CREATE TABLE seat_selection_items (
      seat_selection_id UUID NOT NULL REFERENCES seat_selections(id) ON DELETE CASCADE,
      showtime_seat_id UUID NOT NULL REFERENCES showtime_seats(id) ON DELETE RESTRICT,
      PRIMARY KEY (seat_selection_id, showtime_seat_id)
    );
    CREATE INDEX idx_seat_selection_items_showtime_seat ON seat_selection_items (showtime_seat_id);
  `);
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.raw(`
    DROP TABLE seat_selection_items, seat_selections, seat_reservation_items,
      showtime_seats, seat_reservations, bookings;
  `);
}
