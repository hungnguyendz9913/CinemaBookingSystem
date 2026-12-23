import { useEffect, useRef } from "react";
import { useBlocker } from "react-router";

export function useEditorExit(isDirty) {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const leaving = useRef(false);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty &&
      !leaving.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  function leave(action) {
    leaving.current = true;
    try {
      action();
    } finally {
      leaving.current = false;
    }
  }
  return { blocker, leave, mounted };
}

export function useLastValidPage(query, page, size, params, setParams) {
  const total = query.data?.totalItems;
  useEffect(() => {
    if (
      query.isFetching ||
      query.isPlaceholderData ||
      query.isError ||
      total == null
    )
      return;
    const last = Math.max(1, Math.ceil(total / size));
    if (page <= last) return;
    const next = new URLSearchParams(params);
    next.set("page", String(last));
    setParams(next, { replace: true });
  }, [
    query.isFetching,
    query.isPlaceholderData,
    query.isError,
    total,
    page,
    size,
    params,
    setParams,
  ]);
}

// DTOs are normalized through the same form parser before comparing criteria.
// The whole criteria object is a single ADM-20 field.
export function planPatch(original, intended, current) {
  const patch = {};
  for (const [field, value] of Object.entries(intended)) {
    const previous = JSON.stringify(original[field]);
    const latest = JSON.stringify(current[field]);
    if (JSON.stringify(value) === previous || JSON.stringify(value) === latest)
      continue;
    if (previous !== latest) return null;
    patch[field] = value;
  }
  return patch;
}

export const conflictAlert = {
  variant: "warning",
  title: "Dữ liệu đã thay đổi",
  message:
    "Một quản trị viên khác đã sửa cùng thông tin. Hãy kiểm tra dữ liệu mới nhất trước khi lưu lại.",
  uncertainOutcome: false,
};

// ADM-20 replaces criteria as one field. A concurrent change to any criterion
// must still be visible to planPatch when this draft is eventually submitted.
const criteriaFields = [
  "cinemaClusterId",
  "format",
  "dayType",
  "timeSlot",
  "validFrom",
  "validTo",
];

export function reconcileEditorDraft(
  next,
  { getValues, dirtyFields, reset, setValue, lastSyncedSignatureRef },
) {
  const draft = getValues();
  const retained = Object.keys(next).filter(
    (key) => dirtyFields[key] && draft[key] !== next[key],
  );
  const baseline = { ...next };
  if (retained.length) {
    const original = JSON.parse(lastSyncedSignatureRef.current);
    const keys = new Set(retained);
    if (criteriaFields.some((key) => keys.has(key))) {
      for (const key of criteriaFields) keys.add(key);
    }
    for (const key of keys) baseline[key] = original[key];
  }

  // Keep the latest record as the form default so discard restores server
  // values. Only conflict detection needs the original values of edited fields.
  lastSyncedSignatureRef.current = JSON.stringify(baseline);
  reset(next);
  for (const key of retained) {
    setValue(key, draft[key], { shouldDirty: true });
  }
  return retained.length > 0;
}

const fallback = new Map();

export function pendingPatch(key) {
  let token;
  function stored() {
    if (fallback.has(key)) return fallback.get(key);
    try {
      const parsed = JSON.parse(localStorage.getItem(key) ?? "null");
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof parsed.token === "string" &&
        parsed.patch &&
        typeof parsed.patch === "object" &&
        !Array.isArray(parsed.patch)
      ) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }
  function read() {
    const entry = stored();
    token ??= entry?.token;
    return entry?.patch ?? null;
  }
  function current() {
    return stored()?.token === token;
  }
  function save(patch) {
    if (patch && stored()) return false;
    if (!patch && !current()) return false;
    if (patch) token = crypto.randomUUID();
    const entry = patch ? { token, patch } : null;
    try {
      if (entry) localStorage.setItem(key, JSON.stringify(entry));
      else localStorage.removeItem(key);
      fallback.delete(key);
    } catch {
      fallback.set(key, entry);
    }
    return true;
  }
  return { read, save, current };
}

export function confirmsPatch(patch, record) {
  return Object.entries(patch).every(
    ([field, value]) => JSON.stringify(record[field]) === JSON.stringify(value),
  );
}
