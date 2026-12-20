import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { signAccessToken } from "../../src/services/access-token.js";

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const base = "/api/v1/operations";

describe("Showtime operations reads", () => {
  /** @type {import("knex").Knex} */
  let db;
  /** @type {import("knex").Knex.Transaction} */
  let transaction;
  /** @type {import("express").Express} */
  let app;
  const tokens = new Map();

  beforeAll(async () => {
    db = createDb(process.env.CORE_DATABASE_URL);
    transaction = await db.transaction();
    // Only the columns needed by these reads, from database-design.md §§2.3–2.4.
    // The test transaction shadows catalog tables and rolls all fixtures back.
    await transaction.raw(`
      CREATE TEMP TABLE users (
        id uuid PRIMARY KEY, email text, full_name text, role_code text, cinema_cluster_id uuid,
        email_verified_at timestamptz, session_version integer, is_locked boolean
      );
      CREATE TEMP TABLE cinema_clusters (id uuid PRIMARY KEY, name text, is_active boolean);
      CREATE TEMP TABLE screening_rooms (id uuid PRIMARY KEY, cinema_cluster_id uuid, name text, is_active boolean);
      CREATE TEMP TABLE movies (id uuid PRIMARY KEY, title text, is_active boolean);
      CREATE TEMP TABLE seat_maps (id uuid PRIMARY KEY, screening_room_id uuid);
      CREATE TEMP TABLE seat_map_versions (id uuid PRIMARY KEY, seat_map_id uuid, is_current boolean);
      CREATE TEMP TABLE seats (id uuid PRIMARY KEY, seat_map_version_id uuid, is_active boolean);
      CREATE TEMP TABLE showtimes (
        id uuid PRIMARY KEY, movie_id uuid, screening_room_id uuid,
        scheduled_start timestamptz, scheduled_end timestamptz, format text, status text
      );
    `);
    await transaction("cinema_clusters").insert([
      { id: id(1), name: "Riverside", is_active: true },
      { id: id(2), name: "Downtown", is_active: true },
      { id: id(3), name: "Archived cinema", is_active: false },
    ]);
    await transaction("movies").insert([
      { id: id(4), title: "River", is_active: true },
      { id: id(5), title: "Archived river", is_active: false },
      { id: id(6), title: "100% Weather", is_active: true },
    ]);
    await transaction("screening_rooms").insert([
      { id: id(11), cinema_cluster_id: id(1), name: "Room 1", is_active: true },
      { id: id(12), cinema_cluster_id: id(2), name: "Room 2", is_active: true },
      { id: id(13), cinema_cluster_id: id(1), name: "Unpublished room", is_active: true },
      { id: id(14), cinema_cluster_id: id(1), name: "Archived room", is_active: false },
      { id: id(15), cinema_cluster_id: id(3), name: "Room in archived cinema", is_active: true },
      { id: id(16), cinema_cluster_id: id(1), name: "Room without active seats", is_active: true },
    ]);
    const roomIds = [11, 12, 13, 14, 15, 16];
    await transaction("seat_maps").insert(roomIds.map((n) => ({
      id: id(n + 20), screening_room_id: id(n),
    })));
    await transaction("seat_map_versions").insert(roomIds.map((n) => ({
      id: id(n + 40), seat_map_id: id(n + 20), is_current: n !== 13,
    })));
    await transaction("seats").insert(roomIds.map((n) => ({
      id: id(n + 60), seat_map_version_id: id(n + 40), is_active: n !== 16,
    })));
    /** @type {[number, number, string][]} */
    const showtimes = [
      [102, 11, "2026-12-19T17:00:00Z"],
      [101, 11, "2026-12-19T17:00:00Z"],
      [103, 12, "2026-12-20T12:00:00Z"],
      [104, 11, "2026-12-19T16:59:59Z"],
      [105, 11, "2026-12-20T17:00:00Z"],
    ];
    await transaction("showtimes").insert(showtimes.map(([number, room, start]) => ({
      id: id(number), screening_room_id: id(room), movie_id: id(4),
      scheduled_start: start, scheduled_end: new Date(Date.parse(start) + 3600000),
      format: "2d", status: "on_sale",
    })));

    const config = parseEnv({
      NODE_ENV: "test",
      CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
      APP_ORIGIN: "http://localhost:3000",
      CORS_ALLOWED_ORIGINS: "http://localhost:3000",
      JWT_ACCESS_SECRET: "1".repeat(48),
      REFRESH_TOKEN_PEPPER: "2".repeat(48),
      RATE_LIMIT_HMAC_KEY: "3".repeat(48),
      OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
      S2S_ED25519_PRIVATE_KEY: generateKeyPairSync("ed25519").privateKey
        .export({ type: "pkcs8", format: "der" }).toString("base64"),
      NOTIFICATION_SERVICE_URL: "http://notification:4002",
      NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    });
    const accounts = ["admin", "manager", "staff", "customer"].map((role, index) => ({
      id: id(200 + index), email: `${role}@example.test`, full_name: role, role_code: role,
      cinema_cluster_id: ["manager", "staff"].includes(role) ? id(1) : null,
      email_verified_at: new Date(), session_version: 1, is_locked: false,
    }));
    await transaction("users").insert(accounts);
    for (const user of accounts) {
      tokens.set(user.role_code, await signAccessToken({ config, user }));
    }
    app = createApp({ config, db: transaction, logger: createLogger({ level: "silent" }) });
  });

  afterAll(async () => {
    await transaction?.rollback();
    await db?.destroy();
  });

  function as(role, path) {
    return request(app).get(`${base}/${path}`).set("Authorization", "Bearer " + tokens.get(role));
  }

  it("authenticates both read endpoints and keeps Staff scoped to their cinema", async () => {
    await request(app).get(`${base}/showtimes`).expect(401);
    await request(app).get(`${base}/showtime-options?type=room`).expect(401);
    await as("customer", "showtimes").expect(403);
    const staff = await as("staff", "showtimes").expect(200);
    expect(staff.body.items).toHaveLength(4);
    expect(staff.body.items.every((item) => item.cinema.id === id(1))).toBe(true);
  });

  it("lists a Manager's local business date, with stable pagination by start and ID", async () => {
    const query = "showtimes?dateFrom=2026-12-20&dateTo=2026-12-20&pageSize=1";
    const first = await as("manager", query).expect(200);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.body).toEqual({
      items: [{
        id: id(101), movie: { id: id(4), title: "River" },
        cinema: { id: id(1), name: "Riverside" }, room: { id: id(11), name: "Room 1" },
        scheduledStart: "2026-12-19T17:00:00.000Z",
        scheduledEnd: "2026-12-19T18:00:00.000Z", format: "2d", status: "on_sale",
      }],
      page: 1, pageSize: 1, totalItems: 2,
    });
    const second = await as("manager", `${query}&page=2`).expect(200);
    expect(second.body.items.map((item) => item.id)).toEqual([id(102)]);
  });

  it("allows Admin to filter a foreign cinema while Manager reads remain scoped", async () => {
    const path = `showtimes?cinemaClusterId=${id(2)}&movieId=${id(4)}&status=on_sale`;
    const result = await as("admin", path).expect(200);
    expect(result.body.items.map((item) => item.id)).toEqual([id(103)]);
    const denied = await as("manager", path).expect(403);
    expect(denied.body.code).toBe("AUTH_FORBIDDEN");
    const scoped = await as("manager", `showtimes?roomId=${id(12)}`).expect(200);
    expect(scoped.body).toEqual({ items: [], page: 1, pageSize: 20, totalItems: 0 });
  });

  it.each([
    "dateFrom=2026-02-30",
    "dateFrom=2026-12-21&dateTo=2026-12-20",
    "pageSize=101",
    "page=1&page=2",
    "page=0",
    "sort=title",
    "status=cancelled",
    "movieId=bad-id",
  ])("rejects invalid list query %s", async (query) => {
    const result = await as("admin", `showtimes?${query}`).expect(422);
    expect(result.body.code).toBe("VALIDATION_ERROR");
  });

  it("shows only scoped active rooms with usable current layouts", async () => {
    const result = await as("manager", "showtime-options?type=room").expect(200);
    expect(result.body.items).toEqual([{ id: id(11), label: "Room 1", cinemaClusterId: id(1) }]);
    const admin = await as("admin", `showtime-options?type=room&cinemaClusterId=${id(2)}`).expect(200);
    expect(admin.body.items).toEqual([{ id: id(12), label: "Room 2", cinemaClusterId: id(2) }]);
  });

  it("searches active movies case-insensitively without requiring showtimes", async () => {
    const result = await as("manager", "showtime-options?type=movie&q=%20WEATHER%20").expect(200);
    expect(result.body.items).toEqual([{ id: id(6), label: "100% Weather", cinemaClusterId: null }]);
    const literal = await as("manager", "showtime-options?type=movie&q=%25").expect(200);
    expect(literal.body.items).toEqual(result.body.items);
    const active = await as("manager", "showtime-options?type=movie&q=river").expect(200);
    expect(active.body.items).toEqual([{ id: id(4), label: "River", cinemaClusterId: null }]);
  });

  it("rejects Staff scheduling options and Manager overrides", async () => {
    await as("staff", "showtime-options?type=room").expect(403);
    await as("manager", `showtime-options?type=room&cinemaClusterId=${id(1)}`).expect(403);
    await as("admin", `showtime-options?type=movie&cinemaClusterId=${id(1)}`).expect(422);
  });
});
