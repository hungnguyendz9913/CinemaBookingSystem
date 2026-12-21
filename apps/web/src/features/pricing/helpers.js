import { z } from "zod";
import {
  CATALOG_STATUSES,
  DAY_TYPES,
  ERROR_CODES,
  INT32_BOUNDS,
  SCREENING_FORMATS,
  TIME_SLOTS,
} from "@cinema-booking-system/shared/contracts";
import {
  formatDateVn,
  hasControlCharacters,
  isValidCalendarDate,
} from "@cinema-booking-system/shared/formatters";

export const SCREENING_FORMAT_LABELS = Object.freeze({
  [SCREENING_FORMATS.TWO_D]: "2D",
  [SCREENING_FORMATS.THREE_D]: "3D",
  [SCREENING_FORMATS.IMAX]: "IMAX",
});

export const DAY_TYPE_LABELS = Object.freeze({
  [DAY_TYPES.WEEKDAY]: "Ngày thường",
  [DAY_TYPES.WEEKEND]: "Cuối tuần",
  [DAY_TYPES.HOLIDAY]: "Ngày lễ",
});

export const TIME_SLOT_LABELS = Object.freeze({
  [TIME_SLOTS.MORNING]: "Sáng (05:00–12:00)",
  [TIME_SLOTS.AFTERNOON]: "Chiều (12:00–17:00)",
  [TIME_SLOTS.EVENING]: "Tối (17:00–22:00)",
  [TIME_SLOTS.LATE]: "Khuya (22:00–05:00)",
});

/**
 * @param {string | null | undefined} format
 */
export function formatScreeningFormatLabel(format) {
  return (format && SCREENING_FORMAT_LABELS[format]) || "Tất cả định dạng";
}

/**
 * @param {string | null | undefined} dayType
 */
export function formatDayTypeLabel(dayType) {
  return (dayType && DAY_TYPE_LABELS[dayType]) || "Tất cả loại ngày";
}

/**
 * @param {string | null | undefined} timeSlot
 */
export function formatTimeSlotLabel(timeSlot) {
  return (timeSlot && TIME_SLOT_LABELS[timeSlot]) || "Tất cả khung giờ";
}

/**
 * Build a concise Vietnamese summary of a PriceTable's applicability criteria.
 * @param {{
 *   cinemaClusterId: string | null,
 *   format: string | null,
 *   dayType: string | null,
 *   timeSlot: string | null,
 *   validFrom: string | null,
 *   validTo: string | null,
 * }} criteria
 * @param {Map<string, string>} [clusterNameById]
 * @returns {string}
 */
export function describeCriteriaSummary(criteria, clusterNameById = new Map()) {
  const parts = [];

  if (criteria.cinemaClusterId) {
    parts.push(
      clusterNameById.get(criteria.cinemaClusterId) ??
        `Cụm rạp ${criteria.cinemaClusterId.slice(0, 8)}…`,
    );
  } else {
    parts.push("Toàn hệ thống");
  }

  if (criteria.format) {
    parts.push(formatScreeningFormatLabel(criteria.format));
  }
  if (criteria.dayType) {
    parts.push(formatDayTypeLabel(criteria.dayType));
  }
  if (criteria.timeSlot) {
    parts.push(formatTimeSlotLabel(criteria.timeSlot));
  }
  if (criteria.validFrom || criteria.validTo) {
    const fromLabel = criteria.validFrom ? formatDateVn(criteria.validFrom) : "…";
    const toLabel = criteria.validTo ? formatDateVn(criteria.validTo) : "…";
    parts.push(`${fromLabel} – ${toLabel}`);
  }

  return parts.join(" · ");
}

const integerFieldSchema = (label, { min, max }) =>
  z
    .string()
    .trim()
    .min(1, `Vui lòng nhập ${label}`)
    .regex(/^-?\d+$/, `${label} phải là số nguyên hợp lệ`)
    .refine(
      (value) => {
        const parsed = Number.parseInt(value, 10);
        return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max;
      },
      {
        message: `${label} phải nằm trong khoảng ${min.toLocaleString("vi-VN")} đến ${max.toLocaleString("vi-VN")}`,
      },
    );

const optionalUuidInputSchema = z
  .string()
  .trim()
  .refine(
    (value) =>
      value === "" ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      ),
    {
      message: "Mã cụm rạp phải là UUID hợp lệ",
    },
  );

