import {
  useEditorExit,
  reconcileEditorDraft,
  planPatch,
  conflictAlert,
  pendingPatch,
  confirmsPatch,
} from "../features/pricing/editor-consistency.js";
import { usePendingCreates, pendingCreateAlert } from "../features/pricing/pending-create.js";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import {
  DAY_TYPE_LIST,
  ERROR_CODES,
  SCREENING_FORMAT_LIST,
  TIME_SLOT_LIST,
} from "@cinema-booking-system/shared/contracts";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { ConfirmDialog } from "../features/pricing/confirm-dialog.jsx";
import { useActionFocus } from "../features/pricing/use-action-focus.js";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { Select } from "../components/ui/select.jsx";
import {
  DAY_TYPE_LABELS,
  SCREENING_FORMAT_LABELS,
  TIME_SLOT_LABELS,
  buildReturnListPath,
  localizePricingFieldError,
  mapPricingApiError,
  matchesSubmittedPriceTable,
  parsePriceTableFormToPayload,
  priceTableDtoToFormValues,
  priceTableFormSchema,
  reconcileCreatedRecord,
  toSafeSearchQuery,
} from "../features/pricing/helpers.js";
import { PricingPreviewPanel } from "../features/pricing/pricing-preview-panel.jsx";
import {
  PRICING_QUERY_KEYS,
  useAdminPriceTableQuery,
  useCinemaClusterOptionsQuery,
  useCreatePriceTableMutation,
  usePricingAdminApi,
  useUpdatePriceTableMutation,
} from "../features/pricing/queries.js";

const DEFAULT_FORM_VALUES = {
  name: "",
  cinemaClusterId: "",
  format: /** @type {"" | "2d" | "3d" | "imax"} */ (""),
  dayType: /** @type {"" | "weekday" | "weekend" | "holiday"} */ (""),
  timeSlot: /** @type {"" | "morning" | "afternoon" | "evening" | "late"} */ (""),
  validFrom: "",
  validTo: "",
  priority: "0",
  regularPriceVnd: "75000",
  vipPriceVnd: "100000",
  couplePriceVnd: "180000",
  active: true,
};

const SERVER_FIELD_MAP = {
  name: "name",
  "criteria.cinemaClusterId": "cinemaClusterId",
  "criteria.format": "format",
  "criteria.dayType": "dayType",
  "criteria.timeSlot": "timeSlot",
  "criteria.validFrom": "validFrom",
  "criteria.validTo": "validTo",
  priority: "priority",
  regularPriceVnd: "regularPriceVnd",
  vipPriceVnd: "vipPriceVnd",
  couplePriceVnd: "couplePriceVnd",
  active: "active",
};

/**
 * Format raw numeric input text as live VND preview without mutating user input.
 * @param {string} raw
 */
function formatVndPreview(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) return null;
  return formatVnd(parsed);
}

/**
 * SCR-ADM-10 — Ticket price-table create/edit screen (`/admin/prices/new`, `/admin/prices/:priceTableId/edit`).
 * Keyed by `priceTableId ?? "new"` so switching between create, edit, and another price table
 * starts with clean form, alert, and DOM state (`react.dev/learn/you-might-not-need-an-effect`).
 */
export function AdminPriceTableEditorPage() {
  const priceTableId = useParams().priceTableId?.toLowerCase();
  return <AdminPriceTableEditorInner key={priceTableId ?? "new"} priceTableId={priceTableId} />;
}

/**
 * @param {{ priceTableId?: string }} props
 */
