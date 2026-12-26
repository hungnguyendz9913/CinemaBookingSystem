import {
  isValidCloudinaryPosterUrl,
  posterUploadSignatureResponseSchema,
  validatePosterUploadFile,
} from "@cinema-booking-system/shared/schemas";

export class PosterUploadError extends Error {
  /**
   * @param {{
   *   code: "INVALID_TYPE" | "FILE_EMPTY" | "FILE_TOO_LARGE" | "INVALID_SIGNATURE" | "UPLOAD_ABORTED" | "NETWORK_ERROR" | "UPLOAD_FAILED" | "INVALID_RESPONSE_URL",
   *   message: string,
   *   status?: number,
   * }} options
   */
  constructor({ code, message, status }) {
    super(message);
    this.name = "PosterUploadError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Upload a local movie poster image directly to Cloudinary using a short-lived Core signature (`ADM-16B`, #83).
 * Uses `XMLHttpRequest` for upload progress events and `AbortSignal` cancellation.
 * @param {{
 *   file: File,
 *   requestSignature: (options?: { signal?: AbortSignal }) => Promise<unknown>,
 *   cloudName: string,
 *   onProgress?: (percent: number) => void,
 *   signal?: AbortSignal,
 *   createXhr?: () => XMLHttpRequest,
 * }} options
 * @returns {Promise<{ secureUrl: string }>}
 */
export async function uploadPosterToCloudinary({
  file,
  requestSignature,
  cloudName,
  onProgress,
  signal,
  createXhr = () => new XMLHttpRequest(),
}) {
  const fileCheck = validatePosterUploadFile(file);
  if (!fileCheck.valid && "code" in fileCheck) {
    throw new PosterUploadError({
      code: fileCheck.code,
      message: `Invalid poster file: ${fileCheck.code}`,
    });
  }

  if (signal?.aborted) {
    throw new PosterUploadError({
      code: "UPLOAD_ABORTED",
      message: "Poster upload was cancelled",
    });
  }

  let rawSignature;
  try {
    rawSignature = await requestSignature({ signal });
  } catch (err) {
    if (signal?.aborted || err?.name === "AbortError") {
      throw new PosterUploadError({
        code: "UPLOAD_ABORTED",
        message: "Poster upload was cancelled",
      });
    }
    throw err;
  }

  const parsedSignature = posterUploadSignatureResponseSchema.safeParse(rawSignature);
  if (!parsedSignature.success) {
    throw new PosterUploadError({
      code: "INVALID_SIGNATURE",
      message: "Invalid poster upload signature payload",
    });
  }

  if (signal?.aborted) {
    throw new PosterUploadError({
      code: "UPLOAD_ABORTED",
      message: "Poster upload was cancelled",
    });
  }

  const sig = parsedSignature.data;
  const formData = new FormData();
  formData.append("file", file);
  formData.append("api_key", sig.apiKey);
  formData.append("timestamp", String(sig.timestamp));
  formData.append("signature", sig.signature);
  formData.append("upload_preset", sig.uploadPreset);
  formData.append("folder", sig.folder);
  formData.append("allowed_formats", sig.allowedFormats.join(","));

  return new Promise((resolve, reject) => {
    const xhr = createXhr();
    let settled = false;
    let lastProgress = -1;

    const emitProgress = (pct) => {
      if (pct !== lastProgress) {
        lastProgress = pct;
        onProgress?.(pct);
      }
    };

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener("abort", handleAbort);
      }
    };

    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const succeed = (value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const handleAbort = () => {
      xhr.abort();
      fail(
        new PosterUploadError({
          code: "UPLOAD_ABORTED",
          message: "Poster upload was cancelled",
        }),
      );
    };

    if (signal) {
      signal.addEventListener("abort", handleAbort, { once: true });
    }

    if (xhr.upload) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          const pct = Math.min(
            100,
            Math.max(0, Math.round((event.loaded / event.total) * 100)),
          );
          emitProgress(pct);
        }
      };
    }

    xhr.onabort = () => {
      fail(
        new PosterUploadError({
          code: "UPLOAD_ABORTED",
          message: "Poster upload was cancelled",
        }),
      );
    };

    xhr.onerror = () => {
      fail(
        new PosterUploadError({
          code: "NETWORK_ERROR",
          message: "Network error while uploading poster to Cloudinary",
        }),
      );
    };

    xhr.onload = () => {
      let body = null;
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        body = null;
      }

      if (xhr.status < 200 || xhr.status >= 300) {
        fail(
          new PosterUploadError({
            code: "UPLOAD_FAILED",
            status: xhr.status,
            message:
              (body &&
                typeof body === "object" &&
                body.error &&
                typeof body.error.message === "string" &&
                body.error.message) ||
              `Cloudinary upload failed with HTTP ${xhr.status}`,
          }),
        );
        return;
      }

      const secureUrl =
        body && typeof body === "object" && typeof body.secure_url === "string"
          ? body.secure_url
          : "";

      const expectedCloud = cloudName || sig.cloudName;
      if (!isValidCloudinaryPosterUrl(secureUrl, expectedCloud)) {
        fail(
          new PosterUploadError({
            code: "INVALID_RESPONSE_URL",
            message: "Returned poster URL does not match configured Cloudinary account",
          }),
        );
        return;
      }

      emitProgress(100);
      succeed({ secureUrl });
    };

    xhr.open("POST", sig.uploadUrl);
    xhr.send(formData);
  });
}
