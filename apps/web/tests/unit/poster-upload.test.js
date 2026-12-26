import { describe, expect, it, vi } from "vitest";
import {
  PosterUploadError,
  uploadPosterToCloudinary,
} from "../../src/features/admin-catalog/poster-upload.js";
import { mapPosterUploadError } from "../../src/features/admin-catalog/validation-messages.js";

const CLOUD_NAME = "cinema-demo";
const VALID_SIGNATURE = {
  uploadUrl: `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`,
  cloudName: CLOUD_NAME,
  apiKey: "123456789012345",
  timestamp: 1734567890,
  signature: "a".repeat(40),
  uploadPreset: "cinema_posters",
  folder: "cinema/posters",
  allowedFormats: ["jpg", "png", "webp"],
};
const VALID_SECURE_URL = `https://res.cloudinary.com/${CLOUD_NAME}/image/upload/v1734567890/cinema/posters/river.webp`;

function makeFile({
  name = "river.jpg",
  type = "image/jpeg",
  size = 1024,
} = {}) {
  const file = new File(["x".repeat(Math.min(size, 64))], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function createFakeXhr() {
  /** @type {{ method?: string, url?: string, body?: FormData, aborted: boolean }} */
  const state = { aborted: false };
  const xhr = {
    status: 0,
    responseText: "",
    upload: {
      /** @type {((e: { lengthComputable: boolean, loaded: number, total: number }) => void) | null} */
      onprogress: null,
    },
    /** @type {(() => void) | null} */
    onload: null,
    /** @type {(() => void) | null} */
    onerror: null,
    /** @type {(() => void) | null} */
    onabort: null,
    open(method, url) {
      state.method = method;
      state.url = url;
    },
    send(body) {
      state.body = body;
    },
    abort() {
      state.aborted = true;
      xhr.onabort?.();
    },
    emitProgress(loaded, total) {
      xhr.upload.onprogress?.({ lengthComputable: true, loaded, total });
    },
    emitLoad(status, payload) {
      xhr.status = status;
      xhr.responseText =
        typeof payload === "string" ? payload : JSON.stringify(payload);
      xhr.onload?.();
    },
    emitError() {
      xhr.onerror?.();
    },
  };
  return { xhr, state };
}

describe("apps/web poster-upload helper (#83)", () => {
  it("rejects invalid file types locally without requesting a signature", async () => {
    const requestSignature = vi.fn();
    const file = makeFile({ name: "anim.gif", type: "image/gif", size: 512 });

    await expect(
      uploadPosterToCloudinary({
        file,
        requestSignature,
        cloudName: CLOUD_NAME,
      }),
    ).rejects.toMatchObject({
      name: "PosterUploadError",
      code: "INVALID_TYPE",
    });
    expect(requestSignature).not.toHaveBeenCalled();
  });

  it("rejects empty or >10 MB files locally without requesting a signature", async () => {
    const requestSignature = vi.fn();

    await expect(
      uploadPosterToCloudinary({
        file: makeFile({ size: 0 }),
        requestSignature,
        cloudName: CLOUD_NAME,
      }),
    ).rejects.toMatchObject({ code: "FILE_EMPTY" });

    await expect(
      uploadPosterToCloudinary({
        file: makeFile({ size: 10 * 1024 * 1024 + 1 }),
        requestSignature,
        cloudName: CLOUD_NAME,
      }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });

    expect(requestSignature).not.toHaveBeenCalled();
  });

  it("appends exact signed FormData fields, emits progress, and returns validated secure_url", async () => {
    const requestSignature = vi.fn().mockResolvedValue(VALID_SIGNATURE);
    const { xhr, state } = createFakeXhr();
    const progressEvents = [];
    const file = makeFile({
      name: "poster.webp",
      type: "image/webp",
      size: 2048,
    });

    const uploadPromise = uploadPosterToCloudinary({
      file,
      requestSignature,
      cloudName: CLOUD_NAME,
      onProgress: (pct) => progressEvents.push(pct),
      createXhr: () => /** @type {any} */ (xhr),
    });

    await vi.waitFor(() => {
      expect(state.body).toBeInstanceOf(FormData);
    });

    expect(state.method).toBe("POST");
    expect(state.url).toBe(VALID_SIGNATURE.uploadUrl);
    expect(state.body?.get("file")).toBe(file);
    expect(state.body?.get("api_key")).toBe(VALID_SIGNATURE.apiKey);
    expect(state.body?.get("timestamp")).toBe(String(VALID_SIGNATURE.timestamp));
    expect(state.body?.get("signature")).toBe(VALID_SIGNATURE.signature);
    expect(state.body?.get("upload_preset")).toBe("cinema_posters");
    expect(state.body?.get("folder")).toBe("cinema/posters");
    expect(state.body?.get("allowed_formats")).toBe("jpg,png,webp");

    xhr.emitProgress(512, 2048);
    xhr.emitProgress(2048, 2048);
    xhr.emitLoad(200, {
      secure_url: VALID_SECURE_URL,
      width: 800,
      height: 1200,
      format: "webp",
    });

    const result = await uploadPromise;
    expect(result).toEqual({ secureUrl: VALID_SECURE_URL });
    expect(progressEvents).toEqual([25, 100]);
  });

  it("rejects Cloudinary response when secure_url fails configured cloudName validation", async () => {
    const requestSignature = vi.fn().mockResolvedValue(VALID_SIGNATURE);
    const { xhr, state } = createFakeXhr();

    const uploadPromise = uploadPosterToCloudinary({
      file: makeFile(),
      requestSignature,
      cloudName: CLOUD_NAME,
      createXhr: () => /** @type {any} */ (xhr),
    });

    await vi.waitFor(() => expect(state.body).toBeInstanceOf(FormData));
    xhr.emitLoad(200, {
      secure_url:
        "https://res.cloudinary.com/other-cloud/image/upload/v1/cinema/posters/x.jpg",
    });

    await expect(uploadPromise).rejects.toMatchObject({
      code: "INVALID_RESPONSE_URL",
    });
  });

  it("maps Cloudinary 4xx/5xx error responses into PosterUploadError", async () => {
    const requestSignature = vi.fn().mockResolvedValue(VALID_SIGNATURE);
    const { xhr, state } = createFakeXhr();

    const uploadPromise = uploadPosterToCloudinary({
      file: makeFile(),
      requestSignature,
      cloudName: CLOUD_NAME,
      createXhr: () => /** @type {any} */ (xhr),
    });

    await vi.waitFor(() => expect(state.body).toBeInstanceOf(FormData));
    xhr.emitLoad(400, { error: { message: "Invalid image file" } });

    await expect(uploadPromise).rejects.toThrow(PosterUploadError);
    await expect(uploadPromise).rejects.toMatchObject({
      code: "UPLOAD_FAILED",
      status: 400,
    });
  });

  it("handles XHR network errors cleanly", async () => {
    const requestSignature = vi.fn().mockResolvedValue(VALID_SIGNATURE);
    const { xhr, state } = createFakeXhr();

    const uploadPromise = uploadPosterToCloudinary({
      file: makeFile(),
      requestSignature,
      cloudName: CLOUD_NAME,
      createXhr: () => /** @type {any} */ (xhr),
    });

    await vi.waitFor(() => expect(state.body).toBeInstanceOf(FormData));
    xhr.emitError();

    await expect(uploadPromise).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
  });

  it("aborts in-flight XHR when AbortSignal triggers", async () => {
    const requestSignature = vi.fn().mockResolvedValue(VALID_SIGNATURE);
    const { xhr, state } = createFakeXhr();
    const controller = new AbortController();

    const uploadPromise = uploadPosterToCloudinary({
      file: makeFile(),
      requestSignature,
      cloudName: CLOUD_NAME,
      signal: controller.signal,
      createXhr: () => /** @type {any} */ (xhr),
    });

    await vi.waitFor(() => expect(state.body).toBeInstanceOf(FormData));
    controller.abort();

    expect(state.aborted).toBe(true);
    await expect(uploadPromise).rejects.toMatchObject({
      code: "UPLOAD_ABORTED",
    });
  });

  it("normalizes requestSignature rejections to UPLOAD_ABORTED when AbortSignal aborts in flight", async () => {
    const controller = new AbortController();
    const requestSignature = vi.fn().mockImplementation(
      ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            reject(
              Object.assign(new Error("Network error"), {
                code: "NETWORK_ERROR",
                status: 0,
              }),
            );
          });
        }),
    );
    const createXhr = vi.fn();

    const uploadPromise = uploadPosterToCloudinary({
      file: makeFile(),
      requestSignature,
      cloudName: CLOUD_NAME,
      signal: controller.signal,
      createXhr,
    });

    controller.abort();

    await expect(uploadPromise).rejects.toMatchObject({
      name: "PosterUploadError",
      code: "UPLOAD_ABORTED",
    });
    expect(createXhr).not.toHaveBeenCalled();
  });

  it("propagates signature endpoint errors (e.g. 503/403) without starting XHR", async () => {
    const sigErr = Object.assign(new Error("Service unavailable"), {
      status: 503,
      code: "INTERNAL_ERROR",
    });
    const requestSignature = vi.fn().mockRejectedValue(sigErr);
    const createXhr = vi.fn();

    await expect(
      uploadPosterToCloudinary({
        file: makeFile(),
        requestSignature,
        cloudName: CLOUD_NAME,
        createXhr,
      }),
    ).rejects.toBe(sigErr);
    expect(createXhr).not.toHaveBeenCalled();
  });

  it("mapPosterUploadError translates validation, auth, rate-limit, 503, and network errors to Vietnamese", () => {
    expect(
      mapPosterUploadError(
        new PosterUploadError({ code: "INVALID_TYPE", message: "bad" }),
      ),
    ).toMatch(/JPG, PNG.*WebP/i);
    expect(
      mapPosterUploadError(
        new PosterUploadError({ code: "FILE_TOO_LARGE", message: "big" }),
      ),
    ).toMatch(/10\s*MB/i);
    expect(
      mapPosterUploadError(
        new PosterUploadError({ code: "FILE_EMPTY", message: "empty" }),
      ),
    ).toMatch(/rỗng/i);
    expect(mapPosterUploadError({ status: 403 })).toMatch(/quyền/i);
    expect(mapPosterUploadError({ status: 429, retryAfterSeconds: 30 })).toMatch(
      /30/,
    );
    expect(mapPosterUploadError({ status: 503 })).toMatch(/chưa được cấu hình/i);
    expect(
      mapPosterUploadError(
        new PosterUploadError({ code: "NETWORK_ERROR", message: "net" }),
      ),
    ).toMatch(/kết nối/i);
  });
});