const optionalCalendarDateInputSchema = z
  .string()
  .trim()
  .refine((value) => value === "" || isValidCalendarDate(value), {
    message: "Ngày không hợp lệ (YYYY-MM-DD)",
  });

export const priceTableFormSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Vui lòng nhập tên bảng giá")
      .max(150, "Tên bảng giá tối đa 150 ký tự")
      .refine((v) => !hasControlCharacters(v), {
        message: "Tên bảng giá không được chứa ký tự điều khiển",
      }),
    cinemaClusterId: optionalUuidInputSchema,
    format: z.enum(["", "2d", "3d", "imax"]),
    dayType: z.enum(["", "weekday", "weekend", "holiday"]),
    timeSlot: z.enum(["", "morning", "afternoon", "evening", "late"]),
    validFrom: optionalCalendarDateInputSchema,
    validTo: optionalCalendarDateInputSchema,
    priority: integerFieldSchema("độ ưu tiên", {
      min: INT32_BOUNDS.MIN,
      max: INT32_BOUNDS.MAX,
    }),
    regularPriceVnd: integerFieldSchema("giá ghế thường (VND)", {
      min: 0,
      max: INT32_BOUNDS.MAX,
    }),
    vipPriceVnd: integerFieldSchema("giá ghế VIP (VND)", {
      min: 0,
      max: INT32_BOUNDS.MAX,
    }),
    couplePriceVnd: integerFieldSchema("giá ghế đôi (VND)", {
      min: 0,
      max: INT32_BOUNDS.MAX,
    }),
    active: z.boolean(),
  })
  .superRefine((values, ctx) => {
    if (values.validFrom && values.validTo && values.validFrom > values.validTo) {
      ctx.addIssue({
        code: "custom",
        path: ["validTo"],
        message: "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu",
      });
    }
  });

export const comboFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập tên combo")
    .max(150, "Tên combo tối đa 150 ký tự")
    .refine((v) => !hasControlCharacters(v), {
      message: "Tên combo không được chứa ký tự điều khiển",
    }),
  description: z
    .string()
    .refine((v) => !hasControlCharacters(v, { allowMultiline: true }), {
      message: "Mô tả combo không được chứa ký tự điều khiển",
    }),
  unitPriceVnd: integerFieldSchema("đơn giá combo (VND)", {
    min: 0,
    max: INT32_BOUNDS.MAX,
  }),
});

/**
 * Convert validated SCR-ADM-10 form values into strict `PriceTableWrite` API payload.
 * @param {{
 *   name: string,
 *   cinemaClusterId: string,
 *   format: string,
 *   dayType: string,
 *   timeSlot: string,
 *   validFrom: string,
 *   validTo: string,
 *   priority: string,
 *   regularPriceVnd: string,
 *   vipPriceVnd: string,
 *   couplePriceVnd: string,
 *   active: boolean,
 * }} formValues
 */
export function parsePriceTableFormToPayload(formValues) {
  return {
    name: formValues.name.trim(),
    criteria: {
      cinemaClusterId: formValues.cinemaClusterId.trim().toLowerCase() || null,
      format: formValues.format || null,
      dayType: formValues.dayType || null,
      timeSlot: formValues.timeSlot || null,
      validFrom: formValues.validFrom.trim() || null,
      validTo: formValues.validTo.trim() || null,
    },
    priority: Number.parseInt(formValues.priority.trim(), 10),
    regularPriceVnd: Number.parseInt(formValues.regularPriceVnd.trim(), 10),
    vipPriceVnd: Number.parseInt(formValues.vipPriceVnd.trim(), 10),
    couplePriceVnd: Number.parseInt(formValues.couplePriceVnd.trim(), 10),
    active: Boolean(formValues.active),
  };
}

/**
 * Convert a server `PriceTable` DTO into SCR-ADM-10 form default values.
 * @param {any} priceTable
 * @returns {{
 *   name: string,
 *   cinemaClusterId: string,
 *   format: "" | "2d" | "3d" | "imax",
 *   dayType: "" | "weekday" | "weekend" | "holiday",
 *   timeSlot: "" | "morning" | "afternoon" | "evening" | "late",
 *   validFrom: string,
 *   validTo: string,
 *   priority: string,
 *   regularPriceVnd: string,
 *   vipPriceVnd: string,
 *   couplePriceVnd: string,
 *   active: boolean,
 * }}
 */
