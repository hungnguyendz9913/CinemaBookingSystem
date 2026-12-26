import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { posterUploadSignatureResponseSchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../../src/errors/app-error.js";
import { createPosterUploadService } from "../../src/services/poster-upload-service.js";

const CLOUD_NAME = "cinema-unit-cloud";
const API_KEY = "998877665544332";
const API_SECRET = "unit-only-cloudinary-api-secret-xyz";

/**
 * Compute expected Cloudinary SHA-1 signature for verification.
 * @param {Record<string, string | number>} params
 * @param {string} apiSecret
 */
function expectedSha1Signature(params, apiSecret) {
  const canonical = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha1")
    .update(`${canonical}${apiSecret}`)
    .digest("hex");
}

describe("services/core poster-upload-service (ADM-16B, #83)", () => {
  it("generates a deterministic SHA-1 signature matching Cloudinary canonical parameter order", () => {
    const fixedMs = 1_734_567_890_999;
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => fixedMs,
    });

    const result = service.createUploadSignature();
    const expectedTimestamp = 1_734_567_890;
    const expected = expectedSha1Signature(
      {
        allowed_formats: "jpg,png,webp",
        folder: "cinema/posters",
        timestamp: expectedTimestamp,
        upload_preset: "cinema_posters",
      },
      API_SECRET,
    );

    expect(result.timestamp).toBe(expectedTimestamp);
    expect(result.signature).toBe(expected);
  });

  it("returns a payload conforming to posterUploadSignatureResponseSchema", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => 1_734_567_890_000,
    });

    const result = service.createUploadSignature();
    expect(posterUploadSignatureResponseSchema.parse(result)).toEqual({
      uploadUrl: `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      timestamp: 1_734_567_890,
      signature: result.signature,
      uploadPreset: "cinema_posters",
      folder: "cinema/posters",
      allowedFormats: ["jpg", "png", "webp"],
    });
  });

  it("never exposes apiSecret in the signed payload", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => 1_734_567_890_000,
    });

    const result = service.createUploadSignature();
    expect(JSON.stringify(result)).not.toContain(API_SECRET);
    expect("apiSecret" in result).toBe(false);
  });

  it("applies custom configured uploadPreset and folder to both output and signature", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      uploadPreset: "cinema_posters_custom",
      folder: "cinema/posters/custom",
      now: () => 1_734_567_895_000,
    });

    const result = service.createUploadSignature();
    expect(result.uploadPreset).toBe("cinema_posters_custom");
    expect(result.folder).toBe("cinema/posters/custom");
    expect(result.signature).toBe(
      expectedSha1Signature(
        {
          allowed_formats: "jpg,png,webp",
          folder: "cinema/posters/custom",
          timestamp: 1_734_567_895,
          upload_preset: "cinema_posters_custom",
        },
        API_SECRET,
      ),
    );
  });

  it("floors millisecond timestamps to whole Unix seconds", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => 1_734_567_899_999,
    });

    expect(service.createUploadSignature().timestamp).toBe(1_734_567_899);
  });

  it("produces distinct signatures when the timestamp advances", () => {
    let currentMs = 1_734_567_890_000;
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: API_SECRET,
      now: () => currentMs,
    });

    const first = service.createUploadSignature();
    currentMs += 1_000;
    const second = service.createUploadSignature();

    expect(second.timestamp).toBe(first.timestamp + 1);
    expect(second.signature).not.toBe(first.signature);
  });

  it("throws 503 AppError when apiKey is missing", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: undefined,
      apiSecret: API_SECRET,
      now: () => 1_734_567_890_000,
    });

    let thrown;
    try {
      service.createUploadSignature();
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown.statusCode).toBe(503);
    expect(thrown.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(thrown.message).not.toContain(API_SECRET);
  });

  it("throws 503 AppError when apiSecret is missing without leaking apiKey", () => {
    const service = createPosterUploadService({
      cloudName: CLOUD_NAME,
      apiKey: API_KEY,
      apiSecret: undefined,
      now: () => 1_734_567_890_000,
    });

    let thrown;
    try {
      service.createUploadSignature();
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(AppError);
    expect(thrown.statusCode).toBe(503);
    expect(thrown.code).toBe(ERROR_CODES.INTERNAL_ERROR);
    expect(thrown.message).not.toContain(API_KEY);
  });
});
