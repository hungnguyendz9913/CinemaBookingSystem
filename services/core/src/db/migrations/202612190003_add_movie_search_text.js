/**
 * Add accent-folded `search_text` generated column and GIN Full-Text index on `movies`.
 * Reuses `normalize_vi_search_text(TEXT)` created in `202612190002_add_genre_search_text.js`.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    ALTER TABLE movies
      ADD COLUMN search_text VARCHAR(255)
      GENERATED ALWAYS AS (normalize_vi_search_text(title)) STORED;

    CREATE INDEX idx_movies_search_tsv
      ON movies USING GIN (to_tsvector('simple', search_text));

    CREATE INDEX idx_movies_search_text
      ON movies (search_text text_pattern_ops);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`
    DROP INDEX IF EXISTS idx_movies_search_text;
    DROP INDEX IF EXISTS idx_movies_search_tsv;
    ALTER TABLE movies DROP COLUMN IF EXISTS search_text;
  `);
}
