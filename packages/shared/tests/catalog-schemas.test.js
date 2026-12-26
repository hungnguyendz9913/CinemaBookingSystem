import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import {
  DEFAULT_CLOUDINARY_POSTER_FOLDER,
  DEFAULT_CLOUDINARY_POSTER_PRESET,
  POSTER_UPLOAD_ALLOWED_FORMATS,
  POSTER_UPLOAD_ALLOWED_MIME_TYPES,
  POSTER_UPLOAD_MAX_BYTES,
  POSTER_UPLOAD_TARGET_DIMENSIONS,
  adminGenreListQuerySchema,
  adminMovieListQuerySchema,
  adminMovieSchema,
  createMovieCreateRequestSchema,
  createMoviePatchRequestSchema,
  createPosterUrlSchema,
  errorEnvelopeSchema,
  genreCreateRequestSchema,
  genrePatchRequestSchema,
  genreSchema,
  isValidCloudinaryPosterUrl,
  pageSchema,
  posterUploadSignatureResponseSchema,
  validatePosterUploadFile,
} from "@cinema-booking-system/shared/schemas";

const CLOUD_NAME = "cinema-demo";
const VALID_UUID_1 = "00000000-0000-4000-8000-000000000001";
const VALID_UUID_2 = "00000000-0000-4000-8000-000000000003";
const VALID_POSTER = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1734567890/posters/river.jpg`;

describe("packages/shared Cloudinary poster URL validation (M-07)", () => {
  const posterUrlSchema = createPosterUrlSchema(CLOUD_NAME);

  it("accepts versioned Cloudinary HTTPS image delivery URLs for configured cloudName", () => {
    expect(isValidCloudinaryPosterUrl(VALID_POSTER, CLOUD_NAME)).toBe(true);
    expect(
      isValidCloudinaryPosterUrl(
        `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/movies/sub/poster_01`,
        CLOUD_NAME,
      ),
    ).toBe(true);
    expect(posterUrlSchema.parse(VALID_POSTER)).toBe(VALID_POSTER);
  });

  it("accepts null when schema is nullable and clears poster references", () => {
    expect(posterUrlSchema.nullable().parse(null)).toBeNull();
  });

  it("rejects non-HTTPS schemes such as http://", () => {
    const httpUrl = VALID_POSTER.replace("https://", "http://");
    expect(isValidCloudinaryPosterUrl(httpUrl, CLOUD_NAME)).toBe(false);
    expect(posterUrlSchema.safeParse(httpUrl).success).toBe(false);
  });

  it("rejects non-Cloudinary hosts and other Cloudinary accounts", () => {
    expect(
      isValidCloudinaryPosterUrl(
        `https://cdn.example.com/${CLOUD_NAME}/image/upload/v1/poster.jpg`,
        CLOUD_NAME,
      ),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(
        "https://res.cloudinary.com/other-account/image/upload/v1/poster.jpg",
        CLOUD_NAME,
      ),
    ).toBe(false);
  });

  it("rejects non-image delivery paths", () => {
    expect(
      isValidCloudinaryPosterUrl(
        `https://res.cloudinary.com/${CLOUD_NAME}/video/upload/v1/trailer.mp4`,
        CLOUD_NAME,
      ),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(
        `https://res.cloudinary.com/${CLOUD_NAME}/image/authenticated/v1/poster.jpg`,
        CLOUD_NAME,
      ),
    ).toBe(false);
  });

  it("rejects transformation segments between upload/ and v<digits>/", () => {
    const transformedUrl = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/c_fill,w_300/v1734567890/posters/river.jpg`;
    expect(isValidCloudinaryPosterUrl(transformedUrl, CLOUD_NAME)).toBe(false);
    expect(posterUrlSchema.safeParse(transformedUrl).success).toBe(false);
  });

  it("rejects unversioned paths, missing public IDs, and dot-segments", () => {
    expect(
      isValidCloudinaryPosterUrl(
        `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/posters/river.jpg`,
        CLOUD_NAME,
      ),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(
        `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v123/`,
        CLOUD_NAME,
      ),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(
        `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v123/../secret.jpg`,
        CLOUD_NAME,
      ),
    ).toBe(false);
  });

  it("rejects poster URLs exceeding 500 characters", () => {
    const prefix = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/`;
    const over500 = `${prefix}${"a".repeat(501 - prefix.length)}`;
    expect(over500.length).toBe(501);
    expect(isValidCloudinaryPosterUrl(over500, CLOUD_NAME)).toBe(false);
    expect(posterUrlSchema.safeParse(over500).success).toBe(false);
  });

  it("rejects query strings, fragments, credentials, ports, and leading/trailing whitespace", () => {
    expect(
      isValidCloudinaryPosterUrl(`${VALID_POSTER}?w=300`, CLOUD_NAME),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(`${VALID_POSTER}#section`, CLOUD_NAME),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(
        `https://user:pass@res.cloudinary.com/${CLOUD_NAME}/image/upload/v1/poster.jpg`,
        CLOUD_NAME,
      ),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(
        `https://res.cloudinary.com:8443/${CLOUD_NAME}/image/upload/v1/poster.jpg`,
        CLOUD_NAME,
      ),
    ).toBe(false);
    expect(
      isValidCloudinaryPosterUrl(` ${VALID_POSTER} `, CLOUD_NAME),
    ).toBe(false);
  });
});

