/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE seat_maps (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      screening_room_id UUID NOT NULL UNIQUE REFERENCES screening_rooms(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    INSERT INTO seat_maps (screening_room_id) SELECT id FROM screening_rooms;

    CREATE TABLE seat_map_versions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      seat_map_id UUID NOT NULL REFERENCES seat_maps(id) ON DELETE RESTRICT,
      version_number INTEGER NOT NULL CHECK (version_number >= 1),
      is_current BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (seat_map_id, version_number)
    );
    CREATE UNIQUE INDEX uq_seat_map_current_version
      ON seat_map_versions (seat_map_id) WHERE is_current = TRUE;

    CREATE TABLE seats (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      seat_map_version_id UUID NOT NULL REFERENCES seat_map_versions(id) ON DELETE RESTRICT,
      row_label VARCHAR(10) NOT NULL,
      seat_number INTEGER NOT NULL,
      seat_label VARCHAR(20) NOT NULL,
      segment_index INTEGER NOT NULL CHECK (segment_index >= 0),
      segment_order INTEGER NOT NULL CHECK (segment_order >= 0),
      grid_x INTEGER NOT NULL CHECK (grid_x >= 0),
      grid_y INTEGER NOT NULL CHECK (grid_y >= 0),
      seat_type VARCHAR(20) NOT NULL CHECK (seat_type IN ('regular', 'vip', 'couple')),
      couple_group_key VARCHAR(30),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      CONSTRAINT chk_seats_couple_key CHECK (
        (seat_type = 'couple' AND couple_group_key IS NOT NULL)
        OR (seat_type IN ('regular', 'vip') AND couple_group_key IS NULL)
      )
    );
    CREATE UNIQUE INDEX uq_seats_version_label
      ON seats (seat_map_version_id, seat_label) WHERE is_active = TRUE;
    CREATE UNIQUE INDEX uq_seats_version_grid
      ON seats (seat_map_version_id, row_label, grid_x) WHERE is_active = TRUE;
  `);
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.schema.dropTable("seats");
  await knex.schema.dropTable("seat_map_versions");
  await knex.schema.dropTable("seat_maps");
}
