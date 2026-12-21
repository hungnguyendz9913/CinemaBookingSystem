import {
  useEditorExit,
  reconcileEditorDraft,
  planPatch,
  conflictAlert,
  pendingPatch,
  confirmsPatch,
} from "../features/pricing/editor-consistency.js";
import { useAuthSession } from "../features/auth/auth-context.jsx";
import { usePendingCreates, pendingCreateAlert } from "../features/pricing/pending-create.js";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowLeft, CheckCircle2, Info, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import {
  CATALOG_STATUSES,
  ERROR_CODES,
} from "@cinema-booking-system/shared/contracts";
import { formatVnd } from "@cinema-booking-system/shared/formatters";
import { Alert } from "../components/ui/alert.jsx";
import { Badge } from "../components/ui/badge.jsx";
import { Button } from "../components/ui/button.jsx";
import { Card } from "../components/ui/card.jsx";
import { ConfirmDialog } from "../features/pricing/confirm-dialog.jsx";
import { useActionFocus } from "../features/pricing/use-action-focus.js";
import { Input } from "../components/ui/input.jsx";
import { Label } from "../components/ui/label.jsx";
import { Textarea } from "../components/ui/textarea.jsx";
import {
  buildReturnListPath,
  comboFormSchema,
  localizePricingFieldError,
  mapPricingApiError,
  matchesSubmittedCombo,
  parseComboFormToPayload,
  reconcileCreatedRecord,
  toSafeSearchQuery,
} from "../features/pricing/helpers.js";
import {
  PRICING_QUERY_KEYS,
  useAdminComboQuery,
  useCreateComboMutation,
  usePricingAdminApi,
  useUpdateComboMutation,
} from "../features/pricing/queries.js";

const DEFAULT_COMBO_VALUES = {
  name: "",
  description: "",
  unitPriceVnd: "65000",
};

/**
 * @param {any} combo
 * @returns {{ name: string, description: string, unitPriceVnd: string }}
 */
function comboDtoToFormValues(combo) {
  return {
    name: String(combo?.name ?? ""),
    description: String(combo?.description ?? ""),
    unitPriceVnd: String(combo?.unitPriceVnd ?? 0),
  };
}

function formatVndPreview(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) return null;
  return formatVnd(parsed);
}

/**
 * SCR-ADM-12 — Concession combo create/edit screen (`/admin/combos/new`, `/admin/combos/:comboId/edit`).
 * Keyed by `comboId ?? "new"` so switching between create, edit, and another combo
 * starts with clean form, alert, and DOM state.
 */
export function AdminComboEditorPage() {
  const comboId = useParams().comboId?.toLowerCase();
  return <AdminComboEditorInner key={comboId ?? "new"} comboId={comboId} />;
}

/**
 * @param {{ comboId?: string }} props
 */
