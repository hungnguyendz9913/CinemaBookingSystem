import { generateKeyPairSync, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audiencePageSchema } from "@cinema-booking-system/shared/schemas";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import {
  DEMO_CLUSTERS,
  seed as seedUsers,
} from "../../src/db/seeds/01_roles_and_demo_users.js";
import { seed as seedCatalog } from "../../src/db/seeds/02_catalog.js";
import {
  DEMO_SHOWTIME_IDS,
  seed as seedVenues,
} from "../../src/db/seeds/03_venue_and_showtimes.js";
import {
  DEMO_CHECKIN_SHOWTIME_IDS,
  seed as seedBookingsAndTickets,
} from "../../src/db/seeds/04_demo_bookings_and_tickets.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

function createTestEnv() {
  return parseEnv({
    ...process.env,
    NODE_ENV: "test",
    CORE_DATABASE_URL:
      process.env.CORE_DATABASE_URL ??
      "postgresql://postgres:postgres@127.0.0.1:5432/core_test",
    APP_ORIGIN: "http://localhost:3000",
    CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
    TRUST_PROXY_HOPS: "1",
    COOKIE_SECURE: "false",
    DEMO_SEED_ENABLED: "true",
    LOG_LEVEL: "silent",
    JWT_ISSUER: "cinema-core",
    JWT_AUDIENCE: "cinema-web",
    JWT_ACCESS_TTL_SECONDS: "900",
    JWT_ACCESS_SECRET: "a".repeat(64),
    REFRESH_TOKEN_PEPPER: "b".repeat(64),
    RATE_LIMIT_HMAC_KEY: "c".repeat(64),
    OUTBOX_ENCRYPTION_KEY: `k1:${"d".repeat(64)}`,
    S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
    NOTIFICATION_SERVICE_URL: "http://notification:4002",
    NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    CLOUDINARY_CLOUD_NAME: "cinema-test",
  });
}

