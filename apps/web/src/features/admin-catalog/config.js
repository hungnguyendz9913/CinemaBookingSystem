const DEFAULT_CLOUDINARY_CLOUD_NAME = "local-dev-cinema";

/**
 * Resolve the public Cloudinary cloud name for client poster validation (`M-07`, `ARC-06`).
 * Server validation remains authoritative.
 * @returns {string}
 */
export function getCloudinaryCloudName() {
  const metaEnv = /** @type {{ env?: Record<string, string | undefined> }} */ (
    /** @type {unknown} */ (import.meta)
  ).env;
  const raw = metaEnv?.VITE_CLOUDINARY_CLOUD_NAME;
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  return trimmed || DEFAULT_CLOUDINARY_CLOUD_NAME;
}
