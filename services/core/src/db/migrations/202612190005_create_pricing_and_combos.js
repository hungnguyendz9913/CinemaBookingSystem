/**
 * Pricing & Concession tables: price_tables, holiday_dates, concession_combos.
 * Strictly matches doc/database-design.md §§2.4, 5.1, 6.1 (FR-13, BR-18–24, BR-81–84, BR-106, BR-108, DB-REV-01).
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE price_tables (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(150) NOT NULL,
      cinema_cluster_id UUID NULL REFERENCES cinema_clusters(id) ON DELETE RESTRICT,
      format VARCHAR(10) NULL,
      day_type VARCHAR(20) NULL,
      time_slot VARCHAR(20) NULL,
      regular_price_vnd INTEGER NOT NULL,
      vip_price_vnd INTEGER NOT NULL,
      couple_price_vnd INTEGER NOT NULL,
      priority INTEGER NOT NULL DEFAULT 0,
      valid_from DATE NULL,
      valid_to DATE NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_price_tables_format CHECK (format IN ('2d', '3d', 'imax') OR format IS NULL),
      CONSTRAINT chk_price_tables_day_type CHECK (day_type IN ('weekday', 'weekend', 'holiday') OR day_type IS NULL),
      CONSTRAINT chk_price_tables_time_slot CHECK (time_slot IN ('morning', 'afternoon', 'evening', 'late') OR time_slot IS NULL),
      CONSTRAINT chk_price_tables_regular_price CHECK (regular_price_vnd >= 0),
      CONSTRAINT chk_price_tables_vip_price CHECK (vip_price_vnd >= 0),
      CONSTRAINT chk_price_tables_couple_price CHECK (couple_price_vnd >= 0),
      CONSTRAINT chk_price_tables_valid_dates CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
    );
  `);

  await knex.raw(`
    CREATE INDEX idx_price_tables_active_priority
      ON price_tables (is_active, priority DESC, name, id);
  `);

  await knex.raw(`
    CREATE INDEX idx_price_tables_cluster
      ON price_tables (cinema_cluster_id);
  `);

  await knex.raw(`
    CREATE INDEX idx_price_tables_criteria_active
      ON price_tables (format, day_type, time_slot)
      WHERE is_active = TRUE;
  `);

  await knex.raw(`
    CREATE TABLE holiday_dates (
      holiday_date DATE PRIMARY KEY,
      name VARCHAR(150) NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_by UUID NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await knex.raw(`
    CREATE INDEX idx_holiday_dates_active
      ON holiday_dates (holiday_date)
      WHERE is_active = TRUE;
  `);

  await knex.raw(`
    CREATE TABLE concession_combos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(150) NOT NULL,
      description TEXT NULL,
      unit_price_vnd INTEGER NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_concession_combos_unit_price CHECK (unit_price_vnd >= 0)
    );
  `);

  await knex.raw(`
    CREATE INDEX idx_concession_combos_status_name
      ON concession_combos (is_active, name, id);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS concession_combos;`);
  await knex.raw(`DROP TABLE IF EXISTS holiday_dates;`);
  await knex.raw(`DROP TABLE IF EXISTS price_tables;`);
}
