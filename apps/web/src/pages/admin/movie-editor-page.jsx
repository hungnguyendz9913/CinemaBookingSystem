import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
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
import { Dialog } from "../../components/ui/dialog.jsx";
import { Skeleton } from "../../components/ui/skeleton.jsx";
import { Toast } from "../../components/ui/toast.jsx";
import {
  useAdminMovie,
  useCreateMovie,
  useUpdateMovie,
} from "../../features/admin-catalog/hooks.js";
import { mapCatalogApiError } from "../../features/admin-catalog/validation-messages.js";

/**
 * Reconstruct `/admin/movies` path with preserved list search/filter/pagination context (`SCR-ADM-07`).
 * @param {unknown} state
 * @returns {string}
 */
function buildMovieListReturnPath(state) {
  const raw =
    state && typeof state === "object" && "returnSearch" in state && typeof state.returnSearch === "string"
      ? state.returnSearch.trim()
      : "";
  if (!raw) {
    return "/admin/movies";
  }
  const normalized = raw.startsWith("?") ? raw : `?${raw}`;
  return normalized === "?" ? "/admin/movies" : `/admin/movies${normalized}`;
}

/**
 * SCR-ADM-08 — Create or edit movie configuration, poster preview, and DEC-06 archive/restore.
 * @param {{ mode: "create" | "edit" }} props
 */
export function AdminMovieEditorPage({ mode }) {
  const { movieId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const isEdit = mode === "edit";
  const returnTo = buildMovieListReturnPath(location.state);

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
  const [isFormDirty, setIsFormDirty] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);

  const isSaving =
    createMovieMutation.isPending || updateMovieMutation.isPending;

  function handleRequestBack() {
    if (isFormDirty && !isSaving) {
      setConfirmLeaveOpen(true);
      return;
    }
    navigate(returnTo);
  }

  async function handleFormSubmit(payload) {
    setLifecycleAlert(null);
    setToastMessage(null);
    if (!isEdit) {
      const created = await createMovieMutation.mutateAsync(payload);
      navigate(`/admin/movies/${created.id}/edit`, {
        replace: true,
        state: location.state,
      });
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
              onClick={() => navigate(returnTo)}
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
      <nav
        aria-label="Đường dẫn"
        className="flex flex-wrap items-center justify-between gap-2 text-sm"
      >
        <ol className="flex items-center gap-1.5 text-[var(--muted-foreground)]">
          <li>
            <button
              type="button"
              disabled={isSaving}
              onClick={handleRequestBack}
              className="rounded font-medium hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
            >
              Phim
            </button>
          </li>
          <li aria-hidden="true">/</li>
          <li
            className="font-semibold text-[var(--foreground)]"
            aria-current="page"
          >
            {isEdit ? "Chỉnh sửa phim" : "Thêm phim mới"}
          </li>
        </ol>

        <Button
          type="button"
          variant="ghost"
          size="compact"
          disabled={isSaving}
          onClick={handleRequestBack}
          className="whitespace-nowrap"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4 shrink-0" />
          Quay lại danh sách
        </Button>
      </nav>

      <div className="flex flex-wrap items-start justify-between gap-4">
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
        onBackToList={handleRequestBack}
        onDirtyChange={setIsFormDirty}
        isBusy={isSaving}
      />

      <Dialog
        open={confirmLeaveOpen}
        onClose={() => setConfirmLeaveOpen(false)}
        title="Rời khỏi biểu mẫu?"
        description="Bạn có thay đổi chưa được lưu. Nếu rời khỏi trang, các thay đổi hiện tại sẽ bị mất."
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmLeaveOpen(false)}
            >
              Ở lại chỉnh sửa
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmLeaveOpen(false);
                navigate(returnTo);
              }}
            >
              Rời trang
            </Button>
          </>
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
