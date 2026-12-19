/**
 * Showtimes table: `showtimes`.
 * Depends on `movies` (202612190001) and `screening_rooms`/`seat_map_versions` (202612170005–0006 from #32).
 * Matches doc/database-design.md §§2.4, 5.1, 6.1 and DB-REV-02 baseline (`M-01`).
 * Relies on `btree_gist` extension provisioned on `core_db` in `docker/postgres/init.sql`.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE showtimes (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      movie_id UUID NOT NULL,
      screening_room_id UUID NOT NULL,
      seat_map_version_id UUID NOT NULL,
      format VARCHAR(10) NOT NULL,
      scheduled_start TIMESTAMPTZ NOT NULL,
      seat_version BIGINT NOT NULL DEFAULT 0,
      scheduled_end TIMESTAMPTZ NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'draft',
      created_by UUID NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_showtimes_movie
        FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE RESTRICT,
      CONSTRAINT fk_showtimes_screening_room
        FOREIGN KEY (screening_room_id) REFERENCES screening_rooms(id) ON DELETE RESTRICT,
      CONSTRAINT fk_showtimes_seat_map_version
        FOREIGN KEY (seat_map_version_id) REFERENCES seat_map_versions(id) ON DELETE RESTRICT,
      CONSTRAINT fk_showtimes_created_by
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
      CONSTRAINT chk_showtimes_format CHECK (format IN ('2d', '3d', 'imax')),
      CONSTRAINT chk_showtimes_seat_version CHECK (seat_version >= 0),
      CONSTRAINT chk_showtimes_end_after_start CHECK (scheduled_end > scheduled_start),
      CONSTRAINT chk_showtimes_status CHECK (status IN ('draft', 'on_sale', 'started', 'completed')),
      CONSTRAINT excl_showtimes_room_overlap EXCLUDE USING gist (
        screening_room_id WITH =,
        tstzrange(scheduled_start, scheduled_end, '[)') WITH &&
      )
    );

    CREATE INDEX idx_showtimes_movie_start
      ON showtimes (movie_id, scheduled_start);

    CREATE INDEX idx_showtimes_room_start
      ON showtimes (screening_room_id, scheduled_start);

    CREATE INDEX idx_showtimes_status_start
      ON showtimes (status, scheduled_start);

    CREATE INDEX idx_showtimes_layout_version
      ON showtimes (seat_map_version_id);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS showtimes;`);
}
