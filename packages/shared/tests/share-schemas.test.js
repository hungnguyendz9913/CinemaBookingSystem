import { describe, expect, it } from "vitest";
import {
  buildMovieDetailPath,
  buildMovieSharePath,
  buildShowtimeSeatsPath,
  buildShowtimeSharePath,
  sanitizePublicHttpsUrl,
} from "../src/domain/index.js";
import {
  publicMovieShareDtoSchema,
  publicShowtimeShareDtoSchema,
  shareIdParamSchema,
} from "../src/schemas/index.js";

const VALID_MOVIE_ID = "11111111-1111-4111-8111-111111111111";
const VALID_SHOWTIME_ID = "22222222-2222-4222-8222-222222222222";
const VALID_CINEMA_ID = "33333333-3333-4333-8333-333333333333";
const VALID_GENRE_ID = "44444444-4444-4444-8444-444444444444";

describe("shareIdParamSchema", () => {
  it("accepts a valid UUID id parameter", () => {
    const parsed = shareIdParamSchema.parse({ id: VALID_MOVIE_ID });
    expect(parsed).toEqual({ id: VALID_MOVIE_ID });
  });

  it("rejects malformed UUIDs and unknown keys", () => {
    expect(shareIdParamSchema.safeParse({ id: "not-a-uuid" }).success).toBe(
      false,
    );
    expect(
      shareIdParamSchema.safeParse({ id: VALID_MOVIE_ID, extra: "1" }).success,
    ).toBe(false);
  });
});

describe("publicMovieShareDtoSchema (strict allowlist)", () => {
  const validMovie = {
    id: VALID_MOVIE_ID,
    title: "Địa Đạo: Mặt Trời Trong Bóng Tối",
    posterUrl:
      "https://res.cloudinary.com/demo/image/upload/v1/movies/poster.jpg",
    genres: [{ id: VALID_GENRE_ID, name: "Lịch sử" }],
    description: "Một câu chuyện về lòng quả cảm.",
    durationMinutes: 128,
  };

  it("accepts allowlisted public movie fields", () => {
    expect(publicMovieShareDtoSchema.parse(validMovie)).toEqual(validMovie);
  });

  it("accepts null posterUrl", () => {
    const parsed = publicMovieShareDtoSchema.parse({
      ...validMovie,
      posterUrl: null,
    });
    expect(parsed.posterUrl).toBeNull();
  });

  it("rejects private, internal, or booking fields outside the allowlist", () => {
    const withInternalFlag = publicMovieShareDtoSchema.safeParse({
      ...validMovie,
      isActive: true,
    });
    expect(withInternalFlag.success).toBe(false);

    const withPii = publicMovieShareDtoSchema.safeParse({
      ...validMovie,
      email: "customer@example.com",
      bookingCode: "CBS-123456",
    });
    expect(withPii.success).toBe(false);
  });
});

describe("publicShowtimeShareDtoSchema (strict allowlist)", () => {
  const validShowtime = {
    id: VALID_SHOWTIME_ID,
    movieId: VALID_MOVIE_ID,
    movieTitle: "Địa Đạo: Mặt Trời Trong Bóng Tối",
    posterUrl:
      "https://res.cloudinary.com/demo/image/upload/v1/movies/poster.jpg",
    cinema: {
      id: VALID_CINEMA_ID,
      name: "Cinema Quận 1",
    },
    roomName: "Phòng 01",
    scheduledStart: "2026-12-25T12:30:00.000Z",
    format: "2d",
    bookable: true,
  };

  it("accepts allowlisted public showtime fields", () => {
    expect(publicShowtimeShareDtoSchema.parse(validShowtime)).toEqual(
      validShowtime,
    );
  });

  it("rejects private, seat-hold, or internal status fields outside the allowlist", () => {
    const withStatus = publicShowtimeShareDtoSchema.safeParse({
      ...validShowtime,
      status: "on_sale",
    });
    expect(withStatus.success).toBe(false);

    const withSeatHold = publicShowtimeShareDtoSchema.safeParse({
      ...validShowtime,
      seatHoldId: "55555555-5555-4555-8555-555555555555",
      customerEmail: "user@example.com",
    });
    expect(withSeatHold.success).toBe(false);
  });
});

describe("public share path builders and HTTPS URL sanitizer", () => {
  it("builds concrete SSR share paths and CSR deep-link paths", () => {
    expect(buildMovieSharePath(VALID_MOVIE_ID)).toBe(
      `/share/movies/${VALID_MOVIE_ID}`,
    );
    expect(buildShowtimeSharePath(VALID_SHOWTIME_ID)).toBe(
      `/share/showtimes/${VALID_SHOWTIME_ID}`,
    );
    expect(buildMovieDetailPath(VALID_MOVIE_ID)).toBe(
      `/movies/${VALID_MOVIE_ID}`,
    );
    expect(buildShowtimeSeatsPath(VALID_SHOWTIME_ID)).toBe(
      `/showtimes/${VALID_SHOWTIME_ID}/seats`,
    );
  });

  it("accepts valid https URLs and rejects unsafe or malformed URLs", () => {
    expect(
      sanitizePublicHttpsUrl(
        "  https://res.cloudinary.com/demo/image/upload/v1/poster.jpg  ",
      ),
    ).toBe("https://res.cloudinary.com/demo/image/upload/v1/poster.jpg");
    expect(sanitizePublicHttpsUrl("http://example.com/poster.jpg")).toBeNull();
    expect(sanitizePublicHttpsUrl("javascript:alert(1)")).toBeNull();
    expect(
      sanitizePublicHttpsUrl("data:text/html,<script>alert(1)</script>"),
    ).toBeNull();
    expect(
      sanitizePublicHttpsUrl("https://example.com/poster.jpg\nInjected"),
    ).toBeNull();
    expect(sanitizePublicHttpsUrl(null)).toBeNull();
    expect(sanitizePublicHttpsUrl("")).toBeNull();
  });
});
