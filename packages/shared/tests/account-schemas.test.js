import { describe, expect, it } from "vitest";
import {
  BOOKING_STATUS_LIST,
  BOOKING_STATUSES,
  NOTIFICATION_TEMPLATE_TYPES,
  S2S_CONTRACTS,
} from "../src/contracts/index.js";
import {
  accountBookingsQuerySchema,
  accountProfilePatchSchema,
  accountProfileSchema,
  bookingHistoryItemSchema,
  createNotificationJobRequestSchema,
  emailChangeConfirmRequestSchema,
  emailChangeProgressSchema,
  emailChangeRequestSchema,
  notificationJobStatusSchema,
  notificationJobStatusParamsSchema,
  notificationJobStatusResponseSchema,
} from "../src/schemas/index.js";

describe("Customer account and notification S2S contracts/schemas (DEV-03-01)", () => {
  it("exports canonical booking statuses, notification job statuses, and S2S notification read scope", () => {
    expect(BOOKING_STATUSES).toEqual({
      PENDING: "pending",
      CONFIRMED: "confirmed",
      EXPIRED: "expired",
      CANCELLED: "cancelled",
    });
    expect(BOOKING_STATUS_LIST).toEqual([
      "pending",
      "confirmed",
      "expired",
      "cancelled",
    ]);
    expect(notificationJobStatusSchema.options).toEqual([
      "queued",
      "processing",
      "retrying",
      "sent",
      "failed_terminal",
    ]);
    expect(S2S_CONTRACTS.NOTIFICATION_READ_SCOPE).toBe("notification:read");
    expect(S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE).toBe(
      "email_change_confirmation.requested",
    );
    expect(S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE).toBe(
      "credential_change_notice.requested",
    );
  });

  it("validates ACC-02 profile PATCH with trimmed fullName, normalized phone, and explicit null clear", () => {
    expect(
      accountProfilePatchSchema.parse({
        fullName: "  An Nguyễn  ",
        phone: " (+84) 901-234-567 ",
      }),
    ).toEqual({
      fullName: "An Nguyễn",
      phone: "+84901234567",
    });

    expect(accountProfilePatchSchema.parse({ fullName: "A" })).toEqual({
      fullName: "A",
    });

    expect(accountProfilePatchSchema.parse({ phone: null })).toEqual({
      phone: null,
    });
  });

  it("rejects empty, blank, overlong, control-char, or unknown-field ACC-02 profile PATCH payloads", () => {
    expect(accountProfilePatchSchema.safeParse({}).success).toBe(false);
    expect(
      accountProfilePatchSchema.safeParse({ fullName: "   " }).success,
    ).toBe(false);
    expect(
      accountProfilePatchSchema.safeParse({ fullName: "a".repeat(151) })
        .success,
    ).toBe(false);
    expect(
      accountProfilePatchSchema.safeParse({ fullName: "An\u0007" }).success,
    ).toBe(false);
    expect(accountProfilePatchSchema.safeParse({ phone: "   " }).success).toBe(
      false,
    );
    expect(
      accountProfilePatchSchema.safeParse({ phone: "123456" }).success,
    ).toBe(false);
    expect(
      accountProfilePatchSchema.safeParse({ phone: "1".repeat(31) }).success,
    ).toBe(false);
    expect(
      accountProfilePatchSchema.safeParse({
        fullName: "An",
        email: "new@example.test",
      }).success,
    ).toBe(false);
  });

  it("validates ACC-01 profile DTO and EmailChangeProgress shape", () => {
    const progress = emailChangeProgressSchema.parse({
      status: "pending",
      expiresAt: "2026-12-20T11:30:00Z",
      confirmed: { current: true, proposed: false },
    });
    expect(progress.confirmed.current).toBe(true);

    const profile = accountProfileSchema.parse({
      fullName: "An Nguyen",
      email: "an@example.test",
      emailVerified: true,
      phone: null,
      canChangeEmail: true,
      pendingEmailChange: progress,
      googleAccount: {
        linked: false,
        linkedAt: null,
        canLink: true,
      },
    });
    expect(profile.canChangeEmail).toBe(true);
    expect(profile.pendingEmailChange?.status).toBe("pending");
    expect(profile.googleAccount).toEqual({
      linked: false,
      linkedAt: null,
      canLink: true,
    });

    // Reject missing googleAccount or leaked providerSubject on ACC-01 profile DTO
    expect(
      accountProfileSchema.safeParse({
        fullName: "An Nguyen",
        email: "an@example.test",
        emailVerified: true,
        phone: null,
        canChangeEmail: true,
        pendingEmailChange: null,
      }).success,
    ).toBe(false);
    expect(
      accountProfileSchema.safeParse({
        fullName: "An Nguyen",
        email: "an@example.test",
        emailVerified: true,
        phone: null,
        canChangeEmail: false,
        pendingEmailChange: null,
        googleAccount: {
          linked: true,
          linkedAt: "2026-12-26T10:30:00Z",
          canLink: false,
          providerSubject: "sub-123",
        },
      }).success,
    ).toBe(false);
  });

  it("validates ACC-03 booking history query defaults, ICT dates, and rejects reversed/invalid/unknown filters", () => {
    expect(accountBookingsQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });

    expect(
      accountBookingsQuerySchema.parse({
        page: "2",
        pageSize: "50",
        status: "confirmed",
        dateFrom: "2026-12-01",
        dateTo: "2026-12-20",
      }),
    ).toEqual({
      page: 2,
      pageSize: 50,
      status: "confirmed",
      dateFrom: "2026-12-01",
      dateTo: "2026-12-20",
    });

    // Reversed date range
    expect(
      accountBookingsQuerySchema.safeParse({
        dateFrom: "2026-12-21",
        dateTo: "2026-12-20",
      }).success,
    ).toBe(false);

    // Nonexistent calendar date
    expect(
      accountBookingsQuerySchema.safeParse({
        dateFrom: "2026-02-30",
      }).success,
    ).toBe(false);

    // Unsupported filter keys or pageSize > 100
    expect(
      accountBookingsQuerySchema.safeParse({ pageSize: "101" }).success,
    ).toBe(false);
    expect(
      accountBookingsQuerySchema.safeParse({
        userId: "00000000-0000-4000-8000-000000000001",
      }).success,
    ).toBe(false);
    expect(
      accountBookingsQuerySchema.safeParse({ sort: "scheduledStart" }).success,
    ).toBe(false);
    expect(accountBookingsQuerySchema.safeParse({ q: "BK-1" }).success).toBe(
      false,
    );
  });

  it("validates BookingHistoryItem allowing nullable totalVnd for unpriced drafts", () => {
    const item = bookingHistoryItemSchema.parse({
      id: "00000000-0000-4000-8000-000000000006",
      movieTitle: "River",
      cinemaName: "Riverside",
      scheduledStart: "2026-12-20T12:00:00Z",
      seatLabels: ["A5", "A6"],
      totalVnd: null,
      status: "pending",
    });
    expect(item.totalVnd).toBeNull();
    expect(
      bookingHistoryItemSchema.safeParse({ ...item, bookingCode: "SECRET" })
        .success,
    ).toBe(false);
  });

  it("validates ACC-04 email-change request and ACC-05 confirmation proof payloads", () => {
    expect(
      emailChangeRequestSchema.parse({
        newEmail: "  NEW.User@Example.Test ",
        currentPassword: "DemoPassword123!",
      }),
    ).toEqual({
      newEmail: "new.user@example.test",
      currentPassword: "DemoPassword123!",
    });

    expect(
      emailChangeRequestSchema.safeParse({
        newEmail: "not-an-email",
        currentPassword: "DemoPassword123!",
      }).success,
    ).toBe(false);

    expect(
      emailChangeConfirmRequestSchema.parse({
        proof: "  opaque-proof-value-123  ",
      }),
    ).toEqual({
      proof: "opaque-proof-value-123",
    });

    expect(
      emailChangeConfirmRequestSchema.safeParse({ proof: "   " }).success,
    ).toBe(false);
  });

  it("validates S2S-06 email_verification, email_change_confirmation, credential_change_notice, and S2S-07 status DTO", () => {
    const deliveryId = "00000000-0000-4000-8000-000000000015";
    const userId = "00000000-0000-4000-8000-000000000001";

    expect(
      createNotificationJobRequestSchema.safeParse({
        deliveryId,
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION,
        recipientEmail: "an@example.test",
        userId,
        sendBefore: "2026-12-20T12:00:00Z",
        data: {
          fullName: "An",
          verificationUrl: "http://localhost:3000/verify-email#token=abc",
          expiresInHours: 24,
        },
      }).success,
    ).toBe(true);

    expect(
      createNotificationJobRequestSchema.safeParse({
        deliveryId,
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
        recipientEmail: "new@example.test",
        userId,
        sendBefore: "2026-12-20T11:30:00Z",
        data: {
          confirmationUrl:
            "http://localhost:3000/account/confirm-email#proof=abc123",
          mailbox: "proposed",
        },
      }).success,
    ).toBe(true);

    expect(
      createNotificationJobRequestSchema.safeParse({
        deliveryId,
        templateType: NOTIFICATION_TEMPLATE_TYPES.CREDENTIAL_CHANGE_NOTICE,
        recipientEmail: "old@example.test",
        userId,
        sendBefore: "2026-12-21T11:30:00Z",
        data: {
          change: "email_changed",
          changedAt: "2026-12-20T11:30:00Z",
        },
      }).success,
    ).toBe(true);

    // Reject wrong payload shape for email_change_confirmation
    expect(
      createNotificationJobRequestSchema.safeParse({
        deliveryId,
        templateType: NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION,
        recipientEmail: "new@example.test",
        sendBefore: "2026-12-20T11:30:00Z",
        data: {
          confirmationUrl:
            "http://localhost:3000/account/confirm-email#proof=abc123",
          mailbox: "admin",
        },
      }).success,
    ).toBe(false);

    expect(notificationJobStatusParamsSchema.parse({ deliveryId })).toEqual({
      deliveryId,
    });
    expect(
      notificationJobStatusResponseSchema.parse({
        deliveryId,
        status: "sent",
        sentAt: "2026-12-20T11:06:00Z",
      }),
    ).toEqual({
      deliveryId,
      status: "sent",
      sentAt: "2026-12-20T11:06:00Z",
    });
    expect(
      notificationJobStatusResponseSchema.safeParse({
        deliveryId,
        status: "queued",
        sentAt: null,
        recipientEmail: "leak@example.test",
      }).success,
    ).toBe(false);
  });
});
