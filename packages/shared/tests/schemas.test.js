import { describe, expect, it } from "vitest";
import * as sharedSchemas from "@cinema-booking-system/shared/schemas";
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

  it("authUserDtoSchema and authSessionResponseSchema enforce allowlisted camelCase shape with hasLocalPassword", () => {
    const dto = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      email: "manager@cinema.vn",
      fullName: "Trần Quản Lý",
      role: "manager",
      cinemaClusterId: "660e8400-e29b-41d4-a716-446655440000",
      hasLocalPassword: true,
    };
    expect(authUserDtoSchema.parse(dto)).toEqual(dto);

    const googleOnlyDto = {
      ...dto,
      role: "customer",
      cinemaClusterId: null,
      hasLocalPassword: false,
    };
    expect(authUserDtoSchema.parse(googleOnlyDto).hasLocalPassword).toBe(false);

    const session = authSessionResponseSchema.parse({
      accessToken: "eyJhbGciOiJIUzI1NiJ9.payload.sig",
      expiresInSeconds: 900,
      user: { ...dto, cinemaClusterId: null, role: "admin" },
    });
    expect(session.expiresInSeconds).toBe(900);
    expect(session.user.hasLocalPassword).toBe(true);

    expect(
      authUserDtoSchema.safeParse({ ...dto, role: "guest" }).success,
    ).toBe(false);
    expect(
      authUserDtoSchema.safeParse({
        id: dto.id,
        email: dto.email,
        fullName: dto.fullName,
        role: dto.role,
        cinemaClusterId: dto.cinemaClusterId,
      }).success,
    ).toBe(false);
  });

  describe("changePasswordRequestSchema (CRD-01, D-05)", () => {
    it("accepts valid currentPassword and newPassword and preserves untrimmed spaces", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      const parsed = sharedSchemas.changePasswordRequestSchema.parse({
        currentPassword: " oldPass ",
        newPassword: "  newPass1  ",
      });
      expect(parsed).toEqual({
        currentPassword: " oldPass ",
        newPassword: "  newPass1  ",
      });
    });

    it("accepts exact 8-byte and 72-byte UTF-8 Vietnamese passwords", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      // "ế" is 3 UTF-8 bytes -> 2 * 3 + 2 = 8 bytes; 24 * 3 = 72 bytes
      const minUtf8 = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "OldPassword1!",
        newPassword: "ếếab",
      });
      expect(minUtf8.success).toBe(true);

      const maxUtf8 = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "OldPassword1!",
        newPassword: "ế".repeat(24),
      });
      expect(maxUtf8.success).toBe(true);
    });

    it("rejects newPassword shorter than 8 UTF-8 bytes", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      const result = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "OldPassword1!",
        newPassword: "1234567",
      });
      expect(result.success).toBe(false);
    });

    it("rejects newPassword longer than 72 UTF-8 bytes", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      const result = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "OldPassword1!",
        newPassword: "ế".repeat(25),
      });
      expect(result.success).toBe(false);
    });

    it("rejects empty currentPassword", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      const result = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "",
        newPassword: "NewStrongPassword1!",
      });
      expect(result.success).toBe(false);
    });

    it("rejects currentPassword longer than 72 UTF-8 bytes", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      const result = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "a".repeat(73),
        newPassword: "NewStrongPassword1!",
      });
      expect(result.success).toBe(false);
    });

    it("rejects newPassword identical to currentPassword on newPassword field", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      const result = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "SamePassword123!",
        newPassword: "SamePassword123!",
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(
          result.error.issues.some((issue) =>
            issue.path.includes("newPassword"),
          ),
        ).toBe(true);
      }
    });

    it("rejects unknown extra fields strictly", () => {
      expect(sharedSchemas.changePasswordRequestSchema).toBeDefined();
      const result = sharedSchemas.changePasswordRequestSchema.safeParse({
        currentPassword: "OldPassword1!",
        newPassword: "NewStrongPassword1!",
        confirmPassword: "NewStrongPassword1!",
      });
      expect(result.success).toBe(false);
    });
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
        templateType: "operational_invitation",
      }).success,
    ).toBe(false);
  });

  it("forgotPasswordRequestSchema and resetPasswordRequestSchema validate CRD-02 and CRD-03 strictly", () => {
    expect(sharedSchemas.forgotPasswordRequestSchema).toBeDefined();
    expect(sharedSchemas.resetPasswordRequestSchema).toBeDefined();

    // CRD-02: normalizes email, rejects malformed email & unknown fields
    expect(
      sharedSchemas.forgotPasswordRequestSchema.parse({
        email: "  Customer@Cinema.Local  ",
      }),
    ).toEqual({ email: "customer@cinema.local" });
    expect(
      sharedSchemas.forgotPasswordRequestSchema.safeParse({
        email: "not-an-email",
      }).success,
    ).toBe(false);
    expect(
      sharedSchemas.forgotPasswordRequestSchema.safeParse({
        email: "customer@cinema.local",
        role: "admin",
      }).success,
    ).toBe(false);

    // CRD-03: accepts valid token (1..256) and untrimmed 8..72 UTF-8 byte newPassword
    expect(
      sharedSchemas.resetPasswordRequestSchema.parse({
        token: "opaque-reset-token-123",
        newPassword: "  ResetPass#2026  ",
      }),
    ).toEqual({
      token: "opaque-reset-token-123",
      newPassword: "  ResetPass#2026  ",
    });

    // Rejects empty token and token > 256 chars
    expect(
      sharedSchemas.resetPasswordRequestSchema.safeParse({
        token: "",
        newPassword: "ValidPassword1!",
      }).success,
    ).toBe(false);
    expect(
      sharedSchemas.resetPasswordRequestSchema.safeParse({
        token: "t".repeat(257),
        newPassword: "ValidPassword1!",
      }).success,
    ).toBe(false);

    // Rejects newPassword < 8 bytes and > 72 UTF-8 bytes
    expect(
      sharedSchemas.resetPasswordRequestSchema.safeParse({
        token: "valid-token",
        newPassword: "short7",
      }).success,
    ).toBe(false);
    expect(
      sharedSchemas.resetPasswordRequestSchema.safeParse({
        token: "valid-token",
        newPassword: "ă".repeat(37), // 74 UTF-8 bytes
      }).success,
    ).toBe(false);

    // Rejects unknown fields
    expect(
      sharedSchemas.resetPasswordRequestSchema.safeParse({
        token: "valid-token",
        newPassword: "ValidPassword1!",
        confirmPassword: "ValidPassword1!",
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
