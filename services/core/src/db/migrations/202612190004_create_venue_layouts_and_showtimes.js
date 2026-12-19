/**
 * Minimal venue layout & showtimes tables: screening_rooms, seat_maps, seat_map_versions, and showtimes.
 * Matches doc/database-design.md §§2.3–2.4, §5.1, §6.1 and DB-REV-02 baseline (`M-01`).
 * Relies on `btree_gist` extension provisioned on `core_db` in `docker/postgres/init.sql`.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE screening_rooms (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      cinema_cluster_id UUID NOT NULL,
      name VARCHAR(100) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_screening_rooms_cluster
        FOREIGN KEY (cinema_cluster_id) REFERENCES cinema_clusters(id) ON DELETE RESTRICT,
      CONSTRAINT uq_screening_rooms_cluster_name UNIQUE (cinema_cluster_id, name)
    );
  `);

  await knex.raw(`
    CREATE TABLE seat_maps (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      screening_room_id UUID NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_seat_maps_screening_room
        FOREIGN KEY (screening_room_id) REFERENCES screening_rooms(id) ON DELETE RESTRICT
    );
  `);

  await knex.raw(`
    CREATE TABLE seat_map_versions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      seat_map_id UUID NOT NULL,
      version_number INTEGER NOT NULL,
      is_current BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_seat_map_versions_seat_map
        FOREIGN KEY (seat_map_id) REFERENCES seat_maps(id) ON DELETE RESTRICT,
      CONSTRAINT fk_seat_map_versions_created_by
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT,
      CONSTRAINT chk_seat_map_versions_number CHECK (version_number >= 1),
      CONSTRAINT uq_seat_map_versions_number UNIQUE (seat_map_id, version_number)
    );

    CREATE UNIQUE INDEX uq_seat_map_current_version
      ON seat_map_versions (seat_map_id)
      WHERE is_current = TRUE;
  `);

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
  await knex.raw(`DROP TABLE IF EXISTS seat_map_versions;`);
  await knex.raw(`DROP TABLE IF EXISTS seat_maps;`);
  await knex.raw(`DROP TABLE IF EXISTS screening_rooms;`);
}