function AdminPriceTableEditorInner({ priceTableId }) {
  const isEdit = Boolean(priceTableId);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const routeState = /** @type {any} */ (location.state ?? {});
  const returnSearch =
    typeof routeState.returnSearch === "string" ? routeState.returnSearch : "";
  const listPath = buildReturnListPath("/admin/prices", returnSearch);

  const { user } = useAuthSession();
  const attemptKey = `pricing:pending-create:${user.id}`;
  const submitting = useRef(false);
  const attempts = usePendingCreates(
    attemptKey,
    priceTableFormSchema,
    parsePriceTableFormToPayload,
    matchesSubmittedPriceTable,
  );
  const patchAttempt = pendingPatch(attemptKey + ":patch:" + priceTableId);
  const [pendingPayload, setPendingPayload] = useState(() =>
    isEdit ? patchAttempt.read() : attempts.latest(),
  );
  const [formAlert, setFormAlert] = useState(null);
  const [reconciling, setReconciling] = useState(false);
  const [reconciledMatchId, setReconciledMatchId] = useState(null);

  const api = usePricingAdminApi();
  const clustersQuery = useCinemaClusterOptionsQuery();
  const detailQuery = useAdminPriceTableQuery(priceTableId);
  const createMutation = useCreatePriceTableMutation();
  const updateMutation = useUpdatePriceTableMutation(priceTableId);

  // Single source of truth = server-confirmed React Query data (COMMON-08).
  // Never let stale router history.state override refreshed server data on reload.
  const activeTable = isEdit ? (detailQuery.data ?? null) : null;

  const createdNameHint =
    typeof routeState.createdName === "string"
      ? routeState.createdName
      : (activeTable?.name ?? "");

  const visibleFormAlert =
    formAlert ??
    (pendingPayload
      ? mapPricingApiError(
          { status: 0 },
          { operation: isEdit ? "update" : "create" },
        )
      : null) ??
    (isEdit && routeState.justCreated && activeTable
      ? {
          variant: /** @type {const} */ ("success"),
          title: "Đã tạo bảng giá mới",
          message: `Bảng giá "${createdNameHint || activeTable.name}" đã được tạo thành công. Các chỉnh sửa tiếp theo sẽ cập nhật trực tiếp bản ghi này.`,
          uncertainOutcome: false,
        }
      : null);

  const isOutcomeUncertain = Boolean(visibleFormAlert?.uncertainOutcome);

  const initialFormValues = activeTable
    ? priceTableDtoToFormValues(activeTable)
    : pendingPayload ? priceTableDtoToFormValues(pendingPayload) : DEFAULT_FORM_VALUES;

  const {
    register,
    handleSubmit,
    reset,
    setError,
    control,
    getValues,
    setValue,
    formState: { dirtyFields, errors, isDirty, isSubmitting },
  } = useForm({
    resolver: zodResolver(priceTableFormSchema),
    defaultValues: initialFormValues,
  });

  const isBusy =
    isSubmitting || createMutation.isPending || updateMutation.isPending;
  const fieldsLocked =
    isSubmitting ||
    createMutation.isPending ||
    updateMutation.isPending ||
    isOutcomeUncertain ||
    reconciling;
  const rememberSaveFocus = useActionFocus(isBusy);

  const lastSyncedSignatureRef = useRef(
    isEdit && activeTable?.id === priceTableId
      ? JSON.stringify(priceTableDtoToFormValues(activeTable))
      : isEdit
        ? ""
        : "new",
  );

  // Sync latest server-confirmed data whenever the form is clean (COMMON-08) without clobbering active user edits.
  useEffect(() => {
    if (!isEdit) {
      if (lastSyncedSignatureRef.current !== "new") {
        lastSyncedSignatureRef.current = "new";
        reset(DEFAULT_FORM_VALUES);
      }
      return;
    }
    if (activeTable && activeTable.id === priceTableId && !isDirty) {
      const nextValues = priceTableDtoToFormValues(activeTable);
      const nextSignature = JSON.stringify(nextValues);
      if (lastSyncedSignatureRef.current !== nextSignature) {
        lastSyncedSignatureRef.current = nextSignature;
        reset(nextValues);
      }
    }
  }, [isEdit, priceTableId, activeTable, isDirty, reset]);

  // Guard all in-app navigation (Hủy, Quay lại danh sách, breadcrumb, sidebar, conflict links, Back) when dirty (COMMON-09 / OPERATIONS-04).
  const { blocker, leave, mounted } = useEditorExit(isDirty);

  // Guard browser tab close / reload when dirty.
  useEffect(() => {
    if (!isDirty) return undefined;
    /** @param {BeforeUnloadEvent} event */
    function handleBeforeUnload(event) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const regularValue = useWatch({ control, name: "regularPriceVnd" });
  const vipValue = useWatch({ control, name: "vipPriceVnd" });
  const coupleValue = useWatch({ control, name: "couplePriceVnd" });

  const clusters = clustersQuery.data?.items ?? [];
  const clustersAvailable = clustersQuery.data?.available !== false;
  const clustersTruncated = Boolean(clustersQuery.data?.hasMore);
  const conflictingTableIds = activeTable?.conflictingTableIds ?? [];

  async function onSubmit(values) {
    if (submitting.current || isOutcomeUncertain || reconciling) return;
    submitting.current = true;
    let patchSent = false;
    setFormAlert(null);
    setReconciledMatchId(null);
    const payload = parsePriceTableFormToPayload(values);

    try {
      if (!isEdit) {
        const previous = attempts.find(payload);
        if (previous) {
          setPendingPayload(previous);
          return;
        }
        attempts.add(values);
        const created = await createMutation.mutateAsync(payload);
        attempts.remove(payload);
        if (!mounted.current) return;
        leave(() =>
          navigate(`/admin/prices/${created.id}/edit`, {
            replace: true,
            state: {
              returnSearch,
              justCreated: true,
              createdName: created.name,
            },
          }),
        );
        return;
      }

      const existingAttempt = patchAttempt.read();
      if (existingAttempt) {
        setPendingPayload(existingAttempt);
        return;
      }
      const original = parsePriceTableFormToPayload(
        JSON.parse(lastSyncedSignatureRef.current),
      );
      const latest = await detailQuery.refetch({ throwOnError: true });
      if (!mounted.current) return;
      if (!latest.data || latest.data.id !== priceTableId)
        throw new Error("Missing current record");
      const patch = planPatch(
        original,
        payload,
        parsePriceTableFormToPayload(priceTableDtoToFormValues(latest.data)),
      );
      if (!patch) {
        setFormAlert(conflictAlert);
        return;
      }
      let updated = latest.data;
      if (Object.keys(patch).length) {
        if (!patchAttempt.save(patch)) {
          setPendingPayload(patchAttempt.read());
          return;
        }
        patchSent = true;
        updated = await updateMutation.mutateAsync({
          payload: patch,
          current: patchAttempt.current,
        });
        if (!patchAttempt.save(null) || !mounted.current) return;
      }
      const nextValues = priceTableDtoToFormValues(updated);
      lastSyncedSignatureRef.current = JSON.stringify(nextValues);
      reset(nextValues);
      setPendingPayload(null);
      setFormAlert({
        variant: "success",
        title: "Đã cập nhật bảng giá",
        message: `Bảng giá "${updated.name}" đã được lưu trên máy chủ.`,
        uncertainOutcome: false,
      });
    } catch (err) {
      if (patchSent && !patchAttempt.current()) return;
      if (isEdit && !patchSent) {
        setFormAlert({
          variant: "error",
          title: "Không thể kiểm tra dữ liệu mới nhất",
          message: "Chưa gửi thay đổi. Vui lòng thử lại.",
          uncertainOutcome: false,
        });
        return;
      }
      if (
        isEdit &&
        !mapPricingApiError(err, { operation: "update" }).uncertainOutcome
      )
        patchAttempt.save(null);
      if (err?.code === ERROR_CODES.VALIDATION_ERROR && err.status === 422 && Array.isArray(err.details)) {
        if (!isEdit) attempts.remove(payload);
        let mappedAny = false;
        for (const item of err.details) {
          const targetField = SERVER_FIELD_MAP[item.field];
          if (targetField) {
            mappedAny = true;
            setError(/** @type {any} */ (targetField), {
              type: "server",
              message: localizePricingFieldError(item.field, item.message),
            });
          }
        }
        if (mappedAny) {
          setFormAlert({
            variant: "error",
            title: "Dữ liệu chưa hợp lệ",
            message:
              "Vui lòng kiểm tra các lỗi được đánh dấu bên dưới và lưu lại.",
            uncertainOutcome: false,
          });
          return;
        }
      }

      const mapped = mapPricingApiError(err, {
        operation: isEdit ? "update" : "create",
      });
      if (mapped.uncertainOutcome) {
        setPendingPayload(isEdit ? patchAttempt.read() : payload);
        void queryClient.invalidateQueries({
          queryKey: PRICING_QUERY_KEYS.priceTablesLists,
          refetchType: "none",
        });
        void queryClient.invalidateQueries({
          queryKey: PRICING_QUERY_KEYS.pricePreviews,
          refetchType: "none",
        });
      }
      if (!isEdit && !mapped.uncertainOutcome) attempts.remove(payload);
      setFormAlert(mapped);
    } finally {
      submitting.current = false;
    }
  }

  async function handleReconcileUncertainOutcome() {
    if (reconciling) return;
    setReconciling(true);
    try {
      if (!isEdit) {
        if (!pendingPayload) {
          setFormAlert({
            variant: "warning",
            title: "Chưa xác định được kết quả lưu",
            message:
              "Không đủ thông tin của lần gửi trước để tự động đối soát. Nút lưu tiếp tục được khóa; vui lòng mở danh sách để kiểm tra trước khi tạo mới.",
            uncertainOutcome: true,
          });
          return;
        }
        const safeSearchQ = toSafeSearchQuery(pendingPayload.name);
        const outcome = await reconcileCreatedRecord({
          fetchPage: ({ page, pageSize }) =>
            api.listPriceTables({
              page,
              pageSize,
              q: safeSearchQ,
              active: pendingPayload.active,
              cinemaClusterId:
                pendingPayload.criteria.cinemaClusterId ?? undefined,
              format: pendingPayload.criteria.format ?? undefined,
              dayType: pendingPayload.criteria.dayType ?? undefined,
              timeSlot: pendingPayload.criteria.timeSlot ?? undefined,
            }),
          matches: (item) => matchesSubmittedPriceTable(item, pendingPayload),
        });
        if (outcome.status === "found") {
          setReconciledMatchId(outcome.match.id);
          setFormAlert({
            variant: "warning",
            title: "Đã tìm thấy bảng giá trên máy chủ",
            message: `Có bảng giá "${outcome.match.name}" trùng thông tin đã gửi. Bản ghi này có thể đã tồn tại từ trước. Hãy mở để kiểm tra trước khi thay đổi.`,
            uncertainOutcome: true,
          });
          return;
        }
        if (outcome.status === "inconclusive") {
          setReconciledMatchId(null);
          const countSummary =
            outcome.totalItems !== null
              ? `${outcome.scannedCount}/${outcome.totalItems}`
              : `${outcome.scannedCount}`;
          setFormAlert({
            variant: "warning",
            title: "Chưa thể xác minh đầy đủ",
            message: `Hệ thống đã rà soát ${countSummary} bảng giá nhưng chưa xác định được một bản ghi duy nhất. Nút lưu tiếp tục được khóa để tránh tạo bản ghi trùng; vui lòng mở danh sách kiểm tra trực tiếp.`,
            uncertainOutcome: true,
          });
          return;
        }
        setReconciledMatchId(null);
        setFormAlert(pendingCreateAlert);
        return;
      }

      const pending = patchAttempt.read();
      const refetched = await detailQuery.refetch({ throwOnError: true });
      if (!refetched.isSuccess || refetched.isError || !refetched.data) {
        throw refetched.error ?? new Error("Refetch did not confirm server state");
      }
      if (!patchAttempt.current())
        throw new Error("Attempt changed during verification");
      if (
        pending &&
        !confirmsPatch(pending, {
          ...refetched.data,
          ...parsePriceTableFormToPayload(
            priceTableDtoToFormValues(refetched.data),
          ),
        })
      ) {
        setFormAlert({
          variant: "warning",
          title: "Chưa xác định được kết quả lưu",
          message:
            "Dữ liệu mới nhất chưa khớp với yêu cầu đã gửi. Hãy kiểm tra lại sau.",
          uncertainOutcome: true,
        });
        return;
      }
      patchAttempt.save(null);
      const nextValues = priceTableDtoToFormValues(refetched.data);
      const retained = reconcileEditorDraft(nextValues, {
        getValues,
        dirtyFields,
        reset,
        setValue,
        lastSyncedSignatureRef,
      });
      setPendingPayload(null);
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.priceTablesLists,
      });
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.pricePreviews,
      });
      setFormAlert({
        variant: "info",
        title: "Đã tải lại dữ liệu mới nhất từ máy chủ",
        message: retained
          ? "Các thay đổi chưa lưu vẫn được giữ trên biểu mẫu. Hãy kiểm tra lại trước khi lưu."
          : "Biểu mẫu đã được đồng bộ với dữ liệu xác nhận hiện tại trên máy chủ. Hãy kiểm tra lại trước khi lưu thay đổi mới.",
        uncertainOutcome: false,
      });
    } catch {
      setFormAlert({
        variant: "warning",
        title: "Chưa xác định được kết quả lưu",
        message:
          "Vẫn chưa thể kết nối tới máy chủ để đối soát. Nút lưu tiếp tục được khóa để tránh tạo bản ghi trùng; hãy thử kiểm tra lại hoặc mở danh sách.",
        uncertainOutcome: true,
      });
    } finally {
      setReconciling(false);
    }
  }

  function handleNavigateBack() {
    navigate(listPath);
  }

  function handleVerifyListAfterUncertainSave() {
    // Cancelling the discard dialog must not refetch the open editor.
    void queryClient.invalidateQueries({
      queryKey: PRICING_QUERY_KEYS.priceTablesLists,
      refetchType: "none",
    });
    navigate(listPath);
  }

  if (isEdit && detailQuery.isLoading && !activeTable) {
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4">
        <div
          role="status"
          aria-live="polite"
          className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6"
        >
          <p className="text-sm text-[var(--muted-foreground)]">
            Đang tải thông tin bảng giá...
          </p>
          <div className="h-10 animate-pulse rounded-lg bg-[var(--muted)]" />
          <div className="h-10 animate-pulse rounded-lg bg-[var(--muted)]" />
        </div>
      </section>
    );
  }

  if (isEdit && /** @type {any} */ (detailQuery.error)?.status === 404 && !activeTable) {
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4">
        <Alert variant="error" title="Không tìm thấy bảng giá">
          <p>
            Bảng giá vé bạn yêu cầu không tồn tại hoặc mã định danh không hợp lệ.
          </p>
          <div className="mt-3">
            <Link
              to={listPath}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--muted)]"
            >
              <ArrowLeft aria-hidden="true" className="h-4 w-4" />
              Quay lại danh sách
            </Link>
          </div>
        </Alert>
      </section>
    );
  }

  if (isEdit && detailQuery.error && !activeTable) {
    const mapped = mapPricingApiError(detailQuery.error);
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4">
        <Alert variant={mapped.variant} title={mapped.title}>
          <p>{mapped.message}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="compact"
              onClick={() => void detailQuery.refetch()}
            >
              Thử lại
            </Button>
            <Link
              to={listPath}
              className="inline-flex min-h-11 items-center rounded-lg border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-semibold text-[var(--foreground)]"
            >
              Quay lại danh sách
            </Link>
          </div>
        </Alert>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="price-editor-heading"
      className="mx-auto w-full max-w-3xl space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Đường dẫn" className="flex items-center gap-2 text-sm">
          <Link
            to={listPath}
            className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:underline"
          >
            Bảng giá
          </Link>
          <span aria-hidden="true" className="text-[var(--muted-foreground)]">
            &gt;
          </span>
          <span className="font-semibold text-[var(--foreground)]">
            {isEdit ? "Chỉnh sửa bảng giá" : "Tạo / Sửa bảng giá"}
          </span>
        </nav>

        <Link
          to={listPath}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--card)] px-3.5 py-2 text-sm font-semibold text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          Quay lại danh sách
        </Link>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <h1
          id="price-editor-heading"
          className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
        >
          Cấu hình bảng giá vé (VND)
        </h1>
        {activeTable && (
          <Badge variant={activeTable.active ? "success" : "neutral"}>
            {activeTable.active && (
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
            )}
            {activeTable.active ? "Đang áp dụng" : "Ngưng áp dụng"}
          </Badge>
        )}
      </div>

      {visibleFormAlert && (
        <Alert
          variant={visibleFormAlert.variant}
          title={visibleFormAlert.title}
        >
          <p>{visibleFormAlert.message}</p>
          {visibleFormAlert === conflictAlert && (
            <Button
              type="button"
              variant="secondary"
              size="compact"
              className="mt-3"
              onClick={() => {
                if (!detailQuery.data) return;
                const nextValues = priceTableDtoToFormValues(detailQuery.data);
                lastSyncedSignatureRef.current = JSON.stringify(nextValues);
                reset(nextValues);
                setFormAlert(null);
              }}
            >
              Bỏ bản nháp và tải dữ liệu mới nhất
            </Button>
          )}
          {visibleFormAlert.uncertainOutcome && (
            <div className="mt-3 flex flex-wrap gap-2">
              {reconciledMatchId && (
                <Link
                  to={`/admin/prices/${reconciledMatchId}/edit`}
                  state={{ returnSearch }}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[var(--primary)] px-3.5 py-2 text-sm font-semibold text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)]"
                >
                  Mở bản ghi đã tồn tại
                </Link>
              )}
              <Button
                type="button"
                variant="secondary"
                size="compact"
                loading={reconciling}
                loadingLabel="Đang đối soát..."
                onClick={() => void handleReconcileUncertainOutcome()}
              >
                Kiểm tra trạng thái trên máy chủ
              </Button>
              {!isEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="compact"
                  disabled={reconciling || isBusy}
                  onClick={() => {
                    reset(DEFAULT_FORM_VALUES);
                    setPendingPayload(null);
                    setFormAlert(null);
                    setReconciledMatchId(null);
                  }}
                >
                  Tạo bảng giá khác
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="compact"
                disabled={reconciling}
                onClick={handleVerifyListAfterUncertainSave}
              >
                Kiểm tra danh sách trước khi gửi lại
              </Button>
            </div>
          )}
        </Alert>
      )}

      {conflictingTableIds.length > 0 && (
        <Alert
          variant="warning"
          title="Cảnh báo trùng tiêu chí cùng độ ưu tiên"
        >
          <p>
            Bảng giá này hiện trùng tiêu chí áp dụng với{" "}
            {conflictingTableIds.length} bảng giá đang áp dụng khác ở cùng độ ưu
            tiên. Hãy điều chỉnh độ ưu tiên hoặc thu hẹp tiêu chí để tránh chặn
            thanh toán:
          </p>
          <ul className="mt-2 list-disc pl-5">
            {conflictingTableIds.map((conflictId, index) => (
              <li key={conflictId}>
                <Link
                  to={`/admin/prices/${conflictId}/edit`}
                  state={{ returnSearch }}
                  className="font-semibold underline underline-offset-2"
                >
                  Xem bảng giá xung đột #{index + 1}
                </Link>
              </li>
            ))}
          </ul>
        </Alert>
      )}

      <Card>
        <form
          onSubmitCapture={rememberSaveFocus}
          onSubmit={(event) => void handleSubmit(onSubmit)(event)}
          noValidate
          className="space-y-5"
        >
          <div className="space-y-1.5">
            <Label htmlFor="price-name" required>
              Tên bảng giá
            </Label>
            <Input
              id="price-name"
              aria-required="true"
              placeholder="Ví dụ: Giá chuẩn 2D"
              invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "price-name-error" : undefined}
              readOnly={fieldsLocked}
              {...register("name")}
            />
            {errors.name && (
              <p
                id="price-name-error"
                role="alert"
                className="text-sm font-medium text-[var(--error-fg)]"
              >
                {errors.name.message}
              </p>
            )}
          </div>

          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
            <h2 className="text-sm font-semibold text-[var(--foreground)]">
              Tiêu chí áp dụng
            </h2>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="price-format">Định dạng chiếu</Label>
                <Select
                  id="price-format"
                  disabled={fieldsLocked}
                  {...register("format")}
                >
                  <option value="">Tất cả định dạng</option>
                  {SCREENING_FORMAT_LIST.map((item) => (
                    <option key={item} value={item}>
                      {SCREENING_FORMAT_LABELS[item]}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="price-day-type">Loại ngày áp dụng</Label>
                <Select
                  id="price-day-type"
                  disabled={fieldsLocked}
                  {...register("dayType")}
                >
                  <option value="">Tất cả loại ngày</option>
                  {DAY_TYPE_LIST.map((item) => (
                    <option key={item} value={item}>
                      {DAY_TYPE_LABELS[item]}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="price-priority" required>
                  Độ ưu tiên
                </Label>
                <Input
                  id="price-priority"
                  aria-required="true"
                  type="number"
                  inputMode="numeric"
                  invalid={Boolean(errors.priority)}
                  aria-describedby={
                    errors.priority ? "price-priority-error" : undefined
                  }
                  readOnly={fieldsLocked}
                  {...register("priority")}
                />
                {errors.priority && (
                  <p
                    id="price-priority-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {errors.priority.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="price-cluster">Cụm rạp áp dụng</Label>
                {clustersAvailable &&
                clusters.length > 0 &&
                !clustersTruncated ? (
                  <Select
                    id="price-cluster"
                    invalid={Boolean(errors.cinemaClusterId)}
                    aria-describedby={
                      errors.cinemaClusterId ? "price-cluster-error" : undefined
                    }
                    disabled={fieldsLocked}
                    {...register("cinemaClusterId")}
                  >
                    <option value="">Toàn hệ thống (Tất cả cụm rạp)</option>
                    {clusters.map((cluster) => (
                      <option key={cluster.id} value={cluster.id}>
                        {cluster.name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <div className="space-y-1">
                    <Input
                      id="price-cluster"
                      list={
                        clusters.length > 0
                          ? "cinema-clusters-datalist"
                          : undefined
                      }
                      placeholder="Để trống = toàn hệ thống"
                      invalid={Boolean(errors.cinemaClusterId)}
                      aria-describedby={
                        errors.cinemaClusterId
                          ? "price-cluster-error"
                          : "price-cluster-help"
                      }
                      disabled={fieldsLocked}
                      {...register("cinemaClusterId")}
                    />
                    {clusters.length > 0 && (
                      <datalist id="cinema-clusters-datalist">
                        {clusters.map((cluster) => (
                          <option key={cluster.id} value={cluster.id}>
                            {cluster.name}
                          </option>
                        ))}
                      </datalist>
                    )}
                    <p
                      id="price-cluster-help"
                      className="text-xs text-[var(--muted-foreground)]"
                    >
                      Để trống nếu áp dụng toàn hệ thống, hoặc nhập mã cụm rạp.
                    </p>
                  </div>
                )}
                {errors.cinemaClusterId && (
                  <p
                    id="price-cluster-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {errors.cinemaClusterId.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="price-time-slot">Khung giờ chiếu (GMT+7)</Label>
                <Select
                  id="price-time-slot"
                  disabled={fieldsLocked}
                  {...register("timeSlot")}
                >
                  <option value="">Tất cả khung giờ</option>
                  {TIME_SLOT_LIST.map((item) => (
                    <option key={item} value={item}>
                      {TIME_SLOT_LABELS[item]}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-3 md:items-end">
              <div className="space-y-1">
                <Label htmlFor="price-valid-from">Hiệu lực từ ngày</Label>
                <Input
                  id="price-valid-from"
                  type="date"
                  invalid={Boolean(errors.validFrom)}
                  aria-describedby={
                    errors.validFrom ? "price-valid-from-error" : undefined
                  }
                  readOnly={fieldsLocked}
                  {...register("validFrom")}
                />
                {errors.validFrom && (
                  <p
                    id="price-valid-from-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {errors.validFrom.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="price-valid-to">Hiệu lực đến ngày</Label>
                <Input
                  id="price-valid-to"
                  type="date"
                  invalid={Boolean(errors.validTo)}
                  aria-describedby={
                    errors.validTo ? "price-valid-to-error" : undefined
                  }
                  readOnly={fieldsLocked}
                  {...register("validTo")}
                />
                {errors.validTo && (
                  <p
                    id="price-valid-to-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {errors.validTo.message}
                  </p>
                )}
              </div>

              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold text-[var(--foreground)]">
                <input
                  id="price-active"
                  type="checkbox"
                  className="h-5 w-5 rounded border-[var(--input)] accent-[var(--primary)]"
                  disabled={fieldsLocked}
                  {...register("active")}
                />
                <span>Kích hoạt bảng giá</span>
              </label>
            </div>
          </div>

          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
            <h2 className="text-sm font-semibold text-[var(--foreground)]">
              Đơn giá theo loại ghế (VND)
            </h2>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="price-regular" required>
                  Giá Ghế Thường (VND)
                </Label>
                <Input
                  id="price-regular"
                  aria-required="true"
                  type="number"
                  min={0}
                  step={1000}
                  inputMode="numeric"
                  invalid={Boolean(errors.regularPriceVnd)}
                  aria-describedby={
                    errors.regularPriceVnd ? "price-regular-error" : undefined
                  }
                  readOnly={fieldsLocked}
                  {...register("regularPriceVnd")}
                />
                {formatVndPreview(regularValue) && (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Hiển thị: <strong>{formatVndPreview(regularValue)}</strong>
                  </p>
                )}
                {errors.regularPriceVnd && (
                  <p
                    id="price-regular-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {errors.regularPriceVnd.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="price-vip" required>
                  Giá Ghế VIP (VND)
                </Label>
                <Input
                  id="price-vip"
                  aria-required="true"
                  type="number"
                  min={0}
                  step={1000}
                  inputMode="numeric"
                  invalid={Boolean(errors.vipPriceVnd)}
                  aria-describedby={
                    errors.vipPriceVnd ? "price-vip-error" : undefined
                  }
                  readOnly={fieldsLocked}
                  {...register("vipPriceVnd")}
                />
                {formatVndPreview(vipValue) && (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Hiển thị: <strong>{formatVndPreview(vipValue)}</strong>
                  </p>
                )}
                {errors.vipPriceVnd && (
                  <p
                    id="price-vip-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {errors.vipPriceVnd.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="price-couple" required>
                  Giá Ghế Đôi (VND)
                </Label>
                <Input
                  id="price-couple"
                  aria-required="true"
                  type="number"
                  min={0}
                  step={1000}
                  inputMode="numeric"
                  invalid={Boolean(errors.couplePriceVnd)}
                  aria-describedby={
                    errors.couplePriceVnd ? "price-couple-error" : undefined
                  }
                  readOnly={fieldsLocked}
                  {...register("couplePriceVnd")}
                />
                {formatVndPreview(coupleValue) && (
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Hiển thị: <strong>{formatVndPreview(coupleValue)}</strong>{" "}
                    (1 cặp)
                  </p>
                )}
                {errors.couplePriceVnd && (
                  <p
                    id="price-couple-error"
                    role="alert"
                    className="text-sm font-medium text-[var(--error-fg)]"
                  >
                    {errors.couplePriceVnd.message}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div
            role="note"
            className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--muted)] px-4 py-3 text-xs leading-5 text-[var(--muted-foreground)]"
          >
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Thay đổi bảng giá chỉ áp dụng cho đơn mới; không sửa hồi tố các
              đặt chỗ đã khóa hoặc đã xác nhận.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--border-subtle)] pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={isBusy || reconciling}
              onClick={handleNavigateBack}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              disabled={isOutcomeUncertain || reconciling}
              loading={isBusy}
              loadingLabel="Đang lưu bảng giá..."
            >
              Lưu bảng giá
            </Button>
          </div>
        </form>
      </Card>

      <PricingPreviewPanel
        standalone
        idPrefix="editor-preview"
        returnSearch={returnSearch}
      />

      <ConfirmDialog
        open={blocker.state === "blocked"}
        title="Rời khỏi khi có thay đổi chưa lưu?"
        description="Các thay đổi bạn vừa nhập trên biểu mẫu bảng giá sẽ bị hủy và không được lưu lên máy chủ."
        confirmLabel="Rời khỏi trang"
        cancelLabel="Tiếp tục chỉnh sửa"
        confirmVariant="destructive"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </section>
  );
}
