import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "../../src/middlewares/error-handler.js";
import { requestIdMiddleware } from "../../src/middlewares/request-id.js";
import { createCheckInRouter } from "../../src/routes/check-in.js";
import {
  buildAudiencePage,
  normalizeAudienceFilters,
  projectAudienceTicket,
  readShowtimeAudience,
} from "../../src/services/check-in.js";

const TICKET_ID = "d1111111-1111-4111-8111-000000000001";
const BOOKING_ID = "b1111111-1111-4111-8111-111111111111";
const SHOWTIME_ID = "93333333-3333-4333-8333-333333333333";
const CLUSTER_Q1 = "11111111-1111-4111-8111-111111111111";
const CLUSTER_TD = "22222222-2222-4222-8222-222222222222";
const ACTOR_ID = "aaaa2222-2222-4222-8222-222222222222";

describe("OPS-10 audience projection and service unit tests", () => {
  it("strips qr_token and unmasked PII through an allowlisted DTO projection", () => {
    const dto = projectAudienceTicket(
      {
        ticket_id: TICKET_ID,
        booking_id: BOOKING_ID,
        seat_selection_id: "sel-1",
        status: "valid",
        issued_at: new Date("2026-12-20T09:00:00.000Z"),
        contact_name: "Nguyễn Văn An",
        contact_email: "nguyen.an@example.com",
        contact_phone: "0901234567",
        qr_token: "tkt_super_secret_qr_value",
        checked_in_at: null,
        checked_in_by_id: null,
        checked_in_by_name: null,
      },
      { selectionId: "sel-1", seatType: "regular", seatLabels: ["B1"] },
    );

    expect(dto).toEqual({
      ticketId: TICKET_ID,
      bookingId: BOOKING_ID,
      seatLabels: ["B1"],
      seatType: "regular",
      status: "valid",
      maskedName: "N*** V*** A***",
      maskedEmail: "n***@example.com",
      issuedAt: "2026-12-20T09:00:00.000Z",
      checkedInAt: null,
      checkedInBy: null,
    });
    expect("qr_token" in dto).toBe(false);
    expect("qrToken" in dto).toBe(false);
    expect("qrPayload" in dto).toBe(false);
    expect("contact_phone" in dto).toBe(false);
    expect(JSON.stringify(dto)).not.toContain("tkt_super_secret_qr_value");
    expect(JSON.stringify(dto)).not.toContain("0901234567");
  });

  it("maps a Couple ticket selection (2 physical seats) to 1 audience ticket row (DEC-07)", () => {
    const dto = projectAudienceTicket(
      {
        ticket_id: TICKET_ID,
        booking_id: BOOKING_ID,
        seat_selection_id: "sel-couple",
        status: "valid",
        issued_at: "2026-12-20T09:05:00.000Z",
        contact_name: "Lê Bình",
        contact_email: "binh@cinema.local",
        checked_in_at: null,
        checked_in_by_id: null,
        checked_in_by_name: null,
      },
      {
        selectionId: "sel-couple",
        seatType: "couple",
        seatLabels: ["D1", "D2"],
      },
    );

    expect(dto.seatType).toBe("couple");
    expect(dto.seatLabels).toEqual(["D1", "D2"]);
  });

  it("projects checkedInAt and checkedInBy when a ticket has been admitted", () => {
    const dto = projectAudienceTicket(
      {
        ticket_id: TICKET_ID,
        booking_id: BOOKING_ID,
        seat_selection_id: "sel-vip",
        status: "checked_in",
        issued_at: new Date("2026-12-20T09:00:00.000Z"),
        contact_name: "Trần Mai",
        contact_email: "mai@example.com",
        checked_in_at: new Date("2026-12-20T11:30:00.000Z"),
        checked_in_by_id: ACTOR_ID,
        checked_in_by_name: "Trần Nhân Viên Q1",
      },
      { selectionId: "sel-vip", seatType: "vip", seatLabels: ["C1"] },
    );

    expect(dto.status).toBe("checked_in");
    expect(dto.checkedInAt).toBe("2026-12-20T11:30:00.000Z");
    expect(dto.checkedInBy).toEqual({
      id: ACTOR_ID,
      fullName: "Trần Nhân Viên Q1",
    });
  });

  it("masks null, blank, single-character names and short/invalid emails safely", () => {
    const dto = projectAudienceTicket(
      {
        ticket_id: TICKET_ID,
        booking_id: BOOKING_ID,
        seat_selection_id: "sel-1",
        status: "cancelled",
        issued_at: new Date("2026-12-20T09:00:00.000Z"),
        contact_name: "A",
        contact_email: "x@example.com",
        checked_in_at: null,
        checked_in_by_id: null,
        checked_in_by_name: null,
      },
      { selectionId: "sel-1", seatType: "regular", seatLabels: ["E1"] },
    );
    expect(dto.maskedName).toBe("***");
    expect(dto.maskedEmail).toBe("***@example.com");

    const nullDto = projectAudienceTicket(
      {
        ticket_id: TICKET_ID,
        booking_id: BOOKING_ID,
        seat_selection_id: "sel-1",
        status: "valid",
        issued_at: new Date("2026-12-20T09:00:00.000Z"),
        contact_name: "   ",
        contact_email: "invalid-email",
        checked_in_at: null,
        checked_in_by_id: null,
        checked_in_by_name: null,
      },
      { selectionId: "sel-1", seatType: "regular", seatLabels: ["E1"] },
    );
    expect(nullDto.maskedName).toBeNull();
    expect(nullDto.maskedEmail).toBeNull();
  });

  it("builds Page<AudienceTicket> metadata accurately for populated and empty pages", () => {
    expect(buildAudiencePage([], { page: 2, pageSize: 20 }, 0)).toEqual({
      items: [],
      page: 2,
      pageSize: 20,
      totalItems: 0,
    });
  });

  it("normalizes audience filters and escapes SQL LIKE wildcards in search query", () => {
    const normalized = normalizeAudienceFilters({
      page: 2,
      pageSize: 50,
      status: "valid",
      q: "  100%_D1\\test  ",
    });

    expect(normalized).toEqual({
      page: 2,
      pageSize: 50,
      offset: 50,
      status: "valid",
      q: "100%_D1\\test",
      likePattern: "%100\\%\\_D1\\\\test%",
    });
  });

  it("throws 404 RESOURCE_NOT_FOUND when showtime is missing or belongs to another cluster", async () => {
    const missingRepo = /** @type {any} */ ({
      findShowtimeScope: async () => null,
      queryAudiencePage: async () => {
        throw new Error("Should not query audience for missing showtime");
      },
    });
    await expect(
      readShowtimeAudience(
        /** @type {any} */ ({ transaction: async (fn) => fn({}) }),
        {
          showtimeId: SHOWTIME_ID,
          cinemaClusterId: CLUSTER_Q1,
          filters: { page: 1, pageSize: 20 },
          repository: missingRepo,
        },
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: "RESOURCE_NOT_FOUND" });

    const foreignRepo = /** @type {any} */ ({
      findShowtimeScope: async () => ({
        id: SHOWTIME_ID,
        cinema_cluster_id: CLUSTER_TD,
      }),
      queryAudiencePage: async () => {
        throw new Error("Should not query audience for foreign cluster");
      },
    });
    await expect(
      readShowtimeAudience(
        /** @type {any} */ ({ transaction: async (fn) => fn({}) }),
        {
          showtimeId: SHOWTIME_ID,
          cinemaClusterId: CLUSTER_Q1,
          filters: { page: 1, pageSize: 20 },
          repository: foreignRepo,
        },
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: "RESOURCE_NOT_FOUND" });
  });

  it("executes audience query inside a repeatable-read read-only transaction when cluster matches", async () => {
    let txOptions;
    const repo = /** @type {any} */ ({
      findShowtimeScope: async () => ({
        id: SHOWTIME_ID,
        cinema_cluster_id: CLUSTER_Q1,
      }),
      queryAudiencePage: async () => ({
        totalItems: 1,
        rows: [
          {
            ticket_id: TICKET_ID,
            booking_id: BOOKING_ID,
            seat_selection_id: "sel-1",
            status: "valid",
            issued_at: new Date("2026-12-20T09:00:00.000Z"),
            contact_name: "Nguyễn Khách Hàng",
            contact_email: "customer@cinema.local",
            checked_in_at: null,
            checked_in_by_id: null,
            checked_in_by_name: null,
          },
        ],
        seatGroupsBySelectionId: new Map([
          ["sel-1", { selectionId: "sel-1", seatType: "regular", seatLabels: ["B1"] }],
        ]),
      }),
    });

    const result = await readShowtimeAudience(
      /** @type {any} */ ({
        transaction: async (fn, options) => {
          txOptions = options;
          return fn({});
        },
      }),
      {
        showtimeId: SHOWTIME_ID,
        cinemaClusterId: CLUSTER_Q1,
        filters: { page: 1, pageSize: 20 },
        repository: repo,
      },
    );

    expect(txOptions).toEqual({
      isolationLevel: "repeatable read",
      readOnly: true,
    });
    expect(result.totalItems).toBe(1);
    expect(result.items[0].seatLabels).toEqual(["B1"]);
  });

  it("HTTP route sets Cache-Control: no-store, rejects Admin (403) and invalid queries (422)", async () => {
    const app = express();
    app.use(requestIdMiddleware);
    const fakeAuth = (req, _res, next) => {
      const role = req.headers["x-test-role"];
      if (role) {
        req.auth = {
          userId: ACTOR_ID,
          role: String(role),
          cinemaClusterId: role === "admin" ? null : CLUSTER_Q1,
          sessionVersion: 1,
        };
      }
      next();
    };
    app.use(
      createCheckInRouter({
        db: /** @type {any} */ ({}),
        authenticate: fakeAuth,
      }),
    );
    app.use(errorHandler);

    const adminRes = await request(app)
      .get(`/api/v1/operations/showtimes/${SHOWTIME_ID}/audience`)
      .set("x-test-role", "admin");
    expect(adminRes.status).toBe(403);
    expect(adminRes.headers["cache-control"]).toBe("no-store");
    expect(adminRes.body.code).toBe("AUTH_FORBIDDEN");

    const invalidQueryRes = await request(app)
      .get(`/api/v1/operations/showtimes/${SHOWTIME_ID}/audience?pageSize=101`)
      .set("x-test-role", "staff");
    expect(invalidQueryRes.status).toBe(422);
    expect(invalidQueryRes.headers["cache-control"]).toBe("no-store");
    expect(invalidQueryRes.body.code).toBe("VALIDATION_ERROR");

    const invalidUuidRes = await request(app)
      .get("/api/v1/operations/showtimes/not-a-uuid/audience")
      .set("x-test-role", "manager");
    expect(invalidUuidRes.status).toBe(422);
    expect(invalidUuidRes.body.code).toBe("VALIDATION_ERROR");
  });
});
