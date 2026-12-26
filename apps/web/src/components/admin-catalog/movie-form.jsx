import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useId, useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { createMovieCreateRequestSchema } from "@cinema-booking-system/shared/schemas";
import { getCloudinaryCloudName } from "../../features/admin-catalog/config.js";
import {
  localizeCatalogFieldError,
  mapCatalogApiError,
} from "../../features/admin-catalog/validation-messages.js";
import { Alert } from "../ui/alert.jsx";
import { Button } from "../ui/button.jsx";
import { Card } from "../ui/card.jsx";
import { Input } from "../ui/input.jsx";
import { Label } from "../ui/label.jsx";
import { Textarea } from "../ui/textarea.jsx";
import { GenreMultiSelect } from "./genre-multi-select.jsx";
import { PosterPreview } from "./poster-preview.jsx";
import { PosterUploadControl } from "./poster-upload-control.jsx";

function areIdArraysEqual(a, b) {
  if (a.length !== b.length) return false;
  return a.every((val, idx) => val === b[idx]);
}

/**
 * Reusable Admin movie create/edit form (`SCR-ADM-08`, `ADM-14`, `ADM-16`, `M-04`, `M-05`, `M-07`).
 * @param {{
 *   mode: "create" | "edit",
 *   initialMovie?: {
 *     id: string,
 *     title: string,
 *     description: string,
 *     durationMinutes: number,
 *     posterUrl: string | null,
 *     genres: Array<{ id: string, name: string }>,
 *     status: "active" | "archived",
 *   },
 *   onSubmitPayload: (payload: Record<string, unknown>) => Promise<unknown>,
 *   onBackToList: () => void,
 *   onDirtyChange?: (dirty: boolean) => void,
 *   isBusy?: boolean,
 * }} props
 */
