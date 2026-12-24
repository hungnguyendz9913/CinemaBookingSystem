import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { S2S_CONTRACTS } from "@cinema-booking-system/shared/contracts";
import { ticketEmailJobDataSchema } from "@cinema-booking-system/shared/schemas";
import {
  decryptOutboxSecret,
  parseEncryptionKey,
} from "../../src/services/payload-crypto.js";

const loadTicketIssuance = () =>
  import("../../src/services/ticket-issuance.js");

const KEY_SPEC = parseEncryptionKey(`k1:${"ab".repeat(32)}`);

describe("Core electronic ticket issuance unit logic", () => {
  it("generates opaque URL-safe QR tokens with tkt_ prefix, 192-bit entropy, and <= 128 chars", async () => {
    const { generateOpaqueQrToken } = await loadTicketIssuance();
    const token = generateOpaqueQrToken();
    expect(typeof token).toBe("string");
    expect(token.startsWith("tkt_")).toBe(true);
    expect(token.length).toBeLessThanOrEqual(128);
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(token).toMatch(/^tkt_[A-Za-z0-9_-]+$/);
  });

  it("generates unique opaque QR tokens across 1,000 invocations with zero collisions", async () => {
    const { generateOpaqueQrToken } = await loadTicketIssuance();
    const tokens = new Set();
    for (let i = 0; i < 1000; i += 1) {
      tokens.add(generateOpaqueQrToken());
    }
    expect(tokens.size).toBe(1000);
  });

  it("excludes personal data, booking IDs, and booking codes from generated QR tokens", async () => {
    const { generateOpaqueQrToken } = await loadTicketIssuance();
    const token = generateOpaqueQrToken();
    expect(token.toLowerCase()).not.toContain("an@example.test");
    expect(token).not.toContain("BK-");
    expect(token).not.toContain(".");
  });

  it("maps Regular, VIP, and 2-seat Couple selections to exact 1-QR-per-unit ticket snapshots", async () => {
    const { buildTicketEmailItems } = await loadTicketIssuance();
    const selReg = randomUUID();
    const selVip = randomUUID();
    const selCouple = randomUUID();
    const tktReg = randomUUID();
    const tktVip = randomUUID();
    const tktCouple = randomUUID();

    const items = buildTicketEmailItems(
      [
        { selectionId: selReg, seatType: "regular", seatLabels: ["A1"] },
        { selectionId: selVip, seatType: "vip", seatLabels: ["B2"] },
        { selectionId: selCouple, seatType: "couple", seatLabels: ["J1", "J2"] },
      ],
      [
        { id: tktReg, seat_selection_id: selReg, qr_token: "tkt_reg_01" },
        { id: tktVip, seat_selection_id: selVip, qr_token: "tkt_vip_02" },
        { id: tktCouple, seat_selection_id: selCouple, qr_token: "tkt_cpl_03" },
      ],
    );

    expect(items).toEqual([
      { ticketId: tktReg, seatLabels: ["A1"], qrPayload: "tkt_reg_01" },
      { ticketId: tktVip, seatLabels: ["B2"], qrPayload: "tkt_vip_02" },
      {
        ticketId: tktCouple,
        seatLabels: ["J1", "J2"],
        qrPayload: "tkt_cpl_03",
      },
    ]);
  });

  it("rejects Couple selection without exactly 2 physical seat labels", async () => {
    const { buildTicketEmailItems } = await loadTicketIssuance();
    const selCouple = randomUUID();
    expect(() =>
      buildTicketEmailItems(
        [{ selectionId: selCouple, seatType: "couple", seatLabels: ["J1"] }],
        [{ id: randomUUID(), seat_selection_id: selCouple, qr_token: "tkt_1" }],
      ),
    ).toThrow(/couple/i);
  });

  it("rejects Regular/VIP selection without exactly 1 seat label or missing issued ticket", async () => {
    const { buildTicketEmailItems } = await loadTicketIssuance();
    const selReg = randomUUID();
    expect(() =>
      buildTicketEmailItems(
        [{ selectionId: selReg, seatType: "regular", seatLabels: ["A1", "A2"] }],
        [{ id: randomUUID(), seat_selection_id: selReg, qr_token: "tkt_1" }],
      ),
    ).toThrow(/seat/i);

    expect(() =>
      buildTicketEmailItems(
        [{ selectionId: selReg, seatType: "regular", seatLabels: ["A1"] }],
        [],
      ),
    ).toThrow(/ticket/i);
  });

  it("assembles encrypted ticket_e_tickets outbox record matching S2S-06 TicketEmail contract with AAD", async () => {
    const { buildTicketEmailOutboxRecord } = await loadTicketIssuance();
    const bookingId = randomUUID();
    const deliveryId = randomUUID();
    const requestId = randomUUID();
    const ticketId = randomUUID();
    const scheduledStart = new Date("2026-12-26T12:30:00.000Z");

    const record = buildTicketEmailOutboxRecord({
      deliveryId,
      requestId,
      keySpec: KEY_SPEC,
      booking: {
        id: bookingId,
        booking_code: "BK-9X2M4K7P",
        user_id: null,
        contact_email: "  Khach@Example.Test ",
      },
      showtime: {
        movie_title: "Dòng Sông Đêm",
        cinema_name: "Riverside Cinema",
        room_name: "Phòng 1",
        scheduled_start: scheduledStart,
      },
      tickets: [
        {
          ticketId,
          seatLabels: ["J1", "J2"],
          qrPayload: "tkt_opaque_secret_qr_value",
        },
      ],
    });

    expect(record).toMatchObject({
      operation_id: deliveryId,
      target_service: "notification",
      event_type: S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE,
      aggregate_id: bookingId,
      request_id: requestId,
    });
    expect(record.payload.templateType).toBe("ticket_e_tickets");
    expect(record.payload.sendBefore).toBe(scheduledStart.toISOString());

    // Plaintext envelope must not leak PII, booking code, or QR token at rest.
    const serialized = JSON.stringify(record.payload);
    expect(serialized).not.toContain("khach@example.test");
    expect(serialized).not.toContain("BK-9X2M4K7P");
    expect(serialized).not.toContain("tkt_opaque_secret_qr_value");

    const decrypted = decryptOutboxSecret(
      record.payload.encrypted,
      KEY_SPEC,
      `${S2S_CONTRACTS.TICKET_E_TICKETS_EVENT_TYPE}:${deliveryId}`,
    );
    expect(decrypted.recipientEmail).toBe("khach@example.test");
    expect(ticketEmailJobDataSchema.parse(decrypted.data)).toEqual({
      bookingId,
      bookingCode: "BK-9X2M4K7P",
      movieTitle: "Dòng Sông Đêm",
      cinemaName: "Riverside Cinema",
      roomName: "Phòng 1",
      scheduledStart: scheduledStart.toISOString(),
      tickets: [
        {
          ticketId,
          seatLabels: ["J1", "J2"],
          qrPayload: "tkt_opaque_secret_qr_value",
        },
      ],
    });
  });

  it("rejects outbox record assembly when contact_email or tickets are missing", async () => {
    const { buildTicketEmailOutboxRecord } = await loadTicketIssuance();
    const base = {
      deliveryId: randomUUID(),
      requestId: randomUUID(),
      keySpec: KEY_SPEC,
      booking: {
        id: randomUUID(),
        booking_code: "BK-1234",
        user_id: null,
        contact_email: "guest@example.test",
      },
      showtime: {
        movie_title: "River",
        cinema_name: "Riverside",
        room_name: "Room 1",
        scheduled_start: new Date("2026-12-26T12:30:00.000Z"),
      },
      tickets: [
        { ticketId: randomUUID(), seatLabels: ["A1"], qrPayload: "tkt_1" },
      ],
    };

    expect(() =>
      buildTicketEmailOutboxRecord({
        ...base,
        booking: { ...base.booking, contact_email: null },
      }),
    ).toThrow(/contact_email|email/i);

    expect(() =>
      buildTicketEmailOutboxRecord({
        ...base,
        tickets: [],
      }),
    ).toThrow(/ticket/i);
  });
});
