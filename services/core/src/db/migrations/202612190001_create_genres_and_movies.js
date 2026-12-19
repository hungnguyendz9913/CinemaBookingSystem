/**
 * Movie catalog tables: genres, movies, and movie_genres.
 * Matches doc/database-design.md §§2.3, 6.1, 7 (DB-REV-03) and approved decisions:
 *   - M-02: ON DELETE RESTRICT on both movie_genres foreign keys (no hard delete per BR-106).
 *   - M-03: Case-insensitive uniqueness on genres.name via uq_genres_lower_name (LOWER(name)),
 *           preserving original display casing in genres.name.
 * @param {import("knex").Knex} knex
 */
export async function up(knex) {
  await knex.raw(`
    CREATE TABLE genres (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(100) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX uq_genres_lower_name
      ON genres (LOWER(name));
  `);

  await knex.raw(`
    CREATE TABLE movies (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      title VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      poster_url VARCHAR(500) NULL,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT chk_movies_duration_positive CHECK (duration_minutes > 0)
    );

    CREATE INDEX idx_movies_title_id
      ON movies (title, id);

    CREATE INDEX idx_movies_active_title_id
      ON movies (is_active, title, id);
  `);

  await knex.raw(`
    CREATE TABLE movie_genres (
      movie_id UUID NOT NULL,
      genre_id UUID NOT NULL,
      PRIMARY KEY (movie_id, genre_id),
      CONSTRAINT fk_movie_genres_movie
        FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE RESTRICT,
      CONSTRAINT fk_movie_genres_genre
        FOREIGN KEY (genre_id) REFERENCES genres(id) ON DELETE RESTRICT
    );

    CREATE INDEX idx_movie_genres_genre_movie
      ON movie_genres (genre_id, movie_id);
  `);
}

/**
 * @param {import("knex").Knex} knex
 */
export async function down(knex) {
  await knex.raw(`DROP TABLE IF EXISTS movie_genres;`);
  await knex.raw(`DROP TABLE IF EXISTS movies;`);
  await knex.raw(`DROP TABLE IF EXISTS genres;`);
}
