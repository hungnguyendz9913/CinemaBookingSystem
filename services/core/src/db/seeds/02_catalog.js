const DEFAULT_CLOUD_NAME =
  process.env.CLOUDINARY_CLOUD_NAME?.trim() || "local-dev-cinema";

export const DEMO_GENRES = [
  { id: "bbbb1111-1111-4111-8111-111111111111", name: "Hành động" },
  { id: "bbbb2222-2222-4222-8222-222222222222", name: "Tâm lý" },
  { id: "bbbb3333-3333-4333-8333-333333333333", name: "Hoạt hình" },
];

export const DEMO_MOVIES = [
  {
    id: "cccc1111-1111-4111-8111-111111111111",
    title: "Dòng Sông Ký Ức",
    description: "Hành trình trở về miền Tây tìm lại ký ức tuổi thơ.",
    duration_minutes: 112,
    poster_url: `https://res.cloudinary.com/${DEFAULT_CLOUD_NAME}/image/upload/v1734567890/posters/dong-song-ky-uc.jpg`,
    is_active: true,
    genreIds: [DEMO_GENRES[1].id],
  },
  {
    id: "cccc2222-2222-4222-8222-222222222222",
    title: "Biệt Đội Ánh Sáng",
    description: "Nhiệm vụ giải cứu thành phố trước cơn bão điện từ.",
    duration_minutes: 128,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[0].id, DEMO_GENRES[2].id],
  },
  {
    id: "cccc3333-3333-4333-8333-333333333333",
    title: "Phim Lưu Trữ Mùa Cũ",
    description: "Bộ phim mẫu ở trạng thái đã lưu trữ phục vụ kiểm thử.",
    duration_minutes: 95,
    poster_url: null,
    is_active: false,
    genreIds: [DEMO_GENRES[1].id],
  },
];

/**
 * Idempotent catalog seed (OPS-04).
 * Seeds local/test genres, movies, and movie_genres only when DEMO_SEED_ENABLED=true outside production.
 * @param {import("knex").Knex} knex
 */
export async function seed(knex) {
  const demoSeedEnabled =
    process.env.DEMO_SEED_ENABLED === "true" &&
    process.env.NODE_ENV !== "production";

  if (!demoSeedEnabled) {
    return;
  }

  await knex("genres").insert(DEMO_GENRES).onConflict("id").merge(["name"]);

  const movieRows = DEMO_MOVIES.map(({ genreIds: _genreIds, ...movie }) => movie);
  await knex("movies")
    .insert(movieRows)
    .onConflict("id")
    .merge(["title", "description", "duration_minutes", "poster_url", "is_active"]);

  const associations = DEMO_MOVIES.flatMap((movie) =>
    movie.genreIds.map((genreId) => ({
      movie_id: movie.id,
      genre_id: genreId,
    })),
  );

  if (associations.length > 0) {
    await knex("movie_genres")
      .insert(associations)
      .onConflict(["movie_id", "genre_id"])
      .ignore();
  }
}
