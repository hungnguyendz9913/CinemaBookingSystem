import { describe, expect, it } from "vitest";
import { checkoutPatchSchema } from "@cinema-booking-system/shared/schemas";
import { buildCoreOpenApiDocument } from "../../src/openapi/spec.js";

const doc = buildCoreOpenApiDocument();
const paths = doc.paths;
const base = "/api/v1/bookings/{bookingId}";
it("publishes the scoped BKG-07/08 attempt contract", () => {
  const start = paths[base + "/payment-attempts"]?.post;
  const read = paths[base + "/payment-attempts/{attemptId}"]?.get;
  expect(start).toBeDefined();
  expect(read).toBeDefined();
  expect(start.security).toHaveLength(2);
  expect(read.security).toHaveLength(2);
  expect(start.parameters).toContainEqual(
    expect.objectContaining({ name: "Idempotency-Key", required: true }),
  );
  expect(read.parameters).toContainEqual(
    expect.objectContaining({ name: "attemptId", required: true }),
  );
  for (const code of [
    "202",
    "400",
    "401",
    "403",
    "404",
    "409",
    "413",
    "422",
    "429",
    "500",
  ])
    expect(start.responses).toHaveProperty(code);
  for (const code of ["200", "401", "403", "404", "422", "429", "500"])
    expect(read.responses).toHaveProperty(code);
  expect(start.responses[202]).toHaveProperty(
    "content.application/json.example.status",
    "pending",
  );
  expect(read.responses[200]).toHaveProperty(
    "content.application/json.example.confirmation",
    "pending",
  );
});
const body = paths[base + "/checkout"].patch.requestBody;
if (!("content" in body))
  throw new Error("Expected inline checkout request body");
const patch = body.content["application/json"].schema;
if (!("properties" in patch))
  throw new Error("Expected inline checkout schema");

/**
 * Evaluate OpenAPI 3.1 nullable string schema constraints (type, maxLength, minLength, pattern)
 * directly against candidate values for bidirectional contract verification.
 * @param {any} schema
 * @param {unknown} value
 */
function matchesOpenApiStringOrNull(schema, value) {
  const branches = Array.isArray(schema.anyOf)
    ? schema.anyOf
    : Array.isArray(schema.oneOf)
      ? schema.oneOf
      : [schema];
  if (value === null) {
    return branches.some(
      (branch) =>
        branch.type === "null" ||
        (Array.isArray(branch.type) && branch.type.includes("null")),
    );
  }
  if (typeof value !== "string") return false;
  const stringBranch = branches.find(
    (branch) =>
      branch.type === "string" ||
      (Array.isArray(branch.type) && branch.type.includes("string")),
  );
  if (!stringBranch) return false;
  const maxLength = stringBranch.maxLength ?? schema.maxLength;
  const minLength = stringBranch.minLength ?? schema.minLength;
  const pattern = stringBranch.pattern ?? schema.pattern;
  if (maxLength !== undefined && value.length > maxLength) return false;
  if (minLength !== undefined && value.length < minLength) return false;
  if (pattern !== undefined && !new RegExp(pattern).test(value)) return false;
  return true;
}

describe("BKG-03 to BKG-06 contract", () => {
  it("documents the optional stored booking code on BKG-04 only", () => {
    const read = paths[base].get.responses[200].content["application/json"].schema;
    const schema = "$ref" in read
      ? doc.components.schemas[read.$ref.split("/").at(-1)]
      : read;
    const fields = "allOf" in schema ? schema.allOf : [schema];
    expect(fields).toContainEqual(expect.objectContaining({
      properties: expect.objectContaining({
        bookingCode: expect.objectContaining({ type: "string", maxLength: 32 }),
      }),
    }));
    expect(fields.flatMap((field) => field.required ?? [])).not.toContain("bookingCode");
    for (const op of [paths[base + "/checkout"].patch, paths[base + "/checkout-confirmation"].post]) {
      expect(op.responses[200].content["application/json"].schema).toEqual({
        $ref: "#/components/schemas/Booking",
      });
    }
    expect(doc.components.schemas.Booking).not.toHaveProperty("properties.bookingCode");
  });
  it.each([
    ["get", ""],
    ["get", "/concession-options"],
    ["patch", "/checkout"],
    ["post", "/checkout-confirmation"],
  ])("%s %s has owner and guest security", (method, path) => {
    const op = paths[base + path][method];
    expect(op.security).toHaveLength(2);
    for (const code of ["404", "413", "429", "500"])
      expect(op.responses).toHaveProperty(code);
    expect(op.responses[429].headers).toHaveProperty("Retry-After");
    expect(op.responses[200].headers).toHaveProperty("Cache-Control");
  });
  it("requires at least one edit", () =>
    expect(patch.anyOf).toEqual([
      { required: ["contact"] },
      { required: ["concessions"] },
    ]));
  it("requires the expected version", () =>
    expect(patch.required).toEqual(["expectedVersion"]));
  it("limits quantities", () =>
    expect(patch).toHaveProperty(
      "properties.concessions.items.properties.quantity.maximum",
      2147483647,
    ));
  it("rejects unknown contact fields", () =>
    expect(patch).toHaveProperty(
      "properties.contact.additionalProperties",
      false,
    ));

  describe("bidirectional phone contract alignment (api-design.md §4.2)", () => {
    const patchContactSchema = /** @type {any} */ (patch.properties.contact);
    const patchPhoneSchema = patchContactSchema.properties.phone;
    const bookingSchema = /** @type {any} */ (doc.components.schemas.Booking);
    const responseContactBranches = bookingSchema.properties.contact.anyOf ?? [
      bookingSchema.properties.contact,
    ];
    const responseContactObject = responseContactBranches.find(
      (b) => b.properties?.phone,
    );
    const responsePhoneSchema = responseContactObject?.properties?.phone;

    it.each([
      [null, true],
      ["0901234567", true],
      ["+84123456789", true],
      ["+84 (123) 456-789", true],
      ["  (090) 123-4567  ", true],
      ["(+84) 901 234 567", true],
      ["1234567", true],
      ["123456789012345", true],
      ["abcdef", false],
      ["", false],
      ["   ", false],
      ["---", false],
      ["123456", false],
      ["1234567890123456", false],
      ["1".repeat(31), false],
      ["+123+456789", false],
      ["1234567+", false],
      ["123\t4567", false],
    ])(
      "matches runtime Zod and OpenAPI PATCH phone rules for %j (expected %s)",
      (phone, expected) => {
        const runtimeValid = checkoutPatchSchema.safeParse({
          expectedVersion: "v1",
          contact: { fullName: "An", email: "an@example.test", phone },
        }).success;
        const openApiValid = matchesOpenApiStringOrNull(
          patchPhoneSchema,
          phone,
        );
        expect(runtimeValid).toBe(expected);
        expect(openApiValid).toBe(runtimeValid);
      },
    );

    it("documents normalization and digit bounds on PATCH phone and normalized format on Booking response", () => {
      expect(patchPhoneSchema.description).toMatch(/7.*15/);
      expect(
        matchesOpenApiStringOrNull(responsePhoneSchema, "+84123456789"),
      ).toBe(true);
      expect(matchesOpenApiStringOrNull(responsePhoneSchema, null)).toBe(true);
      expect(matchesOpenApiStringOrNull(responsePhoneSchema, "abcdef")).toBe(
        false,
      );
      expect(
        matchesOpenApiStringOrNull(responsePhoneSchema, "+84 (123) 456-789"),
      ).toBe(false);
    });
  });
});
