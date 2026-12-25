import { describe, expect, it } from "vitest";
import {
  adminUserListQuerySchema,
  adminUserInviteSchema,
  adminUserPatchSchema,
  adminUserCommandHeadersSchema,
} from "@cinema-booking-system/shared/schemas";

describe("Admin users list query", () => {
  it("uses the common pagination defaults", () => {
    expect(adminUserListQuerySchema.safeParse({})).toMatchObject({
      success: true,
      data: { page: 1, pageSize: 20 },
    });
  });

  it("trims identity and combines filters", () => {
    expect(
      adminUserListQuerySchema.safeParse({
        q: " An ",
        page: "2",
        pageSize: "100",
        status: "pending",
        role: "manager",
      }),
    ).toMatchObject({
      success: true,
      data: {
        q: "An",
        page: 2,
        pageSize: 100,
        status: "pending",
        role: "manager",
      },
    });
  });

  it.each([
    { page: "0" },
    { pageSize: "101" },
    { q: " " },
    { sort: "name" },
    { status: "archived" },
    { role: "guest" },
    { cinemaClusterId: "bad" },
  ])("rejects invalid input %j", (query) => {
    expect(adminUserListQuerySchema.safeParse(query)).toMatchObject({
      success: false,
    });
  });
});

describe("Admin user write contracts", () => {
  const cluster = "CCCC1111-1111-4111-8111-111111111111";
  const valid = {
    fullName: " Nguyễn An ",
    email: "AN@Example.Test",
    role: "staff",
    cinemaClusterId: cluster,
  };

  it("normalizes name, email and cluster on invite", () => {
    expect(adminUserInviteSchema.parse(valid)).toEqual({
      fullName: "Nguyễn An",
      email: "an@example.test",
      role: "staff",
      cinemaClusterId: cluster.toLowerCase(),
    });
  });

  it.each([
    { role: "admin" },
    { email: "invalid" },
    { fullName: "A" },
    { cinemaClusterId: null },
  ])("rejects invalid invite fields %j", (invalid) =>
    expect(
      adminUserInviteSchema.safeParse({ ...valid, ...invalid }).success,
    ).toBe(false),
  );

  it("keeps explicit null and omitted fields distinct during an edit", () => {
    expect(
      adminUserPatchSchema.parse({ role: "customer", cinemaClusterId: null }),
    ).toEqual({ role: "customer", cinemaClusterId: null });
    expect(adminUserPatchSchema.parse({ isLocked: false })).toEqual({
      isLocked: false,
    });
  });

  it.each([
    {},
    { email: "other@example.test" },
    { passwordHash: "secret" },
    { isLocked: "false" },
  ])("rejects invalid account patches %j", (input) =>
    expect(adminUserPatchSchema.safeParse(input).success).toBe(false),
  );

  it("requires a case-sensitive key with a valid format", () => {
    expect(
      adminUserCommandHeadersSchema.safeParse({
        "Idempotency-Key": "Valid-Case-Key-01",
      }).success,
    ).toBe(true);
    expect(
      adminUserCommandHeadersSchema.safeParse({ "Idempotency-Key": "short" })
        .success,
    ).toBe(false);
  });
});