describe("OPS-10 scoped showtime audience list integration", () => {
  /** @type {ReturnType<typeof createDb>} */
  let db;
  /** @type {import("express").Express} */
  let app;
  let staffQ1Token;
  let managerQ1Token;
  let staffTdToken;
  let adminToken;
  let customerToken;

  beforeAll(async () => {
    const config = createTestEnv();
    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();

    const prevDemo = process.env.DEMO_SEED_ENABLED;
    process.env.DEMO_SEED_ENABLED = "true";
    try {
      await seedUsers(db);
      await seedCatalog(db);
      await seedVenues(db);
      await seedBookingsAndTickets(db);
    } finally {
      if (prevDemo === undefined) delete process.env.DEMO_SEED_ENABLED;
      else process.env.DEMO_SEED_ENABLED = prevDemo;
    }

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });

    const users = await db("users")
      .whereIn("email", [
        "staff.q1@cinema.local",
        "manager.q1@cinema.local",
        "staff.td@cinema.local",
        "admin@cinema.local",
        "customer@cinema.local",
      ])
      .select("id", "role_code", "cinema_cluster_id", "session_version");
    const byEmail = Object.fromEntries(users.map((u) => [u.email, u]));

    staffQ1Token = await signAccessToken({ user: byEmail["staff.q1@cinema.local"], config });
    managerQ1Token = await signAccessToken({ user: byEmail["manager.q1@cinema.local"], config });
    staffTdToken = await signAccessToken({ user: byEmail["staff.td@cinema.local"], config });
    adminToken = await signAccessToken({ user: byEmail["admin@cinema.local"], config });
    customerToken = await signAccessToken({ user: byEmail["customer@cinema.local"], config });
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it("returns paginated, privacy-restricted audience list with Couple 1-row projection for Staff and Manager", async () => {
    const showtimeId = DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE;

    for (const token of [staffQ1Token, managerQ1Token]) {
      const res = await request(app)
        .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
        .set("Authorization", `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
      const parsed = audiencePageSchema.parse(res.body);
      expect(parsed.page).toBe(1);
      expect(parsed.pageSize).toBe(20);
      expect(parsed.totalItems).toBeGreaterThanOrEqual(4);

      const coupleItem = parsed.items.find((item) => item.seatType === "couple");
      expect(coupleItem).toBeDefined();
      expect(coupleItem?.seatLabels).toEqual(["D1", "D2"]);

      const rawJson = JSON.stringify(res.body);
      expect(rawJson).not.toContain("tkt_demo_");
      expect(rawJson).not.toContain("customer@cinema.local");
      expect(rawJson).not.toContain("0901000001");
    }
  });

  it("supports status, q search, and pagination bounds without leaking raw contact info", async () => {
    const showtimeId = DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE;

    const cancelledRes = await request(app)
      .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
      .query({ status: "cancelled", page: 1, pageSize: 10 })
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(cancelledRes.status).toBe(200);
    expect(cancelledRes.body.items.length).toBeGreaterThanOrEqual(1);
    expect(cancelledRes.body.items.every((item) => item.status === "cancelled")).toBe(true);

    const searchSeatRes = await request(app)
      .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
      .query({ q: "D2" })
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(searchSeatRes.status).toBe(200);
    expect(searchSeatRes.body.items.some((item) => item.seatLabels.includes("D2"))).toBe(true);

    const emptyRes = await request(app)
      .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
      .query({ q: "ZZZ999" })
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
    });
  });

  it("allows audience inspection outside check-in window (draft, past-cutoff on_sale, started, completed)", async () => {
    const outsideWindowIds = [
      DEMO_SHOWTIME_IDS[3], // draft in Q1
      DEMO_CHECKIN_SHOWTIME_IDS.Q1_PAST_CUTOFF, // past-cutoff on_sale in Q1
      DEMO_SHOWTIME_IDS[5], // started in Q1
      DEMO_SHOWTIME_IDS[12], // completed in Q1
    ];

    for (const showtimeId of outsideWindowIds) {
      const res = await request(app)
        .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
        .set("Authorization", `Bearer ${staffQ1Token}`);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
    }
  });

  it("returns identical 404 for cross-cluster showtimes and missing showtimes", async () => {
    const tdShowtimeId = DEMO_CHECKIN_SHOWTIME_IDS.TD_ON_SALE;
    const missingId = randomUUID();

    const crossClusterRes = await request(app)
      .get(`/api/v1/operations/showtimes/${tdShowtimeId}/audience`)
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(crossClusterRes.status).toBe(404);
    expect(crossClusterRes.body.code).toBe("RESOURCE_NOT_FOUND");

    const missingRes = await request(app)
      .get(`/api/v1/operations/showtimes/${missingId}/audience`)
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.code).toBe("RESOURCE_NOT_FOUND");

    // Cluster 2 Staff can access Cluster 2 showtime
    const ownClusterRes = await request(app)
      .get(`/api/v1/operations/showtimes/${tdShowtimeId}/audience`)
      .set("Authorization", `Bearer ${staffTdToken}`);
    expect(ownClusterRes.status).toBe(200);
    expect(DEMO_CLUSTERS[1].id).not.toBe(DEMO_CLUSTERS[0].id);
  });

  it("blocks Admin (403), Customer (403), Guest (401), and invalid params/queries (422)", async () => {
    const showtimeId = DEMO_CHECKIN_SHOWTIME_IDS.Q1_ON_SALE;

    const guestRes = await request(app).get(
      `/api/v1/operations/showtimes/${showtimeId}/audience`,
    );
    expect(guestRes.status).toBe(401);

    for (const token of [adminToken, customerToken]) {
      const forbiddenRes = await request(app)
        .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
        .set("Authorization", `Bearer ${token}`);
      expect(forbiddenRes.status).toBe(403);
      expect(forbiddenRes.body.code).toBe("AUTH_FORBIDDEN");
    }

    const badUuidRes = await request(app)
      .get("/api/v1/operations/showtimes/not-a-uuid/audience")
      .set("Authorization", `Bearer ${staffQ1Token}`);
    expect(badUuidRes.status).toBe(422);

    const badQueryCases = [
      { pageSize: 101 },
      { page: 0 },
      { status: "expired" },
      { q: "   " },
      { cinemaClusterId: DEMO_CLUSTERS[0].id },
    ];
    for (const query of badQueryCases) {
      const invalidRes = await request(app)
        .get(`/api/v1/operations/showtimes/${showtimeId}/audience`)
        .query(query)
        .set("Authorization", `Bearer ${staffQ1Token}`);
      expect(invalidRes.status).toBe(422);
      expect(invalidRes.body.code).toBe("VALIDATION_ERROR");
    }
  });
});
