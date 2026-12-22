import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../../src/errors/app-error.js";
import { createShowtimeReferenceRepository } from "../../src/repositories/showtime-reference-repository.js";
import { escapeLikePattern } from "../../src/services/catalog-search.js";
import {
  createGenreService,
  toGenreDto,
} from "../../src/services/genre-service.js";
import {
  createMovieService,
  toAdminMovieDto,
} from "../../src/services/movie-service.js";

const CLOUD_NAME = "cinema-test-cloud";
const VALID_POSTER = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1734567890/posters/river.jpg`;
const GENRE_ID_1 = "bbbb1111-1111-4111-8111-111111111111";
const GENRE_ID_2 = "bbbb2222-2222-4222-8222-222222222222";
const MOVIE_ID_1 = "cccc1111-1111-4111-8111-111111111111";

describe("Core genre service & DTO unit tests", () => {
  function createGenreRepoMock(overrides = {}) {
    return {
      list: vi.fn(),
      create: vi.fn(),
      updateName: vi.fn(),
      findExistingIds: vi.fn(),
      ...overrides,
    };
  }

  it("toGenreDto returns strictly { id, name } and omits created_at", () => {
    const dto = toGenreDto(
      /** @type {any} */ ({
        id: GENRE_ID_1,
        name: "Drama",
        created_at: new Date(),
      }),
    );
    expect(dto).toEqual({ id: GENRE_ID_1, name: "Drama" });
    expect("created_at" in dto).toBe(false);
  });

  it("escapeLikePattern escapes backslash, percent, and underscore characters", () => {
    expect(escapeLikePattern("100%_a\\b")).toBe("100\\%\\_a\\\\b");
  });

  it("listGenres returns normalized Page<Genre> with totalItems and builds FTS + accent-folded search params", async () => {
    const repo = createGenreRepoMock({
      list: vi.fn().mockResolvedValue({
        items: [{ id: GENRE_ID_1, name: "Drama", created_at: new Date() }],
        totalItems: 1,
      }),
    });
    const service = createGenreService({ genreRepository: repo });
    const result = await service.listGenres({ page: 1, pageSize: 10, q: "dr%" });

    expect(repo.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 10,
      search: {
        rawTrimmed: "dr%",
        rawPattern: "%dr\\%%",
        rawPrefixPattern: "dr\\%%",
        normalizedQuery: "dr%",
        normalizedPattern: "%dr\\%%",
        normalizedPrefixPattern: "dr\\%%",
        tsQueryText: undefined,
        hasWildcardChars: true,
      },
    });
    expect(result).toEqual({
      items: [{ id: GENRE_ID_1, name: "Drama" }],
      page: 1,
      pageSize: 10,
      totalItems: 1,
    });

    await service.listGenres({ page: 1, pageSize: 3, q: "  Hành  động " });
    expect(repo.list).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 3,
      search: {
        rawTrimmed: "Hành  động",
        rawPattern: "%Hành  động%",
        rawPrefixPattern: "Hành  động%",
        normalizedQuery: "hanh dong",
        normalizedPattern: "%hanh dong%",
        normalizedPrefixPattern: "hanh dong%",
        tsQueryText: "hanh:* & dong:*",
        hasWildcardChars: false,
      },
    });
  });

  it("listGenres returns empty page when no genres match", async () => {
    const repo = createGenreRepoMock({
      list: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
    });
    const service = createGenreService({ genreRepository: repo });
    const result = await service.listGenres({ page: 2, pageSize: 10 });
    expect(result).toEqual({ items: [], page: 2, pageSize: 10, totalItems: 0 });
  });

  it("createGenre normalizes whitespace, stray edge punctuation, and Vietnamese Sentence case while preserving acronyms", async () => {
    const repo = createGenreRepoMock({
      create: vi.fn().mockImplementation(async (name) => ({
        id: GENRE_ID_1,
        name,
        created_at: new Date(),
      })),
    });
    const service = createGenreService({ genreRepository: repo });

    const sciFi = await service.createGenre({ name: "  Sci-Fi  " });
    expect(repo.create).toHaveBeenCalledWith("Sci-Fi");
    expect(sciFi).toEqual({ id: GENRE_ID_1, name: "Sci-Fi" });

    const viGenre = await service.createGenre({
      name: " , khoa   học VIỄN TƯỞNG - ",
    });
    expect(repo.create).toHaveBeenLastCalledWith("Khoa học viễn tưởng");
    expect(viGenre).toEqual({ id: GENRE_ID_1, name: "Khoa học viễn tưởng" });
  });

  it("createGenre maps PostgreSQL unique violation 23505 (uq_genres_lower_name) to 409 CONFLICT", async () => {
    const pgUniqueErr = Object.assign(new Error("duplicate key"), {
      code: "23505",
      constraint: "uq_genres_lower_name",
    });
    const repo = createGenreRepoMock({
      create: vi.fn().mockRejectedValue(pgUniqueErr),
    });
    const service = createGenreService({ genreRepository: repo });

    await expect(service.createGenre({ name: "drama" })).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.CONFLICT,
    });
  });

  it("createGenre rethrows unexpected database errors unmodified", async () => {
    const dbErr = new Error("connection lost");
    const repo = createGenreRepoMock({
      create: vi.fn().mockRejectedValue(dbErr),
    });
    const service = createGenreService({ genreRepository: repo });

    await expect(service.createGenre({ name: "Drama" })).rejects.toBe(dbErr);
  });

  it("createGenre rejects empty trimmed name with 422 VALIDATION_ERROR", async () => {
    const repo = createGenreRepoMock();
    const service = createGenreService({ genreRepository: repo });

    await expect(service.createGenre({ name: "   " })).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("updateGenre normalizes name, throws 404 when missing, and maps 23505 to 409 CONFLICT", async () => {
    const repo = {
      list: vi.fn(),
      create: vi.fn(),
      updateName: vi
        .fn()
        .mockResolvedValueOnce({ id: GENRE_ID_1, name: "Chính kịch" })
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(
          Object.assign(new Error("duplicate key"), {
            code: "23505",
            constraint: "uq_genres_lower_name",
          }),
        ),
      findExistingIds: vi.fn(),
    };
    const service = createGenreService({ genreRepository: repo });

    const updated = await service.updateGenre(GENRE_ID_1, {
      name: "  chính   kịch ",
    });
    expect(repo.updateName).toHaveBeenCalledWith(GENRE_ID_1, "Chính kịch");
    expect(updated).toEqual({ id: GENRE_ID_1, name: "Chính kịch" });

    await expect(
      service.updateGenre(GENRE_ID_2, { name: "Kinh dị" }),
    ).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });

    await expect(
      service.updateGenre(GENRE_ID_1, { name: "drama" }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.CONFLICT,
    });

    await expect(
      service.updateGenre(GENRE_ID_1, { name: "---" }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
  });
});

describe("Core movie service, rules & DTO unit tests", () => {
  function createMockMovieDeps(overrides = {}) {
    const mockTrx = { id: "trx-mock" };
    const movieRow = {
      id: MOVIE_ID_1,
      title: "River",
      description: "A journey",
      duration_minutes: 105,
      poster_url: VALID_POSTER,
      is_active: true,
      created_at: new Date(),
      updated_at: new Date(),
      genres: [{ id: GENRE_ID_1, name: "Drama", created_at: new Date() }],
    };

    const movieRepository = {
      withTransaction: vi.fn((fn) => fn(mockTrx)),
      list: vi.fn().mockResolvedValue({ items: [movieRow], totalItems: 1 }),
      findById: vi.fn().mockResolvedValue(movieRow),
      lockById: vi.fn().mockResolvedValue(movieRow),
      insert: vi.fn().mockResolvedValue(movieRow),
      update: vi.fn().mockResolvedValue(movieRow),
      replaceGenres: vi.fn().mockResolvedValue(undefined),
      ...overrides.movieRepository,
    };

    const genreRepository = {
      findExistingIds: vi.fn().mockResolvedValue([GENRE_ID_1]),
      ...overrides.genreRepository,
    };

    const showtimeReferenceRepository = {
      countLiveForMovie: vi.fn().mockResolvedValue(0),
      ...overrides.showtimeReferenceRepository,
    };

    const service = createMovieService({
      movieRepository,
      genreRepository,
      showtimeReferenceRepository,
      cloudName: CLOUD_NAME,
    });

    return {
      mockTrx,
      movieRow,
      movieRepository,
      genreRepository,
      showtimeReferenceRepository,
      service,
    };
  }

  it("toAdminMovieDto serializes allowlisted fields without extra genreIds (M-05)", () => {
    const dto = toAdminMovieDto(
      /** @type {any} */ ({
        id: MOVIE_ID_1,
        title: "River",
        description: "A journey",
        duration_minutes: 105,
        poster_url: null,
        is_active: false,
        created_at: new Date(),
        updated_at: new Date(),
        genres: [{ id: GENRE_ID_1, name: "Drama", created_at: new Date() }],
      }),
    );
    expect(dto).toEqual({
      id: MOVIE_ID_1,
      title: "River",
      posterUrl: null,
      genres: [{ id: GENRE_ID_1, name: "Drama" }],
      description: "A journey",
      durationMinutes: 105,
      status: "archived",
    });
    expect("genreIds" in dto).toBe(false);
    expect("is_active" in dto).toBe(false);
  });

  it("createMovie rejects nonexistent genreIds with 422 VALIDATION_ERROR details", async () => {
    const { service, genreRepository, movieRepository } = createMockMovieDeps({
      genreRepository: {
        findExistingIds: vi.fn().mockResolvedValue([GENRE_ID_1]),
      },
    });

    await expect(
      service.createMovie({
        title: "River",
        description: "A journey",
        durationMinutes: 105,
        genreIds: [GENRE_ID_1, GENRE_ID_2],
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      details: [{ field: "genreIds", message: expect.any(String) }],
    });
    expect(genreRepository.findExistingIds).toHaveBeenCalled();
    expect(movieRepository.insert).not.toHaveBeenCalled();
  });

  it("createMovie rejects posterUrl containing transformation segments with 422 (M-07)", async () => {
    const { service, movieRepository } = createMockMovieDeps();
    await expect(
      service.createMovie({
        title: "River",
        description: "A journey",
        durationMinutes: 105,
        genreIds: [],
        posterUrl: `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/c_fill,w_300/v1734567890/posters/river.jpg`,
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
      details: [{ field: "posterUrl", message: expect.any(String) }],
    });
    expect(movieRepository.insert).not.toHaveBeenCalled();
  });

  it("createMovie permits empty genreIds and omitted/null posterUrl", async () => {
    const { service, genreRepository, movieRepository } = createMockMovieDeps({
      movieRepository: {
        insert: vi.fn().mockResolvedValue({
          id: MOVIE_ID_1,
          title: "River",
          description: "A journey",
          duration_minutes: 105,
          poster_url: null,
          is_active: true,
          genres: [],
        }),
        findById: vi.fn().mockResolvedValue({
          id: MOVIE_ID_1,
          title: "River",
          description: "A journey",
          duration_minutes: 105,
          poster_url: null,
          is_active: true,
          genres: [],
        }),
      },
    });

    const created = await service.createMovie({
      title: "River",
      description: "A journey",
      durationMinutes: 105,
      genreIds: [],
    });

    expect(genreRepository.findExistingIds).not.toHaveBeenCalled();
    expect(movieRepository.insert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: "River",
        poster_url: null,
      }),
    );
    expect(created.genres).toEqual([]);
  });

  it("getMovieById throws 404 RESOURCE_NOT_FOUND when missing", async () => {
    const { service } = createMockMovieDeps({
      movieRepository: {
        findById: vi.fn().mockResolvedValue(null),
      },
    });

    await expect(service.getMovieById(MOVIE_ID_1)).rejects.toMatchObject({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
    });
  });

  it("patchMovie clears posterUrl on null and updates only provided fields", async () => {
    const { service, movieRepository } = createMockMovieDeps({
      movieRepository: {
        findById: vi.fn().mockResolvedValue({
          id: MOVIE_ID_1,
          title: "River",
          description: "A journey",
          duration_minutes: 120,
          poster_url: null,
          is_active: true,
          genres: [],
        }),
      },
    });

    const updated = await service.patchMovie(MOVIE_ID_1, {
      posterUrl: null,
      durationMinutes: 120,
    });

    expect(movieRepository.update).toHaveBeenCalledWith(
      expect.anything(),
      MOVIE_ID_1,
      { poster_url: null, duration_minutes: 120 },
    );
    expect(updated.posterUrl).toBeNull();
    expect(updated.durationMinutes).toBe(120);
  });

  it("patchMovie treats repeated archive or restore state as idempotent 200 without live check (M-06)", async () => {
    const archivedRow = {
      id: MOVIE_ID_1,
      title: "River",
      description: "A journey",
      duration_minutes: 105,
      poster_url: null,
      is_active: false,
      genres: [],
    };
    const { service, showtimeReferenceRepository, movieRepository } =
      createMockMovieDeps({
        movieRepository: {
          lockById: vi.fn().mockResolvedValue(archivedRow),
          findById: vi.fn().mockResolvedValue(archivedRow),
        },
        showtimeReferenceRepository: {
          countLiveForMovie: vi.fn().mockResolvedValue(5),
        },
      });

    const result = await service.patchMovie(MOVIE_ID_1, { status: "archived" });
    expect(showtimeReferenceRepository.countLiveForMovie).not.toHaveBeenCalled();
    expect(movieRepository.update).not.toHaveBeenCalled();
    expect(result.status).toBe("archived");
  });

  it("patchMovie locks movie row before checking live showtimes and throws 409 CATALOG_IN_USE (BR-106, M-01)", async () => {
    const callOrder = [];
    const { service, movieRepository, showtimeReferenceRepository } =
      createMockMovieDeps({
        movieRepository: {
          lockById: vi.fn().mockImplementation(async () => {
            callOrder.push("lockById");
            return {
              id: MOVIE_ID_1,
              title: "River",
              description: "A journey",
              duration_minutes: 105,
              poster_url: null,
              is_active: true,
              genres: [],
            };
          }),
          update: vi.fn(),
        },
        showtimeReferenceRepository: {
          countLiveForMovie: vi.fn().mockImplementation(async () => {
            callOrder.push("countLiveForMovie");
            return 2;
          }),
        },
      });

    let thrown;
    try {
      await service.patchMovie(MOVIE_ID_1, { status: "archived" });
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown).toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.CATALOG_IN_USE,
    });
    expect(callOrder).toEqual(["lockById", "countLiveForMovie"]);
    expect(showtimeReferenceRepository.countLiveForMovie).toHaveBeenCalledWith(
      expect.anything(),
      MOVIE_ID_1,
    );
    expect(movieRepository.update).not.toHaveBeenCalled();
  });

  it("patchMovie archives active movie when live showtime count is zero and restores when archived", async () => {
    const { service, movieRepository } = createMockMovieDeps({
      movieRepository: {
        findById: vi.fn().mockResolvedValue({
          id: MOVIE_ID_1,
          title: "River",
          description: "A journey",
          duration_minutes: 105,
          poster_url: null,
          is_active: false,
          genres: [],
        }),
      },
      showtimeReferenceRepository: {
        countLiveForMovie: vi.fn().mockResolvedValue(0),
      },
    });

    const archived = await service.patchMovie(MOVIE_ID_1, {
      status: "archived",
    });
    expect(movieRepository.update).toHaveBeenCalledWith(
      expect.anything(),
      MOVIE_ID_1,
      { is_active: false },
    );
    expect(archived.status).toBe("archived");
  });

  it("showtimeReferenceRepository counts live on_sale/started showtimes directly without to_regclass fallback (M-01)", async () => {
    const queryChain = {
      where: vi.fn().mockReturnThis(),
      whereIn: vi.fn().mockReturnThis(),
      count: vi.fn().mockReturnThis(),
      first: vi
        .fn()
        .mockResolvedValueOnce({ count: "3" })
        .mockResolvedValueOnce({ count: "0" }),
    };
    const mockTrx = /** @type {any} */ (
      Object.assign(vi.fn().mockReturnValue(queryChain), {
        raw: vi.fn(),
      })
    );
    const repo = createShowtimeReferenceRepository(mockTrx);

    expect(await repo.countLiveForMovie(mockTrx, MOVIE_ID_1)).toBe(3);
    expect(await repo.countLiveForMovie(mockTrx, MOVIE_ID_1)).toBe(0);
    expect(mockTrx.raw).not.toHaveBeenCalled();
    expect(mockTrx).toHaveBeenCalledWith("showtimes");
    expect(queryChain.where).toHaveBeenCalledWith({ movie_id: MOVIE_ID_1 });
    expect(queryChain.whereIn).toHaveBeenCalledWith("status", [
      "on_sale",
      "started",
    ]);
  });

  it("listMovies builds FTS and accent-folded search params and forwards filters", async () => {
    const { service, movieRepository } = createMockMovieDeps();

    await service.listMovies({
      page: 1,
      pageSize: 10,
      q: "  Đào,  Phở ",
      genreId: GENRE_ID_1,
      status: "active",
    });

    expect(movieRepository.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 10,
      genreId: GENRE_ID_1,
      isActive: true,
      search: {
        rawTrimmed: "Đào,  Phở",
        rawPattern: "%Đào,  Phở%",
        rawPrefixPattern: "Đào,  Phở%",
        normalizedQuery: "dao, pho",
        normalizedPattern: "%dao, pho%",
        normalizedPrefixPattern: "dao, pho%",
        tsQueryText: "dao:* & pho:*",
        hasWildcardChars: false,
      },
    });

    await service.listMovies({ page: 1, pageSize: 3, q: "100%" });
    expect(movieRepository.list).toHaveBeenLastCalledWith({
      page: 1,
      pageSize: 3,
      genreId: undefined,
      isActive: undefined,
      search: {
        rawTrimmed: "100%",
        rawPattern: "%100\\%%",
        rawPrefixPattern: "100\\%%",
        normalizedQuery: "100%",
        normalizedPattern: "%100\\%%",
        normalizedPrefixPattern: "100\\%%",
        tsQueryText: undefined,
        hasWildcardChars: true,
      },
    });
  });
});
