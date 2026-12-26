import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  ERROR_CODE_LIST,
  TICKET_STATUSES,
  TICKET_STATUS_LIST,
} from "@cinema-booking-system/shared/contracts";
import {
  audienceListQuerySchema,
  audiencePageSchema,
  audienceTicketSchema,
  checkInRequestSchema,
  checkInResponseSchema,
  errorEnvelopeSchema,
} from "@cinema-booking-system/shared/schemas";

const VALID_TICKET_ID = "00000000-0000-4000-8000-000000000051";
const VALID_BOOKING_ID = "00000000-0000-4000-8000-000000000006";
const VALID_SHOWTIME_ID = "00000000-0000-4000-8000-000000000021";
const VALID_ACTOR_ID = "00000000-0000-4000-8000-000000000012";

describe("packages/shared check-in contracts and schemas", () => {
  it("exposes check-in error codes in ERROR_CODES and errorEnvelopeSchema", () => {
    const checkInCodes = [
      "TICKET_INVALID",
      "TICKET_WRONG_SHOWTIME",
      "TICKET_ALREADY_CHECKED_IN",
      "TICKET_CANCELLED",
    ];
    for (const code of checkInCodes) {
      expect(ERROR_CODES[code]).toBe(code);
      expect(ERROR_CODE_LIST).toContain(code);
      const parsed = errorEnvelopeSchema.parse({
        code,
        message: "Rejection message",
        requestId: "req-checkin-1",
      });
      expect(parsed.code).toBe(code);
    }
  });

  it("exposes frozen canonical TICKET_STATUSES and TICKET_STATUS_LIST", () => {
    expect(TICKET_STATUSES).toEqual({
      VALID: "valid",
      CHECKED_IN: "checked_in",
      CANCELLED: "cancelled",
    });
    expect(TICKET_STATUS_LIST).toEqual(["valid", "checked_in", "cancelled"]);
    expect(Object.isFrozen(TICKET_STATUSES)).toBe(true);
    expect(Object.isFrozen(TICKET_STATUS_LIST)).toBe(true);
  });

  it("checkInRequestSchema trims valid qrPayload within 1..128 characters", () => {
    const parsed = checkInRequestSchema.parse({
      qrPayload: "  tkt_opaque_token_12345  ",
    });
    expect(parsed).toEqual({ qrPayload: "tkt_opaque_token_12345" });

    const maxLenPayload = "a".repeat(128);
    expect(checkInRequestSchema.parse({ qrPayload: maxLenPayload })).toEqual({
      qrPayload: maxLenPayload,
    });
  });

  it("checkInRequestSchema rejects empty, whitespace-only, overlong qrPayload, and unknown fields", () => {
    expect(checkInRequestSchema.safeParse({ qrPayload: "" }).success).toBe(false);
    expect(checkInRequestSchema.safeParse({ qrPayload: "   " }).success).toBe(false);
    expect(
      checkInRequestSchema.safeParse({ qrPayload: "x".repeat(129) }).success,
    ).toBe(false);
    expect(
      checkInRequestSchema.safeParse({
        qrPayload: "tkt_valid",
        force: true,
      }).success,
    ).toBe(false);
  });

  it("audienceListQuerySchema applies pagination defaults and trims search query", () => {
    expect(audienceListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });
    expect(
      audienceListQuerySchema.parse({
        page: "2",
        pageSize: "50",
        status: "checked_in",
        q: "  A01  ",
      }),
    ).toEqual({
      page: 2,
      pageSize: 50,
      status: "checked_in",
      q: "A01",
    });
  });

  it("audienceListQuerySchema enforces page >= 1 and pageSize <= 100 bounds", () => {
    expect(audienceListQuerySchema.safeParse({ page: "0" }).success).toBe(false);
    expect(audienceListQuerySchema.safeParse({ page: "-1" }).success).toBe(false);
    expect(audienceListQuerySchema.safeParse({ page: "1.5" }).success).toBe(false);
    expect(audienceListQuerySchema.safeParse({ pageSize: "101" }).success).toBe(
      false,
    );
    expect(audienceListQuerySchema.safeParse({ pageSize: "0" }).success).toBe(
      false,
    );
  });

  it("audienceListQuerySchema rejects invalid status, blank/overlong q, and unknown filters", () => {
    expect(
      audienceListQuerySchema.safeParse({ status: "expired" }).success,
    ).toBe(false);
    expect(audienceListQuerySchema.safeParse({ q: "   " }).success).toBe(false);
    expect(
      audienceListQuerySchema.safeParse({ q: "x".repeat(101) }).success,
    ).toBe(false);
    expect(
      audienceListQuerySchema.safeParse({ cinemaClusterId: VALID_SHOWTIME_ID })
        .success,
    ).toBe(false);
  });

  it("audienceTicketSchema validates Couple and single tickets and rejects extra private fields", () => {
    const coupleRow = audienceTicketSchema.parse({
      ticketId: VALID_TICKET_ID,
      bookingId: VALID_BOOKING_ID,
      seatLabels: ["E05", "E06"],
      seatType: "couple",
      status: "valid",
      maskedName: "N*** A***",
      maskedEmail: "n***@example.com",
      issuedAt: "2026-12-20T09:00:00Z",
      checkedInAt: null,
      checkedInBy: null,
    });
    expect(coupleRow.seatLabels).toEqual(["E05", "E06"]);

    const admittedRow = audienceTicketSchema.parse({
      ticketId: VALID_TICKET_ID,
      bookingId: VALID_BOOKING_ID,
      seatLabels: ["A01"],
      seatType: "regular",
      status: "checked_in",
      maskedName: null,
      maskedEmail: null,
      issuedAt: "2026-12-20T09:00:00Z",
      checkedInAt: "2026-12-20T11:45:00Z",
      checkedInBy: { id: VALID_ACTOR_ID, fullName: "Nhân viên Quầy 1" },
    });
    expect(admittedRow.checkedInBy?.fullName).toBe("Nhân viên Quầy 1");

    expect(
      audienceTicketSchema.safeParse({
        ...coupleRow,
        qrToken: "tkt_secret_should_never_pass",
      }).success,
    ).toBe(false);
  });

  it("audiencePageSchema validates Page<AudienceTicket> structure and bounds", () => {
    const validPage = audiencePageSchema.parse({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
    });
    expect(validPage.totalItems).toBe(0);
    expect(
      audiencePageSchema.safeParse({
        items: [],
        page: 1,
        pageSize: 101,
        totalItems: 0,
      }).success,
    ).toBe(false);
    expect(
      audiencePageSchema.safeParse({
        items: [],
        page: 1,
        pageSize: 20,
        totalItems: -1,
      }).success,
    ).toBe(false);
  });

  it("checkInResponseSchema validates CheckInResult and enforces checked_in status", () => {
    const parsed = checkInResponseSchema.parse({
      ticketId: VALID_TICKET_ID,
      bookingId: VALID_BOOKING_ID,
      showtimeId: VALID_SHOWTIME_ID,
      seatLabels: ["E05", "E06"],
      seatType: "couple",
      status: "checked_in",
      checkedInAt: "2026-12-20T11:45:00Z",
      checkedInBy: { id: VALID_ACTOR_ID, fullName: "Nhân viên Quầy 1" },
      replayed: false,
    });
    expect(parsed.replayed).toBe(false);

    expect(
      checkInResponseSchema.safeParse({
        ...parsed,
        status: "valid",
      }).success,
    ).toBe(false);
  });
});
