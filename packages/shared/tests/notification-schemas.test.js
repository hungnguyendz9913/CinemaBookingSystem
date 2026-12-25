import { describe, expect, it } from "vitest";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import * as sharedSchemas from "@cinema-booking-system/shared/schemas";

const DELIVERY_ID = "550e8400-e29b-41d4-a716-446655440000";
const BOOKING_ID = "660e8400-e29b-41d4-a716-446655440001";
const USER_ID = "770e8400-e29b-41d4-a716-446655440002";
const TICKET_1_ID = "880e8400-e29b-41d4-a716-446655440003";
const TICKET_2_ID = "990e8400-e29b-41d4-a716-446655440004";

describe("packages/shared notification S2S-06 and S2S-07 schemas", () => {
  it("exposes notification:read scope and approved outbox event constants", () => {
    expect(S2S_CONTRACTS.NOTIFICATION_READ_SCOPE).toBe("notification:read");
    expect(S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE).toBe(
      "ticket_e_tickets.requested",
    );
    expect(S2S_CONTRACTS.EMAIL_CHANGE_CONFIRMATION_EVENT_TYPE).toBe(
      "email_change_confirmation.requested",
    );
    expect(S2S_CONTRACTS.CREDENTIAL_CHANGE_NOTICE_EVENT_TYPE).toBe(
      "credential_change_notice.requested",
    );
  });

  it("accepts #20 email_verification job envelope and normalizes recipientEmail", () => {
    const parsed = sharedSchemas.createNotificationJobRequestSchema.parse({
      deliveryId: DELIVERY_ID,
      templateType: "email_verification",
      recipientEmail: "  An.Nguyen@Example.Test ",
      userId: USER_ID,
      sendBefore: "2026-12-25T12:00:00Z",
      data: {
        fullName: "Nguyễn Văn An",
        verificationUrl: "http://localhost:3000/verify-email#opaqueProof123",
        expiresInHours: 24,
      },
    });
    expect(parsed.recipientEmail).toBe("an.nguyen@example.test");
    expect(parsed.templateType).toBe("email_verification");
  });

  it("accepts ticket_e_tickets envelope with single Regular/VIP and 2-seat Couple tickets", () => {
    const parsed = sharedSchemas.createNotificationJobRequestSchema.parse({
      deliveryId: DELIVERY_ID,
      templateType: "ticket_e_tickets",
      recipientEmail: "  Khach.Hang@Example.Test ",
      userId: null,
      sendBefore: "2026-12-25T12:00:00Z",
      data: {
        bookingId: BOOKING_ID,
        bookingCode: "BK-8K4M2P9X",
        movieTitle: "Dòng Sông Đêm",
        cinemaName: "Riverside Cinema",
        roomName: "Phòng 1",
        scheduledStart: "2026-12-25T12:00:00+07:00",
        tickets: [
          {
            ticketId: TICKET_1_ID,
            seatLabels: ["A5"],
            qrPayload: "tkt_opaqueSingleToken0001",
          },
          {
            ticketId: TICKET_2_ID,
            seatLabels: ["J1", "J2"],
            qrPayload: "tkt_opaqueCoupleToken0002",
          },
        ],
      },
    });
    expect(parsed.templateType).toBe("ticket_e_tickets");
    expect(parsed.recipientEmail).toBe("khach.hang@example.test");
    if (parsed.templateType !== "ticket_e_tickets") {
      throw new Error("Expected ticket_e_tickets variant");
    }
    expect(parsed.data.tickets).toHaveLength(2);
    expect(parsed.data.tickets[1].seatLabels).toEqual(["J1", "J2"]);
  });

  it("rejects ticket_e_tickets when tickets array is empty or seatLabels cardinality violates 1..2", () => {
    const baseData = {
      bookingId: BOOKING_ID,
      bookingCode: "BK-8K4M2P9X",
      movieTitle: "Dòng Sông Đêm",
      cinemaName: "Riverside Cinema",
      roomName: "Phòng 1",
      scheduledStart: "2026-12-25T12:00:00Z",
    };

    const emptyTickets =
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "ticket_e_tickets",
        recipientEmail: "guest@example.test",
        sendBefore: "2026-12-25T12:00:00Z",
        data: { ...baseData, tickets: [] },
      });
    expect(emptyTickets.success).toBe(false);

    const zeroSeats =
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "ticket_e_tickets",
        recipientEmail: "guest@example.test",
        sendBefore: "2026-12-25T12:00:00Z",
        data: {
          ...baseData,
          tickets: [
            { ticketId: TICKET_1_ID, seatLabels: [], qrPayload: "tkt_abc" },
          ],
        },
      });
    expect(zeroSeats.success).toBe(false);

    const threeSeats =
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "ticket_e_tickets",
        recipientEmail: "guest@example.test",
        sendBefore: "2026-12-25T12:00:00Z",
        data: {
          ...baseData,
          tickets: [
            {
              ticketId: TICKET_1_ID,
              seatLabels: ["J1", "J2", "J3"],
              qrPayload: "tkt_abc",
            },
          ],
        },
      });
    expect(threeSeats.success).toBe(false);
  });

  it("rejects ticket_e_tickets with oversized qrPayload or unknown extra fields", () => {
    const oversizedQr =
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "ticket_e_tickets",
        recipientEmail: "guest@example.test",
        sendBefore: "2026-12-25T12:00:00Z",
        data: {
          bookingId: BOOKING_ID,
          bookingCode: "BK-8K4M2P9X",
          movieTitle: "Dòng Sông Đêm",
          cinemaName: "Riverside Cinema",
          roomName: "Phòng 1",
          scheduledStart: "2026-12-25T12:00:00Z",
          tickets: [
            {
              ticketId: TICKET_1_ID,
              seatLabels: ["A5"],
              qrPayload: "x".repeat(129),
            },
          ],
        },
      });
    expect(oversizedQr.success).toBe(false);

    const extraField =
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "ticket_e_tickets",
        recipientEmail: "guest@example.test",
        sendBefore: "2026-12-25T12:00:00Z",
        unexpected: true,
        data: {
          bookingId: BOOKING_ID,
          bookingCode: "BK-8K4M2P9X",
          movieTitle: "Dòng Sông Đêm",
          cinemaName: "Riverside Cinema",
          roomName: "Phòng 1",
          scheduledStart: "2026-12-25T12:00:00Z",
          tickets: [
            {
              ticketId: TICKET_1_ID,
              seatLabels: ["A5"],
              qrPayload: "tkt_valid",
            },
          ],
        },
      });
    expect(extraField.success).toBe(false);
  });

  it("accepts email_change_confirmation for current and proposed mailboxes and rejects invalid values", () => {
    for (const mailbox of ["current", "proposed"]) {
      const parsed = sharedSchemas.createNotificationJobRequestSchema.parse({
        deliveryId: DELIVERY_ID,
        templateType: "email_change_confirmation",
        recipientEmail: "user@example.test",
        userId: USER_ID,
        sendBefore: "2026-12-25T12:00:00Z",
        data: {
          confirmationUrl:
            "http://localhost:3000/account/email-change/confirm#opaqueToken",
          mailbox,
        },
      });
      if (parsed.templateType !== "email_change_confirmation") {
        throw new Error("Expected email_change_confirmation variant");
      }
      expect(parsed.data.mailbox).toBe(mailbox);
    }

    expect(
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "email_change_confirmation",
        recipientEmail: "user@example.test",
        userId: USER_ID,
        sendBefore: "2026-12-25T12:00:00Z",
        data: {
          confirmationUrl: "not-a-url",
          mailbox: "current",
        },
      }).success,
    ).toBe(false);

    expect(
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "email_change_confirmation",
        recipientEmail: "user@example.test",
        userId: USER_ID,
        sendBefore: "2026-12-25T12:00:00Z",
        data: {
          confirmationUrl: "http://localhost:3000/confirm#token",
          mailbox: "backup",
        },
      }).success,
    ).toBe(false);
  });

  it("accepts credential_change_notice for email_changed and rejects unexpected proof fields", () => {
    const parsed = sharedSchemas.createNotificationJobRequestSchema.parse({
      deliveryId: DELIVERY_ID,
      templateType: "credential_change_notice",
      recipientEmail: "old@example.test",
      userId: USER_ID,
      sendBefore: "2026-12-26T12:00:00Z",
      data: {
        change: "email_changed",
        changedAt: "2026-12-25T12:00:00Z",
      },
    });
    expect(parsed.data).toEqual({
      change: "email_changed",
      changedAt: "2026-12-25T12:00:00Z",
    });

    expect(
      sharedSchemas.createNotificationJobRequestSchema.safeParse({
        deliveryId: DELIVERY_ID,
        templateType: "credential_change_notice",
        recipientEmail: "old@example.test",
        userId: USER_ID,
        sendBefore: "2026-12-26T12:00:00Z",
        data: {
          change: "email_changed",
          changedAt: "2026-12-25T12:00:00Z",
          token: "should-never-exist",
        },
      }).success,
    ).toBe(false);
  });

  it("validates the booking lookup OTP envelope and preserves a leading zero", () => {
    const schema = sharedSchemas.createNotificationJobRequestSchema;
    const envelope = {
      deliveryId: DELIVERY_ID,
      templateType: "booking_lookup_otp",
      recipientEmail: "lookup@example.test",
      sendBefore: "2026-12-25T12:00:00Z",
      data: { challengeId: DELIVERY_ID, otp: "012345" },
    };
    expect(schema.safeParse(envelope).success).toBe(true);
    expect(schema.parse(envelope).data).toEqual(envelope.data);
    for (const data of [
      { ...envelope.data, otp: 12345 }, { ...envelope.data, otp: "12345" },
      { ...envelope.data, otp: "1234567" }, { ...envelope.data, otp: "12345x" },
      { ...envelope.data, otp: " 012345" }, { ...envelope.data, challengeId: "unknown" },
      { ...envelope.data, bookingCode: "unexpected" },
    ]) expect(schema.safeParse({ ...envelope, data }).success).toBe(false);
  });

  it("rejects unapproved notification templates until their contracts are approved", () => {
    for (const templateType of [
      "password_reset",
      "operational_invitation",
    ]) {
      const result = sharedSchemas.createNotificationJobRequestSchema.safeParse(
        {
          deliveryId: DELIVERY_ID,
          templateType,
          recipientEmail: "user@example.test",
          sendBefore: "2026-12-25T12:00:00Z",
          data: {},
        },
      );
      expect(result.success).toBe(false);
    }
  });

  it("validates S2S-07 notificationJobStatusParamsSchema strictly for UUID deliveryId", () => {
    expect(sharedSchemas.notificationJobStatusParamsSchema).toBeDefined();
    expect(
      sharedSchemas.notificationJobStatusParamsSchema.parse({
        deliveryId: DELIVERY_ID,
      }),
    ).toEqual({ deliveryId: DELIVERY_ID });

    expect(
      sharedSchemas.notificationJobStatusParamsSchema.safeParse({
        deliveryId: "not-a-uuid",
      }).success,
    ).toBe(false);
    expect(
      sharedSchemas.notificationJobStatusParamsSchema.safeParse({
        deliveryId: DELIVERY_ID,
        extra: "bad",
      }).success,
    ).toBe(false);
  });

  it("validates S2S-07 notificationJobStatusResponseSchema and enforces sentAt consistency", () => {
    expect(sharedSchemas.notificationJobStatusResponseSchema).toBeDefined();

    for (const status of ["queued", "processing", "retrying", "failed_terminal"]) {
      expect(
        sharedSchemas.notificationJobStatusResponseSchema.parse({
          deliveryId: DELIVERY_ID,
          status,
          sentAt: null,
        }),
      ).toEqual({ deliveryId: DELIVERY_ID, status, sentAt: null });
    }

    expect(
      sharedSchemas.notificationJobStatusResponseSchema.parse({
        deliveryId: DELIVERY_ID,
        status: "sent",
        sentAt: "2026-12-25T11:55:00Z",
      }),
    ).toEqual({
      deliveryId: DELIVERY_ID,
      status: "sent",
      sentAt: "2026-12-25T11:55:00Z",
    });

    expect(
      sharedSchemas.notificationJobStatusResponseSchema.safeParse({
        deliveryId: DELIVERY_ID,
        status: "sent",
        sentAt: null,
      }).success,
    ).toBe(false);

    expect(
      sharedSchemas.notificationJobStatusResponseSchema.safeParse({
        deliveryId: DELIVERY_ID,
        status: "queued",
        sentAt: "2026-12-25T11:55:00Z",
      }).success,
    ).toBe(false);

    expect(
      sharedSchemas.notificationJobStatusResponseSchema.safeParse({
        deliveryId: DELIVERY_ID,
        status: "sent",
        sentAt: "2026-12-25T11:55:00Z",
        recipientEmail: "leaked@example.test",
      }).success,
    ).toBe(false);
  });
});
