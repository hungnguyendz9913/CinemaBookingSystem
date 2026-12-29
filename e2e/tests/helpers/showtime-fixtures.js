import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { DEMO_PASSWORD } from "./auth-ui.js";

/** @param {import("@playwright/test").APIRequestContext} request @param {string} origin */
export async function adminFixtureHeaders(request, origin) {
  const login = await request.post("/api/v1/auth/login", {
    headers: { Origin: origin },
    data: { email: "admin@cinema.local", password: DEMO_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const { accessToken } = await login.json();
  return { Authorization: `Bearer ${accessToken}` };
}

/**
 * @param {import("@playwright/test").APIRequestContext} request
 * @param {{Authorization: string}} headers
 * @param {string} clusterId
 * @param {number} [seatCount]
 */
export async function publishSchedulingRoom(request, headers, clusterId, seatCount = 1) {
  const name = "Showtime test " + randomUUID().slice(0, 8);
  const created = await request.post(
    `/api/v1/admin/cinema-clusters/${clusterId}/rooms`,
    { headers, data: { name } },
  );
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const published = await request.post(
    `/api/v1/admin/rooms/${id}/seat-map/versions`,
    {
      headers: { ...headers, "Idempotency-Key": randomUUID() },
      data: {
        expectedVersion: null,
        seats: Array.from({ length: seatCount }, (_, index) => ({
          rowLabel: "A",
          seatNumber: index + 1,
          label: `A${index + 1}`,
          segmentIndex: 0,
          segmentOrder: index,
          gridX: index,
          gridY: 0,
          seatType: "regular",
          coupleGroup: null,
        })),
      },
    },
  );
  expect(published.status()).toBe(201);
  return { id, name };
}

/** @param {import("@playwright/test").APIRequestContext} request @param {string} origin @param {number} [seatCount] */
export async function openShowtime(request, origin, seatCount = 1) {
  const headers = await adminFixtureHeaders(request, origin);
  const cluster = await request.post("/api/v1/admin/cinema-clusters", {
    headers, data: { name: `Seats ${randomUUID()}`, location: "Quận 1" },
  });
  expect(cluster.status()).toBe(201);
  const { id: clusterId } = await cluster.json();
  // Other journeys deliberately leave overlapping global tables. Give this cinema a unique winner.
  const pricing = await request.post("/api/v1/admin/price-tables", {
    headers, data: {
      name: "Checkout " + randomUUID(), active: true, priority: 1000,
      criteria: { cinemaClusterId: clusterId, format: "2d", dayType: null, timeSlot: null, validFrom: null, validTo: null },
      regularPriceVnd: 75000, vipPriceVnd: 95000, couplePriceVnd: 150000,
    },
  });
  expect(pricing.status()).toBe(201);
  const room = await publishSchedulingRoom(request, headers, clusterId, seatCount);
  const options = await request.get("/api/v1/operations/showtime-options?type=movie", { headers });
  expect(options.ok()).toBe(true);
  const { items: [movie] } = await options.json();
  const showtime = await request.post("/api/v1/operations/showtimes", { headers,
    data: { movieId: movie.id, roomId: room.id, format: "2d", scheduledStart: new Date(Date.now() + 3_600_000).toISOString() },
  });
  expect(showtime.status()).toBe(201);
  const { id } = await showtime.json();
  const opened = await request.post(`/api/v1/operations/showtimes/${id}/transitions`, {
    headers: { ...headers, "Idempotency-Key": randomUUID() }, data: { action: "open_sales" },
  });
  expect(opened.ok()).toBe(true);
  return `/showtimes/${id}/seats`;
}