export function MovieForm({
  mode,
  initialMovie,
  onSubmitPayload,
  onBackToList,
  onDirtyChange,
  isBusy = false,
}) {
  const cloudName = getCloudinaryCloudName();
  const [formAlert, setFormAlert] = useState(
    /** @type {{ variant: "error" | "warning" | "info", title: string, message: string } | null} */ (
      null
    ),
  );
  const [isUploadingPoster, setIsUploadingPoster] = useState(false);
  const [lastUploadedPosterUrl, setLastUploadedPosterUrl] = useState(
    /** @type {string | null} */ (null),
  );
  const [manualUrlOpen, setManualUrlOpen] = useState(false);

  const initialValues = useMemo(
    () => ({
      title: initialMovie?.title ?? "",
      description: initialMovie?.description ?? "",
      durationMinutes: initialMovie?.durationMinutes ?? 90,
      genreIds: (initialMovie?.genres ?? []).map((genre) => genre.id),
      posterUrl: initialMovie?.posterUrl ?? "",
    }),
    [initialMovie],
  );

  const formSchema = useMemo(
    () => createMovieCreateRequestSchema(cloudName),
    [cloudName],
  );

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    clearErrors,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: async (rawValues, context, options) => {
      const rawDuration = /** @type {unknown} */ (rawValues.durationMinutes);
      const rawPoster = /** @type {unknown} */ (rawValues.posterUrl);
      const normalized = {
        ...rawValues,
        durationMinutes:
          rawDuration === "" || rawDuration === null || rawDuration === undefined
            ? 0
            : Number(rawDuration),
        posterUrl:
          typeof rawPoster === "string" && rawPoster.trim() === ""
            ? null
            : rawPoster,
      };
      return /** @type {any} */ (zodResolver(formSchema))(
        normalized,
        context,
        options,
      );
    },
    defaultValues: initialValues,
  });

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return undefined;
    function onBeforeUnload(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const watchedTitle = useWatch({ control, name: "title" });
  const watchedPosterUrl = useWatch({ control, name: "posterUrl" });
  const watchedGenreIds = useWatch({ control, name: "genreIds" }) ?? [];
  const showManualUrlInput = manualUrlOpen || Boolean(errors.posterUrl);
  const hasPoster =
    typeof watchedPosterUrl === "string" && watchedPosterUrl.trim() !== "";

  const titleId = useId();
  const titleErrorId = useId();
  const descId = useId();
  const descErrorId = useId();
  const durationId = useId();
  const durationErrorId = useId();
  const durationHelpId = useId();
  const posterId = useId();
  const posterHelpId = useId();
  const posterErrorId = useId();
  const genreErrorId = useId();

  const submitting = isSubmitting || isBusy;
  const formLocked = submitting || isUploadingPoster;

  async function onSubmit(values) {
    if (isUploadingPoster) return;
    setFormAlert(null);
    const normalizedPoster =
      typeof values.posterUrl === "string" && values.posterUrl.trim() !== ""
        ? values.posterUrl
        : null;

    /** @type {Record<string, unknown>} */
    let payload;

    if (mode === "create") {
      payload = {
        title: values.title,
        description: values.description,
        durationMinutes: values.durationMinutes,
        genreIds: values.genreIds,
        ...(normalizedPoster !== null ? { posterUrl: normalizedPoster } : {}),
      };
    } else {
      payload = {};
      if (values.title !== initialValues.title) {
        payload.title = values.title;
      }
      if (values.description !== initialValues.description) {
        payload.description = values.description;
      }
      if (values.durationMinutes !== initialValues.durationMinutes) {
        payload.durationMinutes = values.durationMinutes;
      }
      if (!areIdArraysEqual(values.genreIds, initialValues.genreIds)) {
        payload.genreIds = values.genreIds;
      }
      const initialPoster = initialMovie?.posterUrl ?? null;
      if (normalizedPoster !== initialPoster) {
        payload.posterUrl = normalizedPoster;
      }

      if (Object.keys(payload).length === 0) {
        setFormAlert({
          variant: "info",
          title: "Chưa có thay đổi",
          message: "Hãy chỉnh sửa ít nhất một thông tin trước khi lưu thay đổi.",
        });
        return;
      }
    }

    try {
      await onSubmitPayload(payload);
      if (mode === "edit") {
        reset({
          ...values,
          posterUrl: normalizedPoster ?? "",
        });
      }
    } catch (err) {
      if (err?.code === ERROR_CODES.VALIDATION_ERROR && Array.isArray(err?.details)) {
        let mappedAny = false;
        for (const item of err.details) {
          if (
            item.field === "title" ||
            item.field === "description" ||
            item.field === "durationMinutes" ||
            item.field === "genreIds" ||
            item.field === "posterUrl"
          ) {
            mappedAny = true;
            setError(item.field, {
              type: "server",
              message: item.message,
            });
          }
        }
        if (mappedAny) {
          return;
        }
      }
      setFormAlert(
        mapCatalogApiError(err, {
          action: mode === "create" ? "create" : "update",
        }),
      );
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <Card>
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
          {formAlert && (
            <Alert variant={formAlert.variant} title={formAlert.title}>
              <p>{formAlert.message}</p>
            </Alert>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={titleId} required>
              Tên phim
            </Label>
            <Input
              id={titleId}
              invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? titleErrorId : undefined}
              placeholder="Ví dụ: Dòng Sông Ký Ức"
              disabled={submitting}
              {...register("title")}
            />
            {errors.title && (
              <p
                id={titleErrorId}
                role="alert"
                className="text-xs font-medium text-[var(--error-fg)]"
              >
                {localizeCatalogFieldError("title", errors.title.message)}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={descId} required>
              Mô tả phim
            </Label>
            <Textarea
              id={descId}
              invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? descErrorId : undefined}
              placeholder="Nhập tóm tắt nội dung phim..."
              disabled={submitting}
              {...register("description")}
            />
            {errors.description && (
              <p
                id={descErrorId}
                role="alert"
                className="text-xs font-medium text-[var(--error-fg)]"
              >
                {localizeCatalogFieldError(
                  "description",
                  errors.description.message,
                )}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={durationId} required>
              Thời lượng (phút)
            </Label>
            <Input
              id={durationId}
              type="number"
              min={1}
              step={1}
              invalid={Boolean(errors.durationMinutes)}
              aria-describedby={
                [
                  mode === "edit" ? durationHelpId : null,
                  errors.durationMinutes ? durationErrorId : null,
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              disabled={submitting}
              {...register("durationMinutes")}
            />
            {mode === "edit" && (
              <p
                id={durationHelpId}
                className="text-xs text-[var(--muted-foreground)]"
              >
                Thay đổi thời lượng chỉ áp dụng cho các suất chiếu tạo mới;
                suất chiếu đã xếp lịch giữ nguyên khoảng thời gian cũ.
              </p>
            )}
            {errors.durationMinutes && (
              <p
                id={durationErrorId}
                role="alert"
                className="text-xs font-medium text-[var(--error-fg)]"
              >
                {localizeCatalogFieldError(
                  "durationMinutes",
                  errors.durationMinutes.message,
                )}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>Thể loại</Label>
              {watchedGenreIds.length > 0 && (
                <span className="text-xs font-medium text-[var(--muted-foreground)]">
                  Đã chọn: {watchedGenreIds.length}
                </span>
              )}
            </div>
            <Controller
              control={control}
              name="genreIds"
              render={({ field }) => (
                <GenreMultiSelect
                  selectedIds={field.value}
                  selectedInitialGenres={initialMovie?.genres ?? []}
                  onChange={field.onChange}
                  disabled={submitting}
                  invalid={Boolean(errors.genreIds)}
                  errorId={errors.genreIds ? genreErrorId : undefined}
                />
              )}
            />
            {errors.genreIds && (
              <p
                id={genreErrorId}
                role="alert"
                className="text-xs font-medium text-[var(--error-fg)]"
              >
                {localizeCatalogFieldError("genreIds", errors.genreIds.message)}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <PosterUploadControl
              cloudName={cloudName}
              isPosterSynced={
                lastUploadedPosterUrl !== null &&
                (watchedPosterUrl ?? "") === lastUploadedPosterUrl
              }
              hasPoster={hasPoster}
              disabled={submitting}
              onUploadingChange={setIsUploadingPoster}
              onRemovePoster={() => {
                setLastUploadedPosterUrl(null);
                setValue("posterUrl", "", {
                  shouldDirty: true,
                  shouldValidate: true,
                });
                clearErrors("posterUrl");
              }}
              onUploaded={(secureUrl) => {
                setLastUploadedPosterUrl(secureUrl);
                setValue("posterUrl", secureUrl, {
                  shouldDirty: true,
                  shouldValidate: true,
                });
                clearErrors("posterUrl");
              }}
            />

            <div>
              <button
                type="button"
                aria-expanded={showManualUrlInput}
                onClick={() => setManualUrlOpen((prev) => !prev)}
                className="text-xs font-medium text-[var(--muted-foreground)] underline underline-offset-2 hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                {showManualUrlInput
                  ? "Ẩn nhập URL thủ công"
                  : "Nhập URL poster thủ công"}
              </button>
            </div>

            {showManualUrlInput && (
              <div className="space-y-1.5">
                <Label htmlFor={posterId}>URL poster Cloudinary</Label>
                <Input
                  id={posterId}
                  invalid={Boolean(errors.posterUrl)}
                  aria-describedby={
                    errors.posterUrl
                      ? `${posterHelpId} ${posterErrorId}`
                      : posterHelpId
                  }
                  placeholder={`https://res.cloudinary.com/${cloudName}/image/upload/v1734567890/cinema/posters/ten-phim.jpg`}
                  disabled={formLocked}
                  {...register("posterUrl", {
                    onChange: () => setLastUploadedPosterUrl(null),
                  })}
                />
                <p
                  id={posterHelpId}
                  className="text-xs text-[var(--muted-foreground)]"
                >
                  Dán URL HTTPS Cloudinary hợp lệ hoặc bỏ trống để không hiển
                  thị poster.
                </p>
                {errors.posterUrl && (
                  <p
                    id={posterErrorId}
                    role="alert"
                    className="text-xs font-medium text-[var(--error-fg)]"
                  >
                    {localizeCatalogFieldError(
                      "posterUrl",
                      errors.posterUrl.message,
                    )}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-[var(--border-subtle)] pt-4 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={formLocked}
              onClick={onBackToList}
              className="w-full sm:w-auto"
            >
              Hủy
            </Button>
            <Button
              type="submit"
              disabled={isUploadingPoster}
              loading={submitting}
              loadingLabel={mode === "create" ? "Đang tạo..." : "Đang lưu..."}
              className="w-full sm:w-auto"
            >
              {mode === "create" ? "Tạo phim" : "Lưu thay đổi"}
            </Button>
          </div>
        </form>
      </Card>

      <aside aria-label="Xem trước poster phim" className="space-y-3">
        <Card className="flex items-center gap-4 lg:sticky lg:top-6 lg:block lg:space-y-3">
          <PosterPreview
            posterUrl={watchedPosterUrl}
            title={watchedTitle}
            className="w-24 shrink-0 lg:mx-auto lg:w-full lg:max-w-[220px]"
          />
          <div className="min-w-0 lg:text-center">
            <h2 className="text-sm font-bold text-[var(--foreground)]">
              Xem trước poster (2:3)
            </h2>
          </div>
        </Card>
      </aside>
    </div>
  );
}