describe("packages/shared admin catalog schemas (ADM-11..ADM-16)", () => {
  const movieCreateSchema = createMovieCreateRequestSchema(CLOUD_NAME);
  const moviePatchSchema = createMoviePatchRequestSchema(CLOUD_NAME);

  it("errorEnvelopeSchema accepts CATALOG_IN_USE (M-10)", () => {
    const parsed = errorEnvelopeSchema.parse({
      code: ERROR_CODES.CATALOG_IN_USE,
      message: "Phim đang có suất chiếu mở bán hoặc đang chiếu.",
      requestId: "req-cat-1",
    });
    expect(parsed.code).toBe("CATALOG_IN_USE");
  });

  it("genreSchema and genreCreateRequestSchema normalize name and reject empty, symbols-only, >100, or unknown fields", () => {
    expect(genreCreateRequestSchema.parse({ name: "  Drama  " })).toEqual({
      name: "Drama",
    });
    expect(
      genreCreateRequestSchema.parse({ name: "  hành   động  " }),
    ).toEqual({
      name: "Hành động",
    });
    expect(
      genreCreateRequestSchema.safeParse({ name: "   " }).success,
    ).toBe(false);
    expect(
      genreCreateRequestSchema.safeParse({ name: "---" }).success,
    ).toBe(false);
    expect(
      genreCreateRequestSchema.safeParse({ name: "!@#$" }).success,
    ).toBe(false);
    expect(
      genreCreateRequestSchema.safeParse({ name: "a".repeat(101) }).success,
    ).toBe(false);
    expect(
      genreCreateRequestSchema.safeParse({ name: "Drama", extra: true }).success,
    ).toBe(false);
    expect(genreSchema.parse({ id: VALID_UUID_2, name: "Drama" })).toEqual({
      id: VALID_UUID_2,
      name: "Drama",
    });
    expect(
      genrePatchRequestSchema.parse({ name: "  chính   kịch " }),
    ).toEqual({
      name: "Chính kịch",
    });
    expect(genrePatchRequestSchema.safeParse({}).success).toBe(false);
    expect(
      genrePatchRequestSchema.safeParse({ name: "---" }).success,
    ).toBe(false);
    expect(
      genrePatchRequestSchema.safeParse({ name: "Drama", extra: 1 }).success,
    ).toBe(false);
  });

  it("adminGenreListQuerySchema enforces page/pageSize bounds, trimmed q, and strict keys", () => {
    expect(adminGenreListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });
    expect(
      adminGenreListQuerySchema.parse({ page: "2", pageSize: "50", q: " dra " }),
    ).toEqual({
      page: 2,
      pageSize: 50,
      q: "dra",
    });
    expect(
      adminGenreListQuerySchema.safeParse({ pageSize: 101 }).success,
    ).toBe(false);
    expect(
      adminGenreListQuerySchema.safeParse({ q: "   " }).success,
    ).toBe(false);
    expect(
      adminGenreListQuerySchema.safeParse({ q: "a".repeat(101) }).success,
    ).toBe(false);
    expect(
      adminGenreListQuerySchema.safeParse({ sort: "name" }).success,
    ).toBe(false);
  });

  it("adminMovieSchema enforces genres array without extra genreIds field (M-05)", () => {
    const movie = {
      id: VALID_UUID_1,
      title: "River",
      posterUrl: null,
      genres: [{ id: VALID_UUID_2, name: "Drama" }],
      description: "A return to the river",
      durationMinutes: 105,
      status: "active",
    };
    expect(adminMovieSchema.parse(movie)).toEqual(movie);
    expect(
      adminMovieSchema.strict().safeParse({ ...movie, genreIds: [VALID_UUID_2] })
        .success,
    ).toBe(false);
  });

  it("createMovieCreateRequestSchema validates title, non-empty description (M-04), int32 duration, genreIds, and posterUrl", () => {
    expect(
      movieCreateSchema.parse({
        title: "  River  ",
        description: "  A journey  ",
        durationMinutes: 105,
        genreIds: [],
      }),
    ).toEqual({
      title: "River",
      description: "A journey",
      durationMinutes: 105,
      genreIds: [],
    });

    expect(
      movieCreateSchema.safeParse({
        title: "River",
        description: "   ",
        durationMinutes: 105,
        genreIds: [],
      }).success,
    ).toBe(false);
    expect(
      movieCreateSchema.safeParse({
        title: "River",
        description: "Journey",
        durationMinutes: 0,
        genreIds: [],
      }).success,
    ).toBe(false);
    expect(
      movieCreateSchema.safeParse({
        title: "River",
        description: "Journey",
        durationMinutes: 2147483648,
        genreIds: [],
      }).success,
    ).toBe(false);
    expect(
      movieCreateSchema.safeParse({
        title: "River",
        description: "Journey",
        durationMinutes: 105,
        genreIds: [VALID_UUID_2, VALID_UUID_2],
      }).success,
    ).toBe(false);
    expect(
      movieCreateSchema.safeParse({
        title: "River",
        description: "Journey",
        durationMinutes: 105,
        genreIds: ["not-a-uuid"],
      }).success,
    ).toBe(false);
    expect(
      movieCreateSchema.safeParse({
        title: "River",
        description: "Journey",
        durationMinutes: 105,
        genreIds: [],
        unknownField: 1,
      }).success,
    ).toBe(false);
  });

  it("createMoviePatchRequestSchema permits partial fields and null posterUrl, and rejects empty PATCH", () => {
    expect(moviePatchSchema.parse({ posterUrl: null })).toEqual({
      posterUrl: null,
    });
    expect(moviePatchSchema.parse({ status: "archived" })).toEqual({
      status: "archived",
    });
    expect(moviePatchSchema.safeParse({}).success).toBe(false);
    expect(
      moviePatchSchema.safeParse({ description: "   " }).success,
    ).toBe(false);
  });

  it("adminMovieListQuerySchema and pageSchema validate filters and paginated envelopes", () => {
    expect(
      adminMovieListQuerySchema.parse({
        genreId: VALID_UUID_2,
        status: "archived",
      }),
    ).toEqual({
      page: 1,
      pageSize: 20,
      genreId: VALID_UUID_2,
      status: "archived",
    });
    expect(
      adminMovieListQuerySchema.safeParse({ genreId: "bad-id" }).success,
    ).toBe(false);
    expect(
      adminMovieListQuerySchema.safeParse({ status: "deleted" }).success,
    ).toBe(false);
    expect(
      adminGenreListQuerySchema.safeParse({ page: "1.5" }).success,
    ).toBe(false);
    expect(
      adminGenreListQuerySchema.safeParse({ page: true }).success,
    ).toBe(false);

    const pagedGenres = pageSchema(genreSchema).parse({
      items: [{ id: VALID_UUID_2, name: "Drama" }],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    });
    expect(pagedGenres.totalItems).toBe(1);
  });
});

