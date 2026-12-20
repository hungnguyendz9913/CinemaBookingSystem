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
 */
export async function publishSchedulingRoom(request, headers, clusterId) {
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
        seats: [
          {
            rowLabel: "A",
            seatNumber: 1,
            label: "A1",
            segmentIndex: 0,
            segmentOrder: 0,
            gridX: 0,
            gridY: 0,
            seatType: "regular",
            coupleGroup: null,
          },
        ],
      },
    },
  );
  expect(published.status()).toBe(201);
  return { id, name };
}