function AdminComboEditorInner({ comboId }) {
  const isEdit = Boolean(comboId);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const routeState = /** @type {any} */ (location.state ?? {});
  const returnSearch =
    typeof routeState.returnSearch === "string" ? routeState.returnSearch : "";
  const listPath = buildReturnListPath("/admin/combos", returnSearch);

  const [formAlert, setFormAlert] = useState(null);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const { user } = useAuthSession();
  const attemptKey = `pricing:pending-combo:${user.id}`;
  const submitting = useRef(false);
  const attempts = usePendingCreates(
    attemptKey,
    comboFormSchema,
    parseComboFormToPayload,
    matchesSubmittedCombo,
  );
  const patchAttempt = pendingPatch(attemptKey + ":patch:" + comboId);
  const [pendingPayload, setPendingPayload] = useState(() =>
    isEdit ? patchAttempt.read() : attempts.latest(),
  );
  const [reconciling, setReconciling] = useState(false);
  const [reconciledMatchId, setReconciledMatchId] = useState(null);

  const api = usePricingAdminApi();
  const detailQuery = useAdminComboQuery(comboId);
  const createMutation = useCreateComboMutation();
  const updateMutation = useUpdateComboMutation();

  // Single source of truth = server-confirmed React Query data (COMMON-08).
  // Never let stale router history.state override refreshed server data on reload.
  const currentCombo = isEdit ? (detailQuery.data ?? null) : null;

  const createdNameHint =
    typeof routeState.createdName === "string"
      ? routeState.createdName
      : (currentCombo?.name ?? "");

  const visibleFormAlert =
    formAlert ??
    (pendingPayload
      ? mapPricingApiError(
          { status: 0 },
          { operation: isEdit ? "update" : "create" },
        )
      : null) ??
    (isEdit && routeState.justCreated && currentCombo
      ? {
          variant: /** @type {const} */ ("success"),
          title: "Đã tạo combo mới",
          message: `Combo "${createdNameHint || currentCombo.name}" đã được tạo và kích hoạt bán. Các chỉnh sửa tiếp theo sẽ cập nhật trực tiếp combo này.`,
          uncertainOutcome: false,
        }
      : null);

  const isOutcomeUncertain = Boolean(visibleFormAlert?.uncertainOutcome);

  const initialFormValues = currentCombo
    ? comboDtoToFormValues(currentCombo)
    : pendingPayload ? comboDtoToFormValues(pendingPayload) : DEFAULT_COMBO_VALUES;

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
    resolver: zodResolver(comboFormSchema),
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
    isEdit && currentCombo?.id === comboId
      ? JSON.stringify(comboDtoToFormValues(currentCombo))
      : isEdit
        ? ""
        : "new",
  );

  // Sync latest server-confirmed data whenever the form is clean (COMMON-08) without clobbering active user edits.
  useEffect(() => {
    if (!isEdit) {
      if (lastSyncedSignatureRef.current !== "new") {
        lastSyncedSignatureRef.current = "new";
        reset(DEFAULT_COMBO_VALUES);
      }
      return;
    }
    if (currentCombo && currentCombo.id === comboId && !isDirty) {
      const nextValues = comboDtoToFormValues(currentCombo);
      const nextSignature = JSON.stringify(nextValues);
      if (lastSyncedSignatureRef.current !== nextSignature) {
        lastSyncedSignatureRef.current = nextSignature;
        reset(nextValues);
      }
    }
  }, [isEdit, comboId, currentCombo, isDirty, reset]);

  // Guard all in-app navigation when form has unsaved edits (COMMON-09 / OPERATIONS-04).
  const { blocker, leave, mounted } = useEditorExit(isDirty);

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

  const unitPriceValue = useWatch({ control, name: "unitPriceVnd" });

  async function onSubmit(values) {
    if (submitting.current || isOutcomeUncertain || reconciling) return;
    submitting.current = true;
    let patchSent = false;
    setFormAlert(null);
    setReconciledMatchId(null);
    const payload = parseComboFormToPayload(values);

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
          navigate(`/admin/combos/${created.id}/edit`, {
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
      const original = parseComboFormToPayload(
        JSON.parse(lastSyncedSignatureRef.current),
      );
      const latest = await detailQuery.refetch({ throwOnError: true });
      if (!mounted.current) return;
      if (!latest.data || latest.data.id !== comboId)
        throw new Error("Missing current record");
      const patch = planPatch(
        original,
        payload,
        parseComboFormToPayload(comboDtoToFormValues(latest.data)),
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
          comboId: String(comboId),
          payload: patch,
          current: patchAttempt.current,
        });
        if (!patchAttempt.save(null) || !mounted.current) return;
      }
      syncEditorResult(updated, false);
      setPendingPayload(null);
      setFormAlert({
        variant: "success",
        title: "Đã cập nhật combo",
        message: `Combo "${updated.name}" đã được cập nhật thành công.`,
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
          if (
            item.field === "name" ||
            item.field === "description" ||
            item.field === "unitPriceVnd"
          ) {
            mappedAny = true;
            setError(item.field, {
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
              "Vui lòng kiểm tra các lỗi được đánh dấu bên dưới và thử lại.",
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
          queryKey: PRICING_QUERY_KEYS.combosLists,
        });
      }
      if (!isEdit && !mapped.uncertainOutcome) attempts.remove(payload);
      setFormAlert(mapped);
    } finally {
      submitting.current = false;
    }
  }

  function syncEditorResult(record, preserveDraft) {
    const next = comboDtoToFormValues(record);
    if (preserveDraft) {
      return reconcileEditorDraft(next, {
        getValues,
        dirtyFields,
        reset,
        setValue,
        lastSyncedSignatureRef,
      });
    }
    lastSyncedSignatureRef.current = JSON.stringify(next);
    reset(next);
    return false;
  }

  async function handleConfirmArchive() {
    if (
      !currentCombo ||
      submitting.current ||
      isOutcomeUncertain ||
      reconciling
    )
      return;
    submitting.current = true;
    let patchSent = false;
    setFormAlert(null);
    try {
      const payload = { status: CATALOG_STATUSES.ARCHIVED };
      if (!patchAttempt.save(payload)) {
        setConfirmArchiveOpen(false);
        setPendingPayload(patchAttempt.read());
        return;
      }
      patchSent = true;
      const updated = await updateMutation.mutateAsync({
        comboId: currentCombo.id,
        payload,
        current: patchAttempt.current,
      });
      if (!patchAttempt.save(null) || !mounted.current) {
        if (mounted.current) setConfirmArchiveOpen(false);
        return;
      }
      syncEditorResult(updated, true);
      setPendingPayload(null);
      setConfirmArchiveOpen(false);
      setFormAlert({
        variant: "success",
        title: "Đã lưu trữ combo",
        message: `Combo "${updated.name}" đã chuyển sang trạng thái lưu trữ.`,
        uncertainOutcome: false,
      });
    } catch (err) {
      if (patchSent && !patchAttempt.current()) {
        if (mounted.current) setConfirmArchiveOpen(false);
        return;
      }
      const mapped = mapPricingApiError(err, { operation: "update" });
      if (!mapped.uncertainOutcome) patchAttempt.save(null);
      if (mapped.uncertainOutcome) {
        void queryClient.invalidateQueries({
          queryKey: PRICING_QUERY_KEYS.combosLists,
        });
      }
      if (!mounted.current) return;
      setConfirmArchiveOpen(false);
      if (mapped.uncertainOutcome) {
        setPendingPayload(patchAttempt.read());
      }
      setFormAlert(mapped);
    } finally {
      submitting.current = false;
    }
  }

  async function handleRestore() {
    if (
      !currentCombo ||
      submitting.current ||
      isOutcomeUncertain ||
      reconciling
    )
      return;
    submitting.current = true;
    let patchSent = false;
    rememberSaveFocus();
    setFormAlert(null);
    try {
      const payload = { status: CATALOG_STATUSES.ACTIVE };
      if (!patchAttempt.save(payload)) {
        setPendingPayload(patchAttempt.read());
        return;
      }
      patchSent = true;
      const updated = await updateMutation.mutateAsync({
        comboId: currentCombo.id,
        payload,
        current: patchAttempt.current,
      });
      if (!patchAttempt.save(null) || !mounted.current) return;
      syncEditorResult(updated, true);
      setPendingPayload(null);
      setFormAlert({
        variant: "success",
        title: "Đã khôi phục combo",
        message: `Combo "${updated.name}" đã chuyển về trạng thái đang áp dụng.`,
        uncertainOutcome: false,
      });
    } catch (err) {
      if (patchSent && !patchAttempt.current()) return;
      const mapped = mapPricingApiError(err, { operation: "update" });
      if (!mapped.uncertainOutcome) patchAttempt.save(null);
      if (mapped.uncertainOutcome) {
        void queryClient.invalidateQueries({
          queryKey: PRICING_QUERY_KEYS.combosLists,
        });
      }
      if (!mounted.current) return;
      if (mapped.uncertainOutcome) {
        setPendingPayload(patchAttempt.read());
      }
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
            api.listCombos({
              page,
              pageSize,
              q: safeSearchQ,
              status: CATALOG_STATUSES.ACTIVE,
            }),
          matches: (item) => matchesSubmittedCombo(item, pendingPayload),
        });
        if (outcome.status === "found") {
          setReconciledMatchId(outcome.match.id);
          setFormAlert({
            variant: "warning",
            title: "Đã tìm thấy combo trên máy chủ",
            message: `Combo "${outcome.match.name}" (${formatVnd(outcome.match.unitPriceVnd)}) trùng thông tin đã gửi và có thể đã tồn tại từ trước. Hãy mở để kiểm tra trước khi thay đổi.`,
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
            message: `Hệ thống đã rà soát ${countSummary} combo khớp từ khóa nhưng chưa xác định được một bản ghi duy nhất. Nút lưu tiếp tục được khóa để tránh tạo bản ghi trùng; vui lòng mở danh sách kiểm tra trực tiếp.`,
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
      if (
        !refetched.isSuccess ||
        refetched.isError ||
        !refetched.data ||
        refetched.data.id !== comboId
      ) {
        throw refetched.error ?? new Error("Refetch did not confirm server state");
      }
      if (!patchAttempt.current())
        throw new Error("Attempt changed during verification");
      if (
        pending &&
        !confirmsPatch(pending, {
          ...refetched.data,
          ...parseComboFormToPayload(comboDtoToFormValues(refetched.data)),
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

      const retained = syncEditorResult(refetched.data, true);
      setPendingPayload(null);
      void queryClient.invalidateQueries({
        queryKey: PRICING_QUERY_KEYS.combosLists,
      });
      const statusLabel =
        refetched.data.status === CATALOG_STATUSES.ACTIVE
          ? "Đang áp dụng"
          : "Đã lưu trữ";
      setFormAlert({
        variant: "info",
        title: "Đã tải lại dữ liệu mới nhất từ máy chủ",
        message: retained
          ? `Trạng thái trên máy chủ là ${statusLabel}. Các thay đổi chưa lưu vẫn được giữ trên biểu mẫu.`
          : `Biểu mẫu đã được đồng bộ với dữ liệu xác nhận hiện tại trên máy chủ (${formatVnd(refetched.data.unitPriceVnd)}, trạng thái ${statusLabel}). Hãy kiểm tra lại trước khi thực hiện thay đổi mới.`,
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
      queryKey: PRICING_QUERY_KEYS.combosLists,
      refetchType: "none",
    });
    navigate(listPath);
  }

  if (isEdit && detailQuery.isLoading && !currentCombo) {
    return (
      <section className="mx-auto w-full max-w-3xl space-y-4">
        <div
          role="status"
          aria-live="polite"
          className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--card)] p-6"
        >
          <p className="text-sm text-[var(--muted-foreground)]">
            Đang tải thông tin combo...
          </p>
          <div className="h-10 animate-pulse rounded-lg bg-[var(--muted)]" />
          <div className="h-24 animate-pulse rounded-lg bg-[var(--muted)]" />
        </div>
      </section>
    );
  }

  if (isEdit && /** @type {any} */ (detailQuery.error)?.status === 404 && !currentCombo) {
    return (
      <section className="mx-auto w-full max-w-3xl space-y-4">
        <Alert variant="error" title="Không tìm thấy combo">
          <p>
            Combo bắp nước bạn yêu cầu không tồn tại hoặc mã định danh không hợp
            lệ.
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

  if (isEdit && detailQuery.error && !currentCombo) {
    const mapped = mapPricingApiError(detailQuery.error);
    return (
      <section className="mx-auto w-full max-w-3xl space-y-4">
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
      aria-labelledby="combo-editor-heading"
      className="mx-auto w-full max-w-3xl space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Đường dẫn" className="flex items-center gap-2 text-sm">
          <Link
            to={listPath}
            className="font-medium text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:underline"
          >
            Combo bắp nước
          </Link>
          <span aria-hidden="true" className="text-[var(--muted-foreground)]">
            &gt;
          </span>
          <span className="font-semibold text-[var(--foreground)]">
            {isEdit ? "Chỉnh sửa combo" : "Tạo / Sửa combo"}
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
          id="combo-editor-heading"
          className="text-[28px] font-bold leading-tight text-[var(--foreground)] md:text-[32px]"
        >
          Thông tin combo bắp nước
        </h1>
        {currentCombo && (
          <Badge
            variant={
              currentCombo.status === CATALOG_STATUSES.ACTIVE
                ? "success"
                : "neutral"
            }
          >
            {currentCombo.status === CATALOG_STATUSES.ACTIVE && (
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
            )}
            {currentCombo.status === CATALOG_STATUSES.ACTIVE
              ? "Đang áp dụng"
              : "Đã lưu trữ"}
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
                syncEditorResult(detailQuery.data, false);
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
                  to={`/admin/combos/${reconciledMatchId}/edit`}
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
                    reset(DEFAULT_COMBO_VALUES);
                    setPendingPayload(null);
                    setFormAlert(null);
                    setReconciledMatchId(null);
                  }}
                >
                  Tạo combo khác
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

      <Card>
        <form
          onSubmitCapture={rememberSaveFocus}
          onSubmit={(event) => void handleSubmit(onSubmit)(event)}
          noValidate
          className="space-y-5"
        >
          <div className="space-y-1.5">
            <Label htmlFor="combo-name" required>
              Tên combo
            </Label>
            <Input
              id="combo-name"
              aria-required="true"
              placeholder="Ví dụ: Combo Bắp Ngọt + 1 Nước Lớn"
              invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "combo-name-error" : undefined}
              readOnly={fieldsLocked}
              {...register("name")}
            />
            {errors.name && (
              <p
                id="combo-name-error"
                role="alert"
                className="text-sm font-medium text-[var(--error-fg)]"
              >
                {errors.name.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="combo-price" required>
              Đơn giá (VND)
            </Label>
            <Input
              id="combo-price"
              aria-required="true"
              type="number"
              min={0}
              step={1000}
              inputMode="numeric"
              invalid={Boolean(errors.unitPriceVnd)}
              aria-describedby={
                errors.unitPriceVnd ? "combo-price-error" : undefined
              }
              readOnly={fieldsLocked}
              {...register("unitPriceVnd")}
            />
            {formatVndPreview(unitPriceValue) && (
              <p className="text-xs text-[var(--muted-foreground)]">
                Hiển thị: <strong>{formatVndPreview(unitPriceValue)}</strong>
              </p>
            )}
            {errors.unitPriceVnd && (
              <p
                id="combo-price-error"
                role="alert"
                className="text-sm font-medium text-[var(--error-fg)]"
              >
                {errors.unitPriceVnd.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="combo-description">
              Mô tả thành phần (tùy chọn)
            </Label>
            <Textarea
              id="combo-description"
              placeholder="Ví dụ: 1 Bắp rang bơ vị caramel cỡ lớn + 2 Nước ngọt cỡ lớn"
              invalid={Boolean(errors.description)}
              aria-describedby={
                errors.description
                  ? "combo-description-error"
                  : isEdit
                    ? "combo-description-help"
                    : undefined
              }
              readOnly={fieldsLocked}
              {...register("description")}
            />
            {isEdit && (
              <p
                id="combo-description-help"
                className="text-xs text-[var(--muted-foreground)]"
              >
                Để trống để xóa mô tả.
              </p>
            )}
            {errors.description && (
              <p
                id="combo-description-error"
                role="alert"
                className="text-sm font-medium text-[var(--error-fg)]"
              >
                {errors.description.message}
              </p>
            )}
          </div>

          <div
            role="note"
            className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--muted)] px-4 py-3 text-xs leading-5 text-[var(--muted-foreground)]"
          >
            <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              Cập nhật giá hoặc lưu trữ combo không làm thay đổi giá đã lưu trên
              các đơn đặt vé đã khóa hoặc đã xác nhận.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-4">
            <div>
              {currentCombo &&
                (currentCombo.status === CATALOG_STATUSES.ACTIVE ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="border-destructive text-destructive hover:bg-[var(--error-bg)]"
                    disabled={isBusy || isOutcomeUncertain || reconciling}
                    onClick={() => setConfirmArchiveOpen(true)}
                  >
                    <Archive aria-hidden="true" className="h-4 w-4" />
                    Lưu trữ combo
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isBusy || isOutcomeUncertain || reconciling}
                    onClick={() => void handleRestore()}
                  >
                    <RotateCcw aria-hidden="true" className="h-4 w-4" />
                    Khôi phục combo
                  </Button>
                ))}
            </div>

            <div className="flex flex-wrap gap-3">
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
                loadingLabel="Đang lưu combo..."
              >
                Lưu combo
              </Button>
            </div>
          </div>
        </form>
      </Card>

      <ConfirmDialog
        open={confirmArchiveOpen}
        title="Xác nhận lưu trữ combo?"
        description={
          currentCombo && (
            <>
              <p>
                Bạn sắp lưu trữ combo <strong>{currentCombo.name}</strong>.
              </p>
              <p>
                Combo đã lưu trữ sẽ không khả dụng cho các lựa chọn mới nhưng
                các đơn đã khóa hoặc đã xác nhận vẫn giữ nguyên sản phẩm và đơn
                giá gốc.
              </p>
            </>
          )
        }
        confirmLabel="Xác nhận lưu trữ"
        cancelLabel="Hủy"
        confirmVariant="destructive"
        isSubmitting={updateMutation.isPending}
        loadingLabel="Đang lưu trữ..."
        onConfirm={() => void handleConfirmArchive()}
        onCancel={() => setConfirmArchiveOpen(false)}
      />

      <ConfirmDialog
        open={blocker.state === "blocked"}
        title="Rời khỏi khi có thay đổi chưa lưu?"
        description="Các thay đổi bạn vừa nhập trên biểu mẫu combo sẽ không được lưu."
        confirmLabel="Rời khỏi trang"
        cancelLabel="Tiếp tục chỉnh sửa"
        confirmVariant="destructive"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </section>
  );
}
