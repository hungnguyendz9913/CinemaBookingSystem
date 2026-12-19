import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import {
  CATALOG_STATUSES,
  ERROR_CODES,
} from "@cinema-booking-system/shared/contracts";
import { ArchiveMovieDialog } from "../../components/admin-catalog/archive-movie-dialog.jsx";
import { MovieForm } from "../../components/admin-catalog/movie-form.jsx";
import { Alert } from "../../components/ui/alert.jsx";
import { Badge } from "../../components/ui/badge.jsx";
import { Button } from "../../components/ui/button.jsx";
import { Card } from "../../components/ui/card.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import { Toast } from "../../components/ui/toast.jsx";
import {
  useAdminMovie,
  useCreateMovie,
  useUpdateMovie,
} from "../../features/admin-catalog/hooks.js";
import { mapCatalogApiError } from "../../features/admin-catalog/validation-messages.js";

/**
 * SCR-ADM-08 — Create or edit movie configuration, poster preview, and DEC-06 archive/restore.
 * @param {{ mode: "create" | "edit" }} props
 */
export function AdminMovieEditorPage({ mode }) {
  const { movieId } = useParams();
  const navigate = useNavigate();
  const isEdit = mode === "edit";

  const movieQuery = useAdminMovie(isEdit ? movieId : undefined);
  const createMovieMutation = useCreateMovie();
  const updateMovieMutation = useUpdateMovie(movieId ?? "");

  const [toastMessage, setToastMessage] = useState(
    /** @type {string | null} */ (null),
  );
  const [lifecycleAlert, setLifecycleAlert] = useState(
    /** @type {{ variant: "error" | "warning" | "info", title: string, message: string } | null} */ (
      null
    ),
  );
  const [archiveDialogTarget, setArchiveDialogTarget] = useState(
    /** @type {"active" | "archived" | null} */ (null),
  );

  async function handleFormSubmit(payload) {
    setLifecycleAlert(null);
    setToastMessage(null);
    if (!isEdit) {
      const created = await createMovieMutation.mutateAsync(payload);
      navigate(`/admin/movies/${created.id}/edit`, { replace: true });
      setToastMessage(`Đã tạo phim "${created.title}".`);
      return;
    }

    const updated = await updateMovieMutation.mutateAsync(payload);
    setToastMessage(`Đã cập nhật thông tin phim "${updated.title}".`);
  }

  async function handleLifecycleConfirm() {
    if (!archiveDialogTarget) return;
    const targetStatus = archiveDialogTarget;
    setLifecycleAlert(null);
    setToastMessage(null);
    try {
      const updated = await updateMovieMutation.mutateAsync({
        status: targetStatus,
      });
      setArchiveDialogTarget(null);
      setToastMessage(
        targetStatus === CATALOG_STATUSES.ARCHIVED
          ? `Đã lưu trữ phim "${updated.title}".`
          : `Đã khôi phục phim "${updated.title}".`,
      );
    } catch (err) {
      setArchiveDialogTarget(null);
      setLifecycleAlert(
        mapCatalogApiError(err, {
          action:
            targetStatus === CATALOG_STATUSES.ARCHIVED ? "archive" : "restore",
        }),
      );
      if (err?.code === ERROR_CODES.CATALOG_IN_USE || err?.status === 409) {
        movieQuery.refetch();
      }
    }
  }

  if (isEdit && movieQuery.isLoading) {
    return (
      <section aria-label="Đang tải thông tin phim" className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-96 w-full" />
      </section>
    );
  }

  if (isEdit && movieQuery.isError) {
    const err = /** @type {any} */ (movieQuery.error);
    const isNotFound =
      err?.status === 404 || err?.code === ERROR_CODES.RESOURCE_NOT_FOUND;

    return (
      <section aria-labelledby="movie-error-heading" className="space-y-4">
        <Card className="space-y-4">
          <h1
            id="movie-error-heading"
            className="text-xl font-bold text-[var(--foreground)]"
          >
            {isNotFound
              ? "Không tìm thấy phim yêu cầu"
              : "Không thể tải thông tin phim"}
          </h1>
          <Alert variant="error" title={isNotFound ? "Bản ghi không tồn tại" : "Lỗi tải dữ liệu"}>
            <p>
              {isNotFound
                ? "Phim không tồn tại hoặc không thuộc quyền truy cập của bạn."
                : "Đã xảy ra lỗi khi đọc thông tin phim. Vui lòng thử lại."}
            </p>
          </Alert>
          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => navigate("/admin/movies")}
            >
              Quay lại danh sách
            </Button>
            {!isNotFound && (
              <Button type="button" onClick={() => movieQuery.refetch()}>
                Thử lại
              </Button>
            )}
          </div>
        </Card>
      </section>
    );
  }

  const movie = isEdit ? movieQuery.data : undefined;
  const isArchived = movie?.status === CATALOG_STATUSES.ARCHIVED;

  return (
    <section aria-labelledby="admin-movie-editor-heading" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--primary)]">
            SCR-ADM-08 · Cấu hình phim
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <h1
              id="admin-movie-editor-heading"
              className="text-2xl font-bold text-[var(--foreground)] md:text-[28px]"
            >
              {isEdit ? `Chỉnh sửa: ${movie?.title ?? ""}` : "Thêm phim mới"}
            </h1>
            {isEdit && movie && (
              <Badge variant={isArchived ? "warning" : "success"}>
                {isArchived ? "Đã lưu trữ" : "Đang hoạt động"}
              </Badge>
            )}
          </div>
        </div>

        {isEdit && movie && (
          <Button
            type="button"
            variant={isArchived ? "secondary" : "destructive"}
            disabled={updateMovieMutation.isPending}
            onClick={() =>
              setArchiveDialogTarget(
                isArchived
                  ? CATALOG_STATUSES.ACTIVE
                  : CATALOG_STATUSES.ARCHIVED,
              )
            }
          >
            {isArchived ? "Khôi phục phim" : "Lưu trữ phim"}
          </Button>
        )}
      </div>

      <Toast
        message={toastMessage}
        onDismiss={() => setToastMessage(null)}
      />

      {lifecycleAlert && (
        <Alert variant={lifecycleAlert.variant} title={lifecycleAlert.title}>
          <p>{lifecycleAlert.message}</p>
        </Alert>
      )}

      <MovieForm
        key={isEdit ? `${movie?.id}-${movie?.posterUrl ?? ""}-${movie?.title ?? ""}` : "create"}
        mode={mode}
        initialMovie={movie}
        onSubmitPayload={handleFormSubmit}
        onBackToList={() => navigate("/admin/movies")}
        isBusy={
          createMovieMutation.isPending || updateMovieMutation.isPending
        }
      />

      {isEdit && movie && (
        <ArchiveMovieDialog
          open={Boolean(archiveDialogTarget)}
          targetStatus={archiveDialogTarget ?? CATALOG_STATUSES.ARCHIVED}
          movieTitle={movie.title}
          isPending={updateMovieMutation.isPending}
          onCancel={() => setArchiveDialogTarget(null)}
          onConfirm={handleLifecycleConfirm}
        />
      )}
    </section>
  );
}
