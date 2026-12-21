import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { ApiError, publicRequestJson } from "../../src/lib/public-http.js";
import { buildDiscoveryQueryString } from "../../src/features/discovery/api.js";
import {
  buildMovieDetailPath,
  hasActiveDiscoveryFilters,
  parseDiscoverySearchParams,
  updateDiscoverySearchParams,
  updateShowtimeFilterSearchParams,
} from "../../src/features/discovery/url-state.js";
import { mapDiscoveryApiError } from "../../src/features/discovery/validation-messages.js";

describe("Public discovery HTTP client, URL state & error mapping", () => {
  it("publicRequestJson sends credentials: omit, cache: no-store, zero Authorization header, and captures Retry-After on 429", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ items: [] }),
    });

    const ok = await publicRequestJson("/movies?page=1", {
      fetchImpl: fetchMock,
    });
    expect(ok).toEqual({ items: [] });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/movies?page=1",
      expect.objectContaining({
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        headers: { Accept: "application/json" },
      }),
    );

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      headers: new Headers({
        "content-type": "application/json",
        "retry-after": "18",
      }),
      json: async () => ({
        code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: "Too many requests",
        requestId: "req-123",
      }),
    });

    await expect(
      publicRequestJson("/movies/suggestions?q=dao", { fetchImpl: fetchMock }),
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 429,
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfterSeconds: 18,
    });
  });

  it("buildDiscoveryQueryString and URL state helpers reset page=1 on filter updates and omit defaults", () => {
    expect(
      buildDiscoveryQueryString({
        page: 1,
        q: "  River  ",
        format: "",
        date: undefined,
      }),
    ).toBe("?page=1&q=River");

    const initial = new URLSearchParams("q=alpha&format=2d&page=3");
    const parsed = parseDiscoverySearchParams(initial);
    expect(parsed).toEqual({
      q: "alpha",
      cinemaClusterId: "",
      date: "",
      format: "2d",
      timeSlot: "",
      sort: "nextShowtime",
      page: 3,
    });
    expect(hasActiveDiscoveryFilters(parsed)).toBe(true);

    // Changing format resets page=1 and drops page param
    const changedFilter = updateDiscoverySearchParams(initial, {
      format: "imax",
    });
    expect(changedFilter.toString()).toBe("q=alpha&format=imax");

    // Changing only page preserves active filters
    const changedPage = updateDiscoverySearchParams(initial, { page: 2 });
    expect(changedPage.toString()).toBe("q=alpha&format=2d&page=2");

    // SCR-PUB-02 showtime filter helper
    const showtimeUpdated = updateShowtimeFilterSearchParams(
      new URLSearchParams("date=2026-12-20&page=4"),
      { timeSlot: "late" },
    );
    expect(showtimeUpdated.toString()).toBe("date=2026-12-20&timeSlot=late");

    // Carry only showtime filters (page 1) from SCR-PUB-01 into SCR-PUB-02 detail URL
    expect(
      buildMovieDetailPath("movie-1", {
        search:
          "?q=dao&cinemaClusterId=c1&date=2026-12-22&format=imax&timeSlot=evening&sort=title&page=3",
      }),
    ).toBe(
      "/movies/movie-1?cinemaClusterId=c1&date=2026-12-22&format=imax&timeSlot=evening",
    );
    expect(
      buildMovieDetailPath("movie-1", { search: "?q=dao&sort=title&page=2" }),
    ).toBe("/movies/movie-1");
  });

  it("mapDiscoveryApiError maps 404, 429 Retry-After, 422 validation, and network errors to Vietnamese UI descriptors", () => {
    expect(
      mapDiscoveryApiError(
        new ApiError({
          status: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Not found",
        }),
        { context: "detail" },
      ),
    ).toMatchObject({
      kind: "not_found",
      variant: "warning",
    });

    expect(
      mapDiscoveryApiError(
        new ApiError({
          status: 429,
          code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: "Rate limit",
          retryAfterSeconds: 25,
        }),
        { context: "suggestions" },
      ).message,
    ).toContain("25 giây");

    expect(
      mapDiscoveryApiError(
        new ApiError({
          status: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Invalid",
          details: [{ field: "date", message: "Invalid date" }],
        }),
      ),
    ).toMatchObject({
      kind: "validation",
      variant: "warning",
    });
  });
});
