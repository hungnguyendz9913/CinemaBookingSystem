import { expect, it } from "vitest";

import { evaluateResponse, requestPath } from "./response.js";
const query = { movieId: "fixture-movie", date: "2027-01-01", cinemaClusterId: "fixture-cinema", page: 1, pageSize: 20 };
const showtimeId = "fixture-showtime";
const list = {
  page: 1, pageSize: 20, totalItems: 1,
  items: [{
    id: showtimeId, movieId: query.movieId, scheduledStart: "2026-12-31T18:00:00.000Z",
    cinema: { id: query.cinemaClusterId },
  }],
};
const snapshot = { showtime: { id: showtimeId }, seatVersion: "0", units: [{ unitId: "seat-1" }] };

it("uses the public list filters and the seat read without checkout bootstrap", () => {
  expect(requestPath({ endpoint: "showtimes", query })).toBe(
    "/api/v1/showtimes?movieId=fixture-movie&date=2027-01-01&cinemaClusterId=fixture-cinema&page=1&pageSize=20",
  );
  expect(requestPath({ endpoint: "seats" }, showtimeId)).toBe("/api/v1/showtimes/fixture-showtime/seats");
});

it("accepts a filtered list on the cinema-local date and a versioned seat snapshot", () => {
  expect(evaluateResponse({ endpoint: "showtimes", query }, 200, JSON.stringify(list)).valid).toBe(true);
  expect(evaluateResponse({ endpoint: "seats" }, 200, JSON.stringify(snapshot), showtimeId).valid).toBe(true);
});

it.each([
  { ...list, items: [] },
  { ...list, page: 2 },
  { ...list, items: [{ ...list.items[0], movieId: "other" }] },
  { ...list, items: [{ ...list.items[0], cinema: { id: "other" } }] },
  { ...list, items: [{ ...list.items[0], scheduledStart: "2026-12-31T16:59:00.000Z" }] },
  "<html>Error</html>",
])("rejects invalid or mismatched public list data", (body) => {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  expect(evaluateResponse({ endpoint: "showtimes", query }, 200, raw)).toEqual({
    valid: false, httpFailed: false, contentFailed: true, rateLimited: false,
  });
});

it.each([
  { ...snapshot, units: [] },
  { ...snapshot, units: [null] },
  { ...snapshot, showtime: { id: "other-showtime" } },
  { ...snapshot, seatVersion: null },
])("rejects invalid or mismatched seat status data", (body) => {
  expect(evaluateResponse({ endpoint: "seats" }, 200, JSON.stringify(body), showtimeId)).toEqual({
    valid: false, httpFailed: false, contentFailed: true, rateLimited: false,
  });
});

it.each([0, 404, 429, 500])("records status %i as an HTTP failure regardless of body", (status) => {
  expect(evaluateResponse({ endpoint: "seats" }, status, '{"units":[]}', showtimeId)).toEqual({
    valid: false, httpFailed: true, contentFailed: false, rateLimited: status === 429,
  });
});
