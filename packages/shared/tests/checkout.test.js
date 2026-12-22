import { describe, it, expect } from "vitest";
import {
  checkoutPatchSchema,
  checkoutConfirmationSchema,
  checkoutContactSchema,
} from "../src/schemas/index.js";

describe("BKG-05 checkout inputs", () => {
  const comboId = "abcdabcd-1234-4000-9000-000000000001";
  const expectedVersion = "v1";
  const contact = { fullName: "An", email: "an@example.test" };
  it.each([
    {},
    { concessions: [{ comboId, quantity: -1 }] },
    { concessions: [{ comboId, quantity: 1.1 }] },
    {
      concessions: [
        { comboId, quantity: 0 },
        { comboId: comboId.toUpperCase(), quantity: 2 },
      ],
    },
    { contact, totalVnd: 10 },
    { contact: { ...contact, phone: "" } },
    { contact: { ...contact, phone: "123456" } },
    { contact: { ...contact, phone: "1".repeat(16) } },
    { contact: { ...contact, fullName: "  " } },
    { contact: { ...contact, email: "bad" } },
    { contact: { ...contact, fullName: "a".repeat(151) } },
  ])("rejects invalid edits %j", (input) =>
    expect(
      checkoutPatchSchema.safeParse({ expectedVersion, ...input }).success,
    ).toBe(false),
  );
  it("accepts an empty replacement", () =>
    expect(
      checkoutPatchSchema.parse({ expectedVersion, concessions: [] })
        .concessions,
    ).toEqual([]));
  it("normalizes optional phone", () =>
    expect(checkoutContactSchema.parse(contact).phone).toBeNull());
  it("requires a quote version", () =>
    expect(
      checkoutConfirmationSchema.safeParse({ expectedVersion }).success,
    ).toBe(false));
});
