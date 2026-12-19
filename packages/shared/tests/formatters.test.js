import { describe, expect, it } from "vitest";
import {
  PASSWORD_POLICY,
  hasControlCharacters,
  isPasswordEqualToIdentity,
  normalizeEmail,
  normalizeFullName,
  normalizeGenreName,
  normalizeSearchText,
  tokenizeSearchQuery,
  utf8ByteLength,
  validateLoginPasswordBytes,
  validateSetupPasswordBytes,
} from "@cinema-booking-system/shared/formatters";

describe("packages/shared formatters & normalizers", () => {
  it("normalizeEmail trims surrounding whitespace and lowercases ASCII email", () => {
    expect(normalizeEmail("  Alice.Nguyen+VIP@Example.COM \t")).toBe(
      "alice.nguyen+vip@example.com",
    );
  });

  it("normalizeFullName trims leading and trailing whitespace while preserving inner spaces and Vietnamese diacritics", () => {
    expect(normalizeFullName("  Nguyễn Văn An  ")).toBe("Nguyễn Văn An");
  });

  it("hasControlCharacters detects ASCII C0, DEL, and C1 control characters", () => {
    expect(hasControlCharacters("Nguyễn Văn An")).toBe(false);
    expect(hasControlCharacters("Alice\nBob")).toBe(true);
    expect(hasControlCharacters("Alice\u0000Bob")).toBe(true);
    expect(hasControlCharacters("Alice\u007FBob")).toBe(true);
    expect(hasControlCharacters("Alice\u0085Bob")).toBe(true);
  });

  it("utf8ByteLength counts UTF-8 bytes rather than UTF-16 code units", () => {
    expect(utf8ByteLength("abcdefgh")).toBe(8);
    expect(utf8ByteLength("ế")).toBe(3);
    expect(utf8ByteLength("🎬")).toBe(4);
  });

  it("validateSetupPasswordBytes enforces 8 to 72 UTF-8 bytes without trimming spaces", () => {
    expect(PASSWORD_POLICY.MIN_BYTES).toBe(8);
    expect(PASSWORD_POLICY.MAX_BYTES).toBe(72);
    expect(validateSetupPasswordBytes("  abcde ").valid).toBe(true);
    expect(validateSetupPasswordBytes("1234567")).toEqual({
      valid: false,
      byteLength: 7,
      reason: "too_short",
    });
    expect(validateSetupPasswordBytes("a".repeat(72))).toEqual({
      valid: true,
      byteLength: 72,
    });
    expect(validateSetupPasswordBytes("a".repeat(73))).toEqual({
      valid: false,
      byteLength: 73,
      reason: "too_long",
    });
  });

  it("validateSetupPasswordBytes accounts for multi-byte Vietnamese and emoji characters", () => {
    // 25 * 3 bytes = 75 UTF-8 bytes (> 72 even though .length is 25)
    const seventyFiveBytes = "ế".repeat(25);
    expect(seventyFiveBytes.length).toBe(25);
    expect(validateSetupPasswordBytes(seventyFiveBytes)).toEqual({
      valid: false,
      byteLength: 75,
      reason: "too_long",
    });
    // 3 * 3 bytes = 9 UTF-8 bytes (>= 8 even though .length is 3)
    expect(validateSetupPasswordBytes("ếếế")).toEqual({
      valid: true,
      byteLength: 9,
    });
  });

  it("validateLoginPasswordBytes allows 1 to 72 UTF-8 bytes and rejects empty or over-72-byte passwords", () => {
    expect(validateLoginPasswordBytes("")).toEqual({
      valid: false,
      byteLength: 0,
      reason: "empty",
    });
    expect(validateLoginPasswordBytes(" ")).toEqual({
      valid: true,
      byteLength: 1,
    });
    expect(validateLoginPasswordBytes("old123")).toEqual({
      valid: true,
      byteLength: 6,
    });
    expect(validateLoginPasswordBytes("🎬".repeat(18))).toEqual({
      valid: true,
      byteLength: 72,
    });
    expect(validateLoginPasswordBytes("🎬".repeat(19))).toEqual({
      valid: false,
      byteLength: 76,
      reason: "too_long",
    });
  });

  it("isPasswordEqualToIdentity rejects passwords matching normalized email or fullName case-insensitively", () => {
    expect(
      isPasswordEqualToIdentity("ALICE@EXAMPLE.COM", {
        email: "  alice@example.com ",
        fullName: "Nguyễn Văn An",
      }),
    ).toBe(true);
    expect(
      isPasswordEqualToIdentity("nguyễn văn an", {
        email: "alice@example.com",
        fullName: "  Nguyễn Văn An  ",
      }),
    ).toBe(true);
    expect(
      isPasswordEqualToIdentity("distinct-passphrase-2026", {
        email: "alice@example.com",
        fullName: "Nguyễn Văn An",
      }),
    ).toBe(false);
  });

  it("handles non-string inputs safely in byte validators", () => {
    expect(validateSetupPasswordBytes(/** @type {any} */ (null))).toEqual({
      valid: false,
      byteLength: 0,
      reason: "invalid_type",
    });
    expect(validateLoginPasswordBytes(/** @type {any} */ (undefined))).toEqual({
      valid: false,
      byteLength: 0,
      reason: "invalid_type",
    });
  });

  it("normalizeSearchText folds Vietnamese diacritics including đ/Đ, lowercases, and collapses whitespace", () => {
    expect(normalizeSearchText("  Hành   động  ")).toBe("hanh dong");
    expect(normalizeSearchText("Đời Sống & Tâm Lý")).toBe("doi song & tam ly");
    expect(normalizeSearchText("Khoa học viễn tưởng")).toBe(
      "khoa hoc vien tuong",
    );
    expect(normalizeSearchText("100% Real")).toBe("100% real");
  });

  it("tokenizeSearchQuery extracts normalized alphanumeric tokens", () => {
    expect(tokenizeSearchQuery("  Khoa   học - viễn tưởng ")).toEqual([
      "khoa",
      "hoc",
      "vien",
      "tuong",
    ]);
    expect(tokenizeSearchQuery("Sci-Fi 3D")).toEqual(["sci", "fi", "3d"]);
    expect(tokenizeSearchQuery("---")).toEqual([]);
  });

  it("normalizeGenreName normalizes NFC, strips stray whitespace/punctuation, and applies Vietnamese Sentence case while preserving acronyms", () => {
    expect(normalizeGenreName("  hành   động  ")).toBe("Hành động");
    expect(normalizeGenreName("HÀNH ĐỘNG")).toBe("Hành động");
    expect(normalizeGenreName("  khoa   học VIỄN TƯỞNG  ")).toBe(
      "Khoa học viễn tưởng",
    );
    expect(normalizeGenreName("  phim 3D  ")).toBe("Phim 3D");
    expect(normalizeGenreName("  Sci-Fi  ")).toBe("Sci-Fi");
    expect(normalizeGenreName(" , - tâm   lý . ")).toBe("Tâm lý");
    expect(normalizeGenreName("---")).toBe("");
    expect(normalizeGenreName("<script>alert(1)</script>")).toBe(
      "<script>alert(1)</script>",
    );
  });
});