describe("packages/shared poster upload validation and ADM-16B signature schema (#83)", () => {
  const VALID_SIGNATURE_RESPONSE = {
    uploadUrl: `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
    cloudName: CLOUD_NAME,
    apiKey: "123456789012345",
    timestamp: 1734567890,
    signature: "a".repeat(40),
    uploadPreset: "cinema_posters",
    folder: "cinema/posters",
    allowedFormats: ["jpg", "png", "webp"],
  };

  it("exports approved poster upload constants and defaults", () => {
    expect(POSTER_UPLOAD_ALLOWED_MIME_TYPES).toEqual([
      "image/jpeg",
      "image/png",
      "image/webp",
    ]);
    expect(POSTER_UPLOAD_ALLOWED_FORMATS).toEqual(["jpg", "png", "webp"]);
    expect(POSTER_UPLOAD_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(POSTER_UPLOAD_TARGET_DIMENSIONS).toEqual({
      width: 800,
      height: 1200,
    });
    expect(DEFAULT_CLOUDINARY_POSTER_PRESET).toBe("cinema_posters");
    expect(DEFAULT_CLOUDINARY_POSTER_FOLDER).toBe("cinema/posters");
  });

  it("accepts valid JPG, JPEG, PNG, and WebP files within size bounds", () => {
    expect(
      validatePosterUploadFile({
        name: "river.jpg",
        type: "image/jpeg",
        size: 1,
      }),
    ).toEqual({ valid: true });
    expect(
      validatePosterUploadFile({
        name: "RIVER.JPEG",
        type: "image/jpeg",
        size: 512_000,
      }),
    ).toEqual({ valid: true });
    expect(
      validatePosterUploadFile({
        name: "poster.png",
        type: "image/png",
        size: POSTER_UPLOAD_MAX_BYTES,
      }),
    ).toEqual({ valid: true });
    expect(
      validatePosterUploadFile({
        name: "poster.webp",
        type: "image/webp",
        size: 2_048,
      }),
    ).toEqual({ valid: true });
  });

  it("rejects unsupported MIME types", () => {
    for (const file of [
      { name: "anim.gif", type: "image/gif", size: 1024 },
      { name: "vector.svg", type: "image/svg+xml", size: 1024 },
      { name: "doc.pdf", type: "application/pdf", size: 1024 },
      { name: "poster.jpg", type: "", size: 1024 },
    ]) {
      expect(validatePosterUploadFile(file)).toEqual({
        valid: false,
        code: "INVALID_TYPE",
      });
    }
  });

  it("rejects mismatched or unsupported file extensions", () => {
    for (const file of [
      { name: "fake.gif", type: "image/jpeg", size: 1024 },
      { name: "fake.png", type: "image/jpeg", size: 1024 },
      { name: "fake.jpg", type: "image/png", size: 1024 },
      { name: "fake.webp", type: "image/png", size: 1024 },
      { name: "noextension", type: "image/webp", size: 1024 },
    ]) {
      expect(validatePosterUploadFile(file)).toEqual({
        valid: false,
        code: "INVALID_TYPE",
      });
    }
  });

  it("rejects empty or invalid file sizes with FILE_EMPTY", () => {
    expect(
      validatePosterUploadFile({
        name: "empty.jpg",
        type: "image/jpeg",
        size: 0,
      }),
    ).toEqual({ valid: false, code: "FILE_EMPTY" });
    expect(
      validatePosterUploadFile({
        name: "bad.png",
        type: "image/png",
        size: -10,
      }),
    ).toEqual({ valid: false, code: "FILE_EMPTY" });
    expect(
      validatePosterUploadFile({
        name: "nan.webp",
        type: "image/webp",
        size: Number.NaN,
      }),
    ).toEqual({ valid: false, code: "FILE_EMPTY" });
  });

  it("rejects files exceeding 10 MB with FILE_TOO_LARGE", () => {
    expect(
      validatePosterUploadFile({
        name: "huge.jpg",
        type: "image/jpeg",
        size: POSTER_UPLOAD_MAX_BYTES + 1,
      }),
    ).toEqual({ valid: false, code: "FILE_TOO_LARGE" });
  });

  it("posterUploadSignatureResponseSchema accepts a valid ADM-16B signed payload", () => {
    expect(
      posterUploadSignatureResponseSchema.parse(VALID_SIGNATURE_RESPONSE),
    ).toEqual(VALID_SIGNATURE_RESPONSE);
  });

  it("posterUploadSignatureResponseSchema rejects non-HTTPS uploadUrl, wrong host, cloudName mismatch, or malformed signature", () => {
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        uploadUrl: `http://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
      }).success,
    ).toBe(false);
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        uploadUrl: `https://evil.example.com/v1_1/${CLOUD_NAME}/image/upload`,
      }).success,
    ).toBe(false);
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        uploadUrl: "https://api.cloudinary.com/v1_1/other-cloud/image/upload",
      }).success,
    ).toBe(false);
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        signature: "not-a-40-char-sha1",
      }).success,
    ).toBe(false);
  });

  it("posterUploadSignatureResponseSchema rejects invalid preset/folder/formats/timestamp and unknown fields", () => {
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        uploadPreset: "",
      }).success,
    ).toBe(false);
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        folder: "../escape",
      }).success,
    ).toBe(false);
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        allowedFormats: ["gif"],
      }).success,
    ).toBe(false);
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        timestamp: 0,
      }).success,
    ).toBe(false);
    expect(
      posterUploadSignatureResponseSchema.safeParse({
        ...VALID_SIGNATURE_RESPONSE,
        apiSecret: "must-never-exist",
      }).success,
    ).toBe(false);
  });
});
