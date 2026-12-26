import { CheckCircle2, Trash2, Upload, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { POSTER_UPLOAD_ALLOWED_MIME_TYPES } from "@cinema-booking-system/shared/schemas";
import { useRequestPosterUploadSignature } from "../../features/admin-catalog/hooks.js";
import { uploadPosterToCloudinary } from "../../features/admin-catalog/poster-upload.js";
import { mapPosterUploadError } from "../../features/admin-catalog/validation-messages.js";
import { Button } from "../ui/button.jsx";

const ACCEPTED_MIME_STRING = POSTER_UPLOAD_ALLOWED_MIME_TYPES.join(",");

/**
 * Direct signed Cloudinary poster upload control for `SCR-ADM-08` (#83).
 * @param {{
 *   cloudName: string,
 *   isPosterSynced?: boolean,
 *   hasPoster?: boolean,
 *   disabled?: boolean,
 *   onUploaded: (secureUrl: string) => void,
 *   onRemovePoster?: () => void,
 *   onUploadingChange?: (uploading: boolean) => void,
 * }} props
 */
export function PosterUploadControl({
  cloudName,
  isPosterSynced = true,
  hasPoster = false,
  disabled = false,
  onUploaded,
  onRemovePoster,
  onUploadingChange,
}) {
  const inputId = useId();
  const fileInputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const abortRef = useRef(/** @type {AbortController | null} */ (null));
  const signatureMutation = useRequestPosterUploadSignature();

  const [status, setStatus] = useState(
    /** @type {"idle" | "uploading" | "success" | "error"} */ ("idle"),
  );
  const [progress, setProgress] = useState(0);
  const [fileName, setFileName] = useState("");
  const [errorMessage, setErrorMessage] = useState(
    /** @type {string | null} */ (null),
  );

  const isUploading = status === "uploading";

  useEffect(() => {
    onUploadingChange?.(isUploading);
  }, [isUploading, onUploadingChange]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  function handleCancelUpload() {
    abortRef.current?.abort();
    abortRef.current = null;
    setStatus("idle");
    setProgress(0);
    setErrorMessage(null);
  }

  /** @param {import("react").ChangeEvent<HTMLInputElement>} event */
  async function handleFileChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setErrorMessage(null);
    setFileName(file.name);
    setProgress(0);
    setStatus("uploading");

    try {
      const { secureUrl } = await uploadPosterToCloudinary({
        file,
        cloudName,
        requestSignature: (opts) => signatureMutation.mutateAsync(opts),
        onProgress: (pct) => {
          if (abortRef.current === controller) {
            setProgress(pct);
          }
        },
        signal: controller.signal,
      });

      if (controller.signal.aborted || abortRef.current !== controller) {
        return;
      }
      abortRef.current = null;
      setStatus("success");
      setProgress(100);
      onUploaded(secureUrl);
    } catch (err) {
      if (abortRef.current !== controller) {
        return;
      }
      abortRef.current = null;
      if (
        controller.signal.aborted ||
        err?.code === "UPLOAD_ABORTED" ||
        err?.name === "AbortError"
      ) {
        setStatus("idle");
        setProgress(0);
        return;
      }
      setStatus("error");
      setProgress(0);
      setErrorMessage(mapPosterUploadError(err));
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--muted)]/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs font-semibold text-[var(--foreground)]">
            Ảnh poster
          </p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Hỗ trợ JPG, PNG, WebP (tối đa 10 MB, tự động chuẩn hóa 800 × 1200 px).
          </p>
        </div>

        <input
          ref={fileInputRef}
          id={inputId}
          type="file"
          accept={ACCEPTED_MIME_STRING}
          aria-label="Chọn tệp ảnh poster"
          disabled={disabled || isUploading}
          onChange={handleFileChange}
          className="sr-only"
        />

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={disabled || isUploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload aria-hidden="true" className="h-4 w-4 shrink-0" />
            {isUploading ? "Đang tải lên..." : "Tải ảnh poster lên"}
          </Button>
          {isUploading ? (
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={handleCancelUpload}
            >
              <X aria-hidden="true" className="h-4 w-4 shrink-0" />
              Hủy tải lên
            </Button>
          ) : (
            hasPoster &&
            onRemovePoster && (
              <Button
                type="button"
                variant="outline"
                size="compact"
                disabled={disabled}
                onClick={onRemovePoster}
              >
                <Trash2 aria-hidden="true" className="h-4 w-4 shrink-0" />
                Xóa poster
              </Button>
            )
          )}
        </div>
      </div>

      {isUploading && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)]">
            <span className="truncate">{fileName}</span>
            <span className="font-medium text-[var(--foreground)]">
              {progress}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Tiến độ tải ảnh poster"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="h-2 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]"
          >
            <div
              className="h-full bg-[var(--primary)] transition-all duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      {status === "success" && isPosterSynced && (
        <p
          role="status"
          className="flex items-center gap-1.5 text-xs font-medium text-[var(--success-fg)]"
        >
          <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0" />
          Đã tải ảnh poster lên Cloudinary và tự động điền URL.
        </p>
      )}

      {status === "error" && errorMessage && (
        <p
          role="alert"
          className="text-xs font-medium text-[var(--error-fg)]"
        >
          {errorMessage}
        </p>
      )}
    </div>
  );
}
