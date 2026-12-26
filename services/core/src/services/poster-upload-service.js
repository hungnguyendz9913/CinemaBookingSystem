import { createHash } from "node:crypto";
import {
  DEFAULT_CLOUDINARY_POSTER_FOLDER,
  DEFAULT_CLOUDINARY_POSTER_PRESET,
  POSTER_UPLOAD_ALLOWED_FORMATS,
} from "@cinema-booking-system/shared/schemas";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";

/**
 * Create the Cloudinary signed movie poster upload service (`ADM-16B`, #83).
 * Keeps `CLOUDINARY_API_SECRET` strictly server-side (`ARC-06`, `SEC-09`).
 * @param {{
 *   cloudName: string,
 *   apiKey?: string,
 *   apiSecret?: string,
 *   uploadPreset?: string,
 *   folder?: string,
 *   now?: () => number,
 * }} options
 */
export function createPosterUploadService({
  cloudName,
  apiKey,
  apiSecret,
  uploadPreset = DEFAULT_CLOUDINARY_POSTER_PRESET,
  folder = DEFAULT_CLOUDINARY_POSTER_FOLDER,
  now = () => Date.now(),
}) {
  const allowedFormats = [...POSTER_UPLOAD_ALLOWED_FORMATS];
  const allowedFormatsParam = allowedFormats.join(",");

  return {
    /**
     * Generate a short-lived signed Cloudinary upload payload for Admin poster uploads.
     */
    createUploadSignature() {
      if (!apiKey || !apiSecret) {
        throw new AppError({
          statusCode: 503,
          code: ERROR_CODES.INTERNAL_ERROR,
          message: "Poster upload service is not configured",
        });
      }

      const timestamp = Math.floor(now() / 1000);
      /** @type {Record<string, string | number>} */
      const signedParams = {
        allowed_formats: allowedFormatsParam,
        folder,
        timestamp,
        upload_preset: uploadPreset,
      };

      const canonicalString = Object.keys(signedParams)
        .sort()
        .map((key) => `${key}=${signedParams[key]}`)
        .join("&");

      const signature = createHash("sha1")
        .update(`${canonicalString}${apiSecret}`)
        .digest("hex");

      return {
        uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
        cloudName,
        apiKey,
        timestamp,
        signature,
        uploadPreset,
        folder,
        allowedFormats: [...allowedFormats],
      };
    },
  };
}
