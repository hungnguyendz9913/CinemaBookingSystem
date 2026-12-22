import { describe, expect, it, vi } from "vitest";
import { createPublicShareService } from "../../src/services/public-share-service.js";

const APP_ORIGIN = "https://cinema.example.com";
const MOVIE_ID = "11111111-1111-4111-8111-111111111111";
const SHOWTIME_ID = "22222222-2222-4222-8222-222222222222";
const CINEMA_ID = "33333333-3333-4333-8333-333333333333";
const GENRE_ID = "44444444-4444-4444-8444-444444444444";

describe("createPublicShareService", () => {
  function createHarness(overrides = {}) {
    const publicDiscoveryRepository = {
      findPublicMovieById: vi.fn(),
      findPublicShowtimeById: vi.fn(),
      ...overrides,
    };
    const service = createPublicShareService({
      publicDiscoveryRepository,
      appOrigin: APP_ORIGIN,
    });
    return { service, publicDiscoveryRepository };
  }

  describe("getMovieSharePage", () => {
    const movieRow = {
      id: MOVIE_ID,
      title: "Địa Đạo: Mặt Trời Trong Bóng Tối",
      poster_url:
        "https://res.cloudinary.com/demo/image/upload/v1/movies/dia-dao.jpg",
      description: "Câu chuyện về những chiến sĩ kiên cường giữa lòng đất.",
      duration_minutes: 128,
      genres: [{ id: GENRE_ID, name: "Lịch sử" }],
      // Extra private/internal fields that must never leak past the DTO allowlist
      is_active: true,
      search_text: "dia dao",
      booking_code: "CBS-SECRET-99",
      customer_email: "private@example.com",
    };

    it("builds allowlisted movie share view model, OG metadata, canonical URL, and CSR deep link", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicMovieById.mockResolvedValue(movieRow);

      const page = await service.getMovieSharePage(MOVIE_ID);

      expect(publicDiscoveryRepository.findPublicMovieById).toHaveBeenCalledWith(
        MOVIE_ID,
      );
      expect(page).not.toBeNull();
      expect(page.movie).toEqual({
        id: MOVIE_ID,
        title: movieRow.title,
        posterUrl: movieRow.poster_url,
        genres: [{ id: GENRE_ID, name: "Lịch sử" }],
        description: movieRow.description,
        durationMinutes: 128,
      });
      expect(page.canonicalUrl).toBe(`${APP_ORIGIN}/share/movies/${MOVIE_ID}`);
      expect(page.movieDetailUrl).toBe(`/movies/${MOVIE_ID}`);
      expect(page.og).toEqual({
        type: "video.movie",
        title: `${movieRow.title} | Cinema Booking`,
        description: movieRow.description,
        image: movieRow.poster_url,
        url: `${APP_ORIGIN}/share/movies/${MOVIE_ID}`,
        locale: "vi_VN",
        siteName: "Cinema Booking",
        twitterCard: "summary_large_image",
      });
    });

    it("strips extra internal/PII fields from the movie object", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicMovieById.mockResolvedValue(movieRow);

      const page = await service.getMovieSharePage(MOVIE_ID);
      const serialized = JSON.stringify(page);

      expect(serialized).not.toContain("CBS-SECRET-99");
      expect(serialized).not.toContain("private@example.com");
      expect(serialized).not.toContain("is_active");
      expect(serialized).not.toContain("search_text");
    });

    it("normalizes whitespace and truncates long multiline descriptions for og:description", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      const longDescription =
        "Dòng 1 giới thiệu phim rất hấp dẫn.\n\n" + "Chi tiết kịch tính ".repeat(20);
      publicDiscoveryRepository.findPublicMovieById.mockResolvedValue({
        ...movieRow,
        description: longDescription,
      });

      const page = await service.getMovieSharePage(MOVIE_ID);

      expect(page.movie.description).toBe(longDescription);
      expect(page.og.description.length).toBeLessThanOrEqual(200);
      expect(page.og.description).not.toContain("\n");
      expect(page.og.description.endsWith("...")).toBe(true);
    });

    it("sanitizes unsafe poster URLs and falls back to summary twitter card without og:image", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicMovieById.mockResolvedValue({
        ...movieRow,
        poster_url: "javascript:alert(1)",
      });

      const page = await service.getMovieSharePage(MOVIE_ID);

      expect(page.movie.posterUrl).toBeNull();
      expect(page.og.image).toBeNull();
      expect(page.og.twitterCard).toBe("summary");
    });

    it("returns null when movie is missing or archived", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicMovieById.mockResolvedValue(null);

      await expect(service.getMovieSharePage(MOVIE_ID)).resolves.toBeNull();
    });
  });

  describe("getShowtimeSharePage", () => {
    // 2026-12-25T12:30:00.000Z === 25/12/2026 19:30 in Asia/Ho_Chi_Minh (+07:00)
    const showtimeRow = {
      id: SHOWTIME_ID,
      movie_id: MOVIE_ID,
      movie_title: "Địa Đạo: Mặt Trời Trong Bóng Tối",
      poster_url:
        "https://res.cloudinary.com/demo/image/upload/v1/movies/dia-dao.jpg",
      cinema_id: CINEMA_ID,
      cinema_name: "Cinema Quận 1",
      room_name: "Phòng IMAX 01",
      scheduled_start: new Date("2026-12-25T12:30:00.000Z"),
      format: "imax",
      bookable: true,
      // Extra private/internal fields that must never leak
      status: "on_sale",
      seat_hold_id: "55555555-5555-4555-8555-555555555555",
      customer_email: "secret-buyer@example.com",
    };

    it("builds allowlisted bookable showtime view model with Asia/Ho_Chi_Minh schedule, OG tags, and seat-selection CTA", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicShowtimeById.mockResolvedValue(
        showtimeRow,
      );

      const page = await service.getShowtimeSharePage(SHOWTIME_ID);

      expect(
        publicDiscoveryRepository.findPublicShowtimeById,
      ).toHaveBeenCalledWith(SHOWTIME_ID);
      expect(page).not.toBeNull();
      expect(page.showtime).toEqual({
        id: SHOWTIME_ID,
        movieId: MOVIE_ID,
        movieTitle: showtimeRow.movie_title,
        posterUrl: showtimeRow.poster_url,
        cinema: {
          id: CINEMA_ID,
          name: "Cinema Quận 1",
        },
        roomName: "Phòng IMAX 01",
        scheduledStart: "2026-12-25T12:30:00.000Z",
        format: "imax",
        bookable: true,
      });
      expect(page.schedule).toEqual({
        dateLabel: "25/12/2026",
        timeLabel: "19:30",
        formatLabel: "IMAX",
      });
      expect(page.canonicalUrl).toBe(
        `${APP_ORIGIN}/share/showtimes/${SHOWTIME_ID}`,
      );
      expect(page.primaryCtaUrl).toBe(`/showtimes/${SHOWTIME_ID}/seats`);
      expect(page.movieDetailUrl).toBe(`/movies/${MOVIE_ID}`);
      expect(page.og.url).toBe(`${APP_ORIGIN}/share/showtimes/${SHOWTIME_ID}`);
      expect(page.og.title).toContain(showtimeRow.movie_title);
      expect(page.og.title).toContain("19:30");
      expect(page.og.description).toContain("Cinema Quận 1");
      expect(page.og.description).toContain("25/12/2026");
      expect(page.og.description).toContain("IMAX");
      expect(page.og.image).toBe(showtimeRow.poster_url);
      expect(page.og.twitterCard).toBe("summary_large_image");
    });

    it("omits direct booking CTA when showtime is visible but not bookable", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicShowtimeById.mockResolvedValue({
        ...showtimeRow,
        bookable: false,
      });

      const page = await service.getShowtimeSharePage(SHOWTIME_ID);

      expect(page.showtime.bookable).toBe(false);
      expect(page.primaryCtaUrl).toBeNull();
      expect(page.movieDetailUrl).toBe(`/movies/${MOVIE_ID}`);
    });

    it("strips internal status, seat-hold, and PII fields from showtime view model", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicShowtimeById.mockResolvedValue(
        showtimeRow,
      );

      const page = await service.getShowtimeSharePage(SHOWTIME_ID);
      const serialized = JSON.stringify(page);

      expect(serialized).not.toContain("seat_hold_id");
      expect(serialized).not.toContain("secret-buyer@example.com");
      expect(serialized).not.toContain("on_sale");
    });

    it("handles null or unsafe poster_url on showtime share pages", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicShowtimeById.mockResolvedValue({
        ...showtimeRow,
        poster_url: "http://insecure.example.com/poster.jpg",
      });

      const page = await service.getShowtimeSharePage(SHOWTIME_ID);

      expect(page.showtime.posterUrl).toBeNull();
      expect(page.og.image).toBeNull();
      expect(page.og.twitterCard).toBe("summary");
    });

    it("returns null when showtime is missing, draft, or tied to inactive venues/movies", async () => {
      const { service, publicDiscoveryRepository } = createHarness();
      publicDiscoveryRepository.findPublicShowtimeById.mockResolvedValue(null);

      await expect(
        service.getShowtimeSharePage(SHOWTIME_ID),
      ).resolves.toBeNull();
    });
  });
});
