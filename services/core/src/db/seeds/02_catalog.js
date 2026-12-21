const DEFAULT_CLOUD_NAME =
  process.env.CLOUDINARY_CLOUD_NAME?.trim() || "local-dev-cinema";

export const DEMO_GENRES = [
  { id: "bbbb1111-1111-4111-8111-111111111111", name: "Hành động" },
  { id: "bbbb2222-2222-4222-8222-222222222222", name: "Tâm lý" },
  { id: "bbbb3333-3333-4333-8333-333333333333", name: "Hoạt hình" },
  { id: "bbbb4444-4444-4444-8444-444444444444", name: "Viễn tưởng" },
  { id: "bbbb5555-5555-4555-8555-555555555555", name: "Hài hước" },
];

export const DEMO_MOVIES = [
  {
    id: "cccc1111-1111-4111-8111-111111111111",
    title: "Dòng Sông Ký Ức",
    description: [
      "Hành trình trở về miền Tây tìm lại ký ức tuổi thơ sau hơn mười lăm năm xa quê của Minh — một nhạc sĩ trẻ đang tìm kiếm cảm hứng giữa nhịp sống hối hả.",
      "Từ chuyến phà sớm ngang qua dòng sông phù sa đỏ nặng, anh tình cờ gặp lại những người bạn cũ bên bến nước xưa, lắng nghe lại tiếng rao hàng quen thuộc và những giai điệu đờn ca tài tử vang lên mỗi chiều tà dưới rặng dừa xanh.",
      "Từng mảnh ghép quá khứ dần hiện ra qua những trang nhật ký ố màu thời gian của người ông quá cố, giúp Minh hiểu hơn giá trị của gia đình, sự tha thứ và lý do anh chưa bao giờ thực sự rời xa quê hương mình.",
    ].join("\n\n"),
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
  {
    id: "cccc0004-0000-4000-8000-000000000004",
    title: "Chuyến Tàu Hoàng Hôn",
    description: "Những mảnh đời tình cờ gặp nhau trên chuyến tàu xuyên đêm.",
    duration_minutes: 108,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[1].id],
  },
  {
    id: "cccc0005-0000-4000-8000-000000000005",
    title: "Mùa Hè Năm Ấy",
    description: "Kỷ niệm tuổi học trò rực rỡ tại thị trấn ven biển.",
    duration_minutes: 104,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[1].id, DEMO_GENRES[4].id],
  },
  {
    id: "cccc0006-0000-4000-8000-000000000006",
    title: "Thành Phố Không Ngủ",
    description: "Cuộc truy đuổi nghẹt thở qua các khu phố rực ánh đèn neon.",
    duration_minutes: 122,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[0].id],
  },
  {
    id: "cccc0007-0000-4000-8000-000000000007",
    title: "Giai Điệu Phố Cổ",
    description: "Câu chuyện về nghệ sĩ đường phố theo đuổi ước mơ âm nhạc.",
    duration_minutes: 115,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[1].id],
  },
  {
    id: "cccc0008-0000-4000-8000-000000000008",
    title: "Hành Tinh Xanh",
    description: "Chuyến thám hiểm không gian tìm nguồn năng lượng mới cho Trái Đất.",
    duration_minutes: 136,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[3].id, DEMO_GENRES[0].id],
  },
  {
    id: "cccc0009-0000-4000-8000-000000000009",
    title: "Người Giữ Hải Đăng",
    description: "Cuộc sống bình dị nhưng đầy thử thách trên hòn đảo xa bờ.",
    duration_minutes: 110,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[1].id],
  },
  {
    id: "cccc0010-0000-4000-8000-000000000010",
    title: "Đêm Trắng Sài Gòn",
    description: "Hành trình phá án căng thẳng kéo dài suốt 24 giờ.",
    duration_minutes: 119,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[0].id],
  },
  {
    id: "cccc0011-0000-4000-8000-000000000011",
    title: "Cánh Đồng Gió",
    description: "Bộ phim hoạt hình ấm áp về tình bạn giữa cậu bé và chú diều giấy.",
    duration_minutes: 98,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[2].id],
  },
  {
    id: "cccc0012-0000-4000-8000-000000000012",
    title: "Bí Mật Rừng Sâu",
    description: "Nhóm bạn trẻ lạc vào thung lũng cổ đại chứa nhiều điều kỳ thú.",
    duration_minutes: 106,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[2].id, DEMO_GENRES[3].id],
  },
  {
    id: "cccc0013-0000-4000-8000-000000000013",
    title: "Vũ Điệu Ánh Trăng",
    description: "Tình huống dở khóc dở cười tại lễ hội khiêu vũ mùa thu.",
    duration_minutes: 101,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[4].id],
  },
  {
    id: "cccc0014-0000-4000-8000-000000000014",
    title: "Ngày Mai Nắng Lên",
    description: "Gia đình nhỏ vượt qua biến cố để dựng lại tiệm bánh truyền thống.",
    duration_minutes: 114,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[1].id, DEMO_GENRES[4].id],
  },
  {
    id: "cccc0015-0000-4000-8000-000000000015",
    title: "Khu Vườn Bí Ẩn",
    description: "Cuộc phiêu lưu kỳ ảo sau cánh cửa gỗ phủ rêu xanh.",
    duration_minutes: 102,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[2].id, DEMO_GENRES[3].id],
  },
  {
    id: "cccc0016-0000-4000-8000-000000000016",
    title: "Cuộc Đua Xuyên Đêm",
    description: "Tay lái trẻ đối mặt chặng đua quyết định dưới cơn mưa tầm tã.",
    duration_minutes: 125,
    poster_url: null,
    is_active: true,
    genreIds: [DEMO_GENRES[0].id],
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
