// A matching row can predate the POST. Only a definitive response retires an attempt.
const memory = new Map();

export function pendingCreates(key, schema, toPayload, matches) {
  function read() {
    if (memory.has(key)) return memory.get(key);
    try {
      const raw = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      // Older tabs stored a single form.
      return (Array.isArray(raw) ? raw : [raw]).flatMap((values) => {
        const parsed = schema.safeParse(values);
        return parsed.success ? [parsed.data] : [];
      });
    } catch {
      return [];
    }
  }

  function save(forms) {
    try {
      if (forms.length) sessionStorage.setItem(key, JSON.stringify(forms));
      else sessionStorage.removeItem(key);
      memory.delete(key);
    } catch {
      memory.set(key, forms);
    }
  }

  return {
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

export const pendingCreateAlert = {
  variant: /** @type {const} */ ("warning"),
  title: "Chưa tìm thấy bản ghi khớp",
  message:
    "Máy chủ có thể vẫn đang xử lý lần lưu trước. Hãy kiểm tra lại sau. Nút lưu vẫn bị khóa để tránh tạo trùng.",
  uncertainOutcome: true,
};