export function priceTableDtoToFormValues(priceTable) {
  return {
    name: String(priceTable.name ?? ""),
    cinemaClusterId: String(priceTable.criteria?.cinemaClusterId ?? "").toLowerCase(),
    format: /** @type {"" | "2d" | "3d" | "imax"} */ (
      priceTable.criteria?.format ?? ""
    ),
    dayType: /** @type {"" | "weekday" | "weekend" | "holiday"} */ (
      priceTable.criteria?.dayType ?? ""
    ),
    timeSlot: /** @type {"" | "morning" | "afternoon" | "evening" | "late"} */ (
      priceTable.criteria?.timeSlot ?? ""
    ),
    validFrom: String(priceTable.criteria?.validFrom ?? ""),
    validTo: String(priceTable.criteria?.validTo ?? ""),
    priority: String(priceTable.priority ?? 0),
    regularPriceVnd: String(priceTable.regularPriceVnd ?? 0),
    vipPriceVnd: String(priceTable.vipPriceVnd ?? 0),
    couplePriceVnd: String(priceTable.couplePriceVnd ?? 0),
    active: Boolean(priceTable.active),
  };
}

/**
 * Convert validated SCR-ADM-12 form values into strict `ComboCreate` / `ComboPatch` payload.
 * @param {{ name: string, description: string, unitPriceVnd: string }} formValues
 */
export function parseComboFormToPayload(formValues) {
  const trimmedDesc = (formValues.description ?? "").trim();
  return {
    name: formValues.name.trim(),
    description: trimmedDesc.length > 0 ? trimmedDesc : null,
    unitPriceVnd: Number.parseInt(formValues.unitPriceVnd.trim(), 10),
  };
}

/**
 * Map server/Zod validation field messages to user-facing Vietnamese text.
 * @param {string} field
 * @param {string | undefined} rawMessage
 * @returns {string}
 */
export function localizePricingFieldError(field, rawMessage) {
  const msg = String(rawMessage ?? "");
  if (msg.includes("validTo must be on or after validFrom")) {
    return "Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.";
  }
  if (msg.includes("Cinema cluster does not exist")) {
    return "Mã cụm rạp không tồn tại trong hệ thống.";
  }
  if (msg.includes("at least 0 VND")) {
    return "Giá tiền phải là số nguyên từ 0 VND trở lên.";
  }
  if (msg.includes("at most 2147483647")) {
    return "Giá trị vượt quá giới hạn tối đa (2.147.483.647).";
  }
  if (msg.includes("must be an integer")) {
    return "Vui lòng nhập số nguyên hợp lệ.";
  }
  if (msg.includes("valid calendar date") || msg.includes("YYYY-MM-DD")) {
    return "Ngày áp dụng không đúng định dạng lịch hợp lệ.";
  }
  if (msg.includes("control characters")) {
    return "Nội dung không được chứa ký tự điều khiển.";
  }
  if (msg.includes("cannot be blank")) {
    return "Mô tả không được chỉ gồm khoảng trắng.";
  }
  if (field === "name" && msg.includes("required")) {
    return "Vui lòng nhập tên hợp lệ.";
  }
  return msg || "Dữ liệu trường này chưa hợp lệ.";
}

/**
 * Safely preserve a list route's query string (`?q=...&page=...`) when navigating back from an editor
 * (`SCR-ADM-09`, `SCR-ADM-11`). Rejects non-query strings to prevent open redirects or path injection.
 * @param {string} basePath
 * @param {unknown} returnSearch
 * @returns {string}
 */
export function buildReturnListPath(basePath, returnSearch) {
  if (
    typeof returnSearch === "string" &&
    returnSearch.startsWith("?") &&
    !returnSearch.includes("\r") &&
    !returnSearch.includes("\n")
  ) {
    return `${basePath}${returnSearch}`;
  }
  return basePath;
}

export const MAX_RECONCILE_PAGES = 20;
export const RECONCILE_PAGE_SIZE = 100;

/**
 * Clamp a resource name (up to 150 chars per ADM-18/ADM-22) into a contract-valid
 * `q` search query (`1..100` chars per `api-design.md §2`) without splitting a UTF-16
 * surrogate pair or leaving trailing whitespace.
 * @param {unknown} value
 * @param {number} [maxLength]
 * @returns {string}
 */
