import { useEffect, useMemo } from "react";

// A matching row can predate the POST. Only a definitive response retires an attempt.
const memory = new Map();

export function pendingCreates(key, schema, toPayload, matches) {
  /** @param {"localStorage" | "sessionStorage"} storageName */
  function load(storageName) {
    try {
      const raw = JSON.parse(window[storageName].getItem(key) ?? "[]");
      // Earlier versions stored either one form or an array.
      return (Array.isArray(raw) ? raw : [raw]).flatMap((values) => {
        const parsed = schema.safeParse(values);
        return parsed.success ? [parsed.data] : [];
      });
    } catch {
      // An inaccessible or malformed store cannot invalidate the other one.
      return [];
    }
  }

  function dedupe(list) {
    const forms = [];
    for (const form of list) {
      const payload = toPayload(form);
      if (!forms.some((saved) => matches(toPayload(saved), payload))) {
        forms.push(form);
      }
    }
    return forms;
  }

  function read(legacy = load("sessionStorage")) {
    if (memory.has(key)) return memory.get(key);
    return dedupe([...load("localStorage"), ...legacy]);
  }

  function save(forms) {
    const unique = dedupe(forms);
    try {
      if (unique.length) localStorage.setItem(key, JSON.stringify(unique));
      else localStorage.removeItem(key);
    } catch {
      memory.set(key, unique);
      return;
    }
    memory.delete(key);
    try {
      sessionStorage.removeItem(key);
    } catch {
      // The durable copy is safe. A later read will deduplicate the tab copy.
    }
  }

  return {
    migrate() {
      const legacy = load("sessionStorage");
      if (legacy.length) save(read(legacy));
    },
    latest() {
      const [first] = read();
      return first ? toPayload(first) : null;
    },
    find(payload) {
      const form = read().find((values) => matches(toPayload(values), payload));
      return form ? toPayload(form) : null;
    },
    add(values) {
      save([values, ...read()]);
    },
    remove(payload) {
      save(read().filter((values) => !matches(toPayload(values), payload)));
    },
  };
}

export function usePendingCreates(key, schema, toPayload, matches) {
  const attempts = useMemo(
    () => pendingCreates(key, schema, toPayload, matches),
    [key, schema, toPayload, matches],
  );
  // Migrate even when the Admin only inspects an attempt and closes the tab.
  useEffect(() => attempts.migrate(), [attempts]);
  return attempts;
}

export const pendingCreateAlert = {
  variant: /** @type {const} */ ("warning"),
  title: "Chưa tìm thấy bản ghi khớp",
  message:
    "Máy chủ có thể vẫn đang xử lý lần lưu trước. Hãy kiểm tra lại sau. Nút lưu vẫn bị khóa để tránh tạo trùng.",
  uncertainOutcome: true,
};
