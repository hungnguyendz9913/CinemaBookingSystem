const VI_FROM =
  "áàảãạăắằẳẵặâấầẩẫậéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵđ" +
  "ÁÀẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÉÈẺẼẸÊẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÚÙỦŨỤƯỨỪỬỮỰÝỲỶỸỴĐ";
const VI_TO =
  "aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd" +
  "aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd";

/**
 * Add accent-folded `search_text` generated column and GIN Full-Text index on `genres`.
 * Uses built-in PostgreSQL 17 SQL functions (`normalize`, `lower`, `translate`, `to_tsvector`)
 * so `core_role` can run without superuser extension privileges.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  if (VI_FROM.length !== VI_TO.length) {
    throw new Error("Vietnamese accent translation tables must match in length");
  }

  await knex.raw(`
    CREATE OR REPLACE FUNCTION normalize_vi_search_text(input TEXT)
    RETURNS TEXT
    LANGUAGE SQL
    IMMUTABLE
    STRICT
    AS $$
      SELECT btrim(
        regexp_replace(
          translate(lower(normalize(input, NFC)), '${VI_FROM}', '${VI_TO}'),
          '[[:space:]]+',
          ' ',
          'g'
        )
      );
    $$;

    ALTER TABLE genres
      ADD COLUMN search_text VARCHAR(100)
      GENERATED ALWAYS AS (normalize_vi_search_text(name)) STORED;

    CREATE INDEX idx_genres_search_tsv
      ON genres USING GIN (to_tsvector('simple', search_text));

    CREATE INDEX idx_genres_search_text
      ON genres (search_text text_pattern_ops);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`
    DROP INDEX IF EXISTS idx_genres_search_text;
    DROP INDEX IF EXISTS idx_genres_search_tsv;
    ALTER TABLE genres DROP COLUMN IF EXISTS search_text;
    DROP FUNCTION IF EXISTS normalize_vi_search_text(TEXT);
  `);
}