export function toSafeSearchQuery(value, maxLength = 100) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length <= maxLength) return trimmed;
  let sliced = trimmed.slice(0, maxLength);
  const lastCode = sliced.charCodeAt(sliced.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    sliced = sliced.slice(0, -1);
  }
  return sliced.trim();
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function normalizeNullableField(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Verify whether a server `Combo` DTO matches the full payload submitted in an uncertain create attempt.
 * Newly created combos are always active (`api-design.md §5.3`).
 * @param {any} candidate
 * @param {{ name: string, description: string | null, unitPriceVnd: number } | null | undefined} payload
 * @returns {boolean}
 */
export function matchesSubmittedCombo(candidate, payload) {
  if (!candidate || !payload) return false;
  const candidateName = String(candidate.name ?? "").trim().toLowerCase();
  const targetName = String(payload.name ?? "").trim().toLowerCase();
  if (!targetName || candidateName !== targetName) return false;
  if (Number(candidate.unitPriceVnd) !== Number(payload.unitPriceVnd)) {
    return false;
  }
  if (
    normalizeNullableField(candidate.description) !==
    normalizeNullableField(payload.description)
  ) {
    return false;
  }
  if (
    candidate.status !== undefined &&
    candidate.status !== null &&
    candidate.status !== CATALOG_STATUSES.ACTIVE
  ) {
    return false;
  }
  return true;
}

/**
 * Verify whether a server `PriceTable` DTO matches the full payload submitted in an uncertain create attempt.
 * @param {any} candidate
 * @param {{
 *   name: string,
 *   criteria: {
 *     cinemaClusterId: string | null,
 *     format: string | null,
 *     dayType: string | null,
 *     timeSlot: string | null,
 *     validFrom: string | null,
 *     validTo: string | null,
 *   },
 *   priority: number,
 *   regularPriceVnd: number,
 *   vipPriceVnd: number,
 *   couplePriceVnd: number,
 *   active: boolean,
 * } | null | undefined} payload
 * @returns {boolean}
 */
export function matchesSubmittedPriceTable(candidate, payload) {
  if (!candidate || !payload) return false;
  const candidateName = String(candidate.name ?? "").trim().toLowerCase();
  const targetName = String(payload.name ?? "").trim().toLowerCase();
  if (!targetName || candidateName !== targetName) return false;
  if (
    Number(candidate.priority) !== Number(payload.priority) ||
    Number(candidate.regularPriceVnd) !== Number(payload.regularPriceVnd) ||
    Number(candidate.vipPriceVnd) !== Number(payload.vipPriceVnd) ||
    Number(candidate.couplePriceVnd) !== Number(payload.couplePriceVnd) ||
    Boolean(candidate.active) !== Boolean(payload.active)
  ) {
    return false;
  }

  const c = /** @type {Record<string, unknown>} */ (candidate.criteria ?? {});
  const p = /** @type {Record<string, unknown>} */ (payload.criteria ?? {});
  return (
    normalizeNullableField(c.cinemaClusterId)?.toLowerCase() ===
      normalizeNullableField(p.cinemaClusterId)?.toLowerCase() &&
    normalizeNullableField(c.format) === normalizeNullableField(p.format) &&
    normalizeNullableField(c.dayType) === normalizeNullableField(p.dayType) &&
    normalizeNullableField(c.timeSlot) === normalizeNullableField(p.timeSlot) &&
    normalizeNullableField(c.validFrom) ===
      normalizeNullableField(p.validFrom) &&
    normalizeNullableField(c.validTo) === normalizeNullableField(p.validTo)
  );
}

/**
 * Paginate through all matching list pages to determine whether an uncertain create mutation
 * already persisted on the server (`COMMON-13`). Fails closed (`inconclusive`) if the bounded
 * scan cap is reached or pagination metadata is inconsistent so duplicate POSTs are never unlocked.
 * @template T
 * @param {{
 *   fetchPage: (params: { page: number, pageSize: number }) => Promise<{ items: T[], totalItems: number, pageSize: number, page: number }>,
 *   matches: (item: T) => boolean,
 *   maxPages?: number,
 *   pageSize?: number,
 * }} options
 * @returns {Promise<
 *   | { status: "found", match: T }
 *   | { status: "not_found" }
 *   | { status: "inconclusive", scannedCount: number, totalItems: number | null }
 * >}
 */
export async function reconcileCreatedRecord({
  fetchPage,
  matches,
  maxPages = MAX_RECONCILE_PAGES,
  pageSize = RECONCILE_PAGE_SIZE,
}) {
  const seen = new Set();
  /** @type {T | undefined} */
  let match;
  /** @type {number | null} */
  let reportedTotal = null;
  let reportedSize;
  const inconclusive = () => ({
    status: /** @type {const} */ ("inconclusive"),
    scannedCount: seen.size,
    totalItems: reportedTotal,
  });

  for (let page = 1; page <= maxPages; page += 1) {
    const { items, totalItems, pageSize: size, page: actualPage } =
      await fetchPage({ page, pageSize });
    if (
      actualPage !== page ||
      !Array.isArray(items) ||
      !Number.isSafeInteger(totalItems) ||
      totalItems < 0 ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      (reportedTotal !== null && reportedTotal !== totalItems) ||
      (reportedSize !== undefined && reportedSize !== size) ||
      items.length !== Math.min(size, totalItems - seen.size)
    ) {
      return inconclusive();
    }
    reportedTotal = totalItems;
    reportedSize = size;

    for (const item of items) {
      const id = /** @type {{ id?: string }} */ (item)?.id;
      if (!id || seen.has(id)) return inconclusive();
      seen.add(id);
      if (matches(item)) {
        // An older identical record cannot identify which write succeeded.
        if (match) return inconclusive();
        match = item;
      }
    }
    if (seen.size === totalItems) {
      return match ? { status: "found", match } : { status: "not_found" };
    }
  }
  return inconclusive();
}

/**
 * Determine whether an error represents an uncertain transport/timeout failure where
 * a write mutation may already have succeeded on the server (`COMMON-13`).
 * @param {any} err
 * @returns {boolean}
 */
function isUncertainTransportError(err) {
  const code = err?.code;
  const status = err?.status;
  return (
    code === "NETWORK_ERROR" ||
    status === 0 ||
    status === 408 ||
    (status >= 500 && status < 600)
  );
}

/**
 * Map API errors to safe, actionable Vietnamese Alert descriptors (`COMMON-05/11/12/13`).
 * Distinguishes read errors from uncertain create/update failures so Admins verify server state
 * before retrying a write (`COMMON-13`). Never exposes internals (`SEC-08`).
 * @param {any} err
 * @param {{ operation?: "read" | "create" | "update" }} [options]
 * @returns {{ variant: "error" | "warning", title: string, message: string, uncertainOutcome?: boolean }}
 */
export function mapPricingApiError(err, { operation = "read" } = {}) {
  const code = err?.code;
  const status = err?.status;

  if (
    (operation === "create" || operation === "update") &&
    isUncertainTransportError(err)
  ) {
    return {
      variant: "warning",
      title: "Chưa xác định được kết quả lưu",
      message:
        "Chưa nhận được xác nhận lưu từ máy chủ. Thay đổi có thể đã được ghi nhận — vui lòng kiểm tra lại danh sách trước khi gửi lại để tránh tạo trùng bản ghi.",
      uncertainOutcome: true,
    };
  }

  if (code === "NETWORK_ERROR" || status === 0) {
    return {
      variant: "error",
      title: "Mất kết nối máy chủ",
      message:
        "Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng và thử lại.",
      uncertainOutcome: false,
    };
  }

  if (code === ERROR_CODES.RATE_LIMIT_EXCEEDED || status === 429) {
    const wait = err?.retryAfterSeconds
      ? ` Vui lòng thử lại sau ${err.retryAfterSeconds} giây.`
      : " Vui lòng đợi một lát rồi thử lại.";
    return {
      variant: "warning",
      title: "Tạm giới hạn tần suất yêu cầu",
      message: `Bạn đang gửi yêu cầu quá nhanh.${wait}`,
    };
  }

  if (code === ERROR_CODES.RESOURCE_NOT_FOUND || status === 404) {
    return {
      variant: "error",
      title: "Không tìm thấy dữ liệu",
      message: "Không tìm thấy bản ghi yêu cầu hoặc dữ liệu không còn tồn tại.",
    };
  }

  if (code === ERROR_CODES.AUTH_FORBIDDEN || status === 403) {
    return {
      variant: "error",
      title: "Không có quyền truy cập",
      message: "Chức năng này chỉ dành cho tài khoản Quản trị viên (Admin).",
    };
  }

  if (code === ERROR_CODES.VALIDATION_ERROR || status === 422) {
    return {
      variant: "error",
      title: "Dữ liệu chưa hợp lệ",
      message:
        "Một số trường thông tin chưa đúng quy định. Vui lòng kiểm tra và chỉnh sửa.",
    };
  }

  return {
    variant: "error",
    title: "Không thể hoàn tất thao tác",
    message:
      "Hệ thống gặp lỗi tạm thời khi xử lý yêu cầu. Vui lòng thử lại sau.",
  };
}
