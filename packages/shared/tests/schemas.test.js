import { describe, expect, it } from "vitest";
import {
  authSessionResponseSchema,
  authUserDtoSchema,
  createNotificationJobRequestSchema,
  createNotificationJobResponseSchema,
  errorEnvelopeSchema,
  healthResponseSchema,
  loginRequestSchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  verifyEmailRequestSchema,
} from "@cinema-booking-system/shared/schemas";

describe("packages/shared Zod 4 schemas", () => {
  it("registerRequestSchema accepts trimmed fullName and normalized email only", () => {
    const parsed = registerRequestSchema.parse({
      fullName: "  Nguyễn Văn An  ",
      email: "  An.Nguyen@Example.COM ",
    });
    expect(parsed).toEqual({
      fullName: "Nguyễn Văn An",
      email: "an.nguyen@example.com",
    });
  });

  it("registerRequestSchema rejects password field, control characters, and short fullName", () => {
    const withPassword = registerRequestSchema.safeParse({
      fullName: "Nguyễn Văn An",
      email: "an@example.com",
      password: "Password123!",
    });
    expect(withPassword.success).toBe(false);

    const withControl = registerRequestSchema.safeParse({
      fullName: "Nguyễn\u0007An",
      email: "an@example.com",
    });
    expect(withControl.success).toBe(false);

    const tooShort = registerRequestSchema.safeParse({
      fullName: " A ",
      email: "an@example.com",
    });
    expect(tooShort.success).toBe(false);
  });

  it("resendVerificationRequestSchema normalizes email and rejects invalid addresses", () => {
    expect(
      resendVerificationRequestSchema.parse({ email: "  USER@Cinema.VN " }),
    ).toEqual({ email: "user@cinema.vn" });
    expect(
      resendVerificationRequestSchema.safeParse({ email: "not-an-email" })
        .success,
    ).toBe(false);
    expect(
      resendVerificationRequestSchema.safeParse({
        email: `${"a".repeat(245)}@example.com`,
      }).success,
    ).toBe(false);
  });

  it("verifyEmailRequestSchema preserves untrimmed password and enforces 8–72 UTF-8 bytes", () => {
    const valid = verifyEmailRequestSchema.parse({
      token: "proof-token-value-123",
      password: "  pass12  ",
    });
    expect(valid.password).toBe("  pass12  ");

    expect(
      verifyEmailRequestSchema.safeParse({
        token: "proof-token-value-123",
        password: "1234567",
      }).success,
    ).toBe(false);

    expect(
      verifyEmailRequestSchema.safeParse({
        token: "proof-token-value-123",
        password: "ế".repeat(25),
      }).success,
    ).toBe(false);
  });

  it("loginRequestSchema permits 1–72 UTF-8 byte passwords and rejects empty or > 72 bytes", () => {
    const valid = loginRequestSchema.parse({
      email: "Staff@Cinema.VN ",
      password: "short",
    });
    expect(valid).toEqual({
      email: "staff@cinema.vn",
      password: "short",
    });

    expect(
      loginRequestSchema.safeParse({
        email: "staff@cinema.vn",
        password: "",
      }).success,
    ).toBe(false);

    expect(
      loginRequestSchema.safeParse({
        email: "staff@cinema.vn",
        password: "a".repeat(73),
      }).success,
    ).toBe(false);
  });

  it("authUserDtoSchema and authSessionResponseSchema enforce allowlisted camelCase shape", () => {
    const dto = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      email: "manager@cinema.vn",
      fullName: "Trần Quản Lý",
      role: "manager",
      cinemaClusterId: "660e8400-e29b-41d4-a716-446655440000",
    };
    expect(authUserDtoSchema.parse(dto)).toEqual(dto);

    const session = authSessionResponseSchema.parse({
      accessToken: "eyJhbGciOiJIUzI1NiJ9.payload.sig",
      expiresInSeconds: 900,
      user: { ...dto, cinemaClusterId: null, role: "admin" },
    });
    expect(session.expiresInSeconds).toBe(900);

    expect(
      authUserDtoSchema.safeParse({ ...dto, role: "guest" }).success,
    ).toBe(false);
  });

  it("errorEnvelopeSchema validates uniform error payloads with optional details", () => {
    const parsed = errorEnvelopeSchema.parse({
      code: "VALIDATION_ERROR",
      message: "Dữ liệu không hợp lệ",
      requestId: "req-abc",
      details: [{ field: "email", message: "Email không hợp lệ" }],
    });
    expect(parsed.code).toBe("VALIDATION_ERROR");

    expect(
      errorEnvelopeSchema.safeParse({
        code: "UNKNOWN_CODE",
        message: "bad",
        requestId: "req-1",
      }).success,
    ).toBe(false);
  });

  it("createNotificationJobRequestSchema and response schema validate Core -> Notification contract", () => {
    const payload = {
      deliveryId: "550e8400-e29b-41d4-a716-446655440000",
      templateType: "email_verification",
      recipientEmail: "  Customer@Cinema.VN ",
      userId: "660e8400-e29b-41d4-a716-446655440000",
      sendBefore: "2026-12-18T12:00:00Z",
      data: {
        fullName: "Nguyễn Văn An",
        verificationUrl: "http://localhost:3000/verify-email#rawToken123",
        expiresInHours: 24,
      },
    };
    const parsed = createNotificationJobRequestSchema.parse(payload);
    expect(parsed.recipientEmail).toBe("customer@cinema.vn");

    expect(
      createNotificationJobResponseSchema.parse({
        deliveryId: payload.deliveryId,
        status: "queued",
      }),
    ).toEqual({
      deliveryId: payload.deliveryId,
      status: "queued",
    });

    expect(
      createNotificationJobRequestSchema.safeParse({
        ...payload,
        templateType: "password_reset",
      }).success,
    ).toBe(false);
  });

  it("healthResponseSchema validates ok and degraded responses", () => {
    expect(
      healthResponseSchema.parse({
        status: "ok",
        service: "core",
        db: "up",
        timestamp: "2026-12-17T14:00:00.000Z",
      }).status,
    ).toBe("ok");

    expect(
      healthResponseSchema.safeParse({
        status: "healthy",
        service: "core",
        db: "up",
        timestamp: "not-a-date",
      }).success,
    ).toBe(false);
  });
});
