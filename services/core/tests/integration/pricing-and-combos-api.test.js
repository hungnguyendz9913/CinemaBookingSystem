import { generateKeyPairSync } from "node:crypto";
import request from "supertest";
import { vi, afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { createPricingService } from "../../src/services/pricing-service.js";
import { createPriceTableRepository } from "../../src/repositories/price-table-repository.js";
import { createConcessionComboRepository } from "../../src/repositories/concession-combo-repository.js";
import { createApp } from "../../src/app.js";
import { parseEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/config/logger.js";
import { createDb } from "../../src/db/knex.js";
import { DEMO_CLUSTERS, seed as seedAuth } from "../../src/db/seeds/01_roles_and_demo_users.js";
import { seed as seedPricing } from "../../src/db/seeds/03_pricing_and_combos.js";
import { signAccessToken } from "../../src/services/access-token.js";

const { privateKey } = generateKeyPairSync("ed25519");
const TEST_ED25519_PRIVATE_KEY = privateKey
  .export({ type: "pkcs8", format: "der" })
  .toString("base64");

const CLUSTER_Q1 = DEMO_CLUSTERS[0].id;
const MISSING_UUID = "99999999-9999-4999-8999-999999999999";
const PREVIEW_SHOWTIME_SUNDAY_EVENING = "55555555-5555-4555-8555-555555555551";
const PREVIEW_SHOWTIME_HOLIDAY = "55555555-5555-4555-8555-555555555552";

describe("Core Admin Pricing & Concession Combo APIs (ADM-17..ADM-24)", () => {
  /** @type {import("knex").Knex} */
  let db;
  let config;
  let app;
  let adminToken;
  let customerToken;
  let staffToken;
  let managerToken;

  /** @type {string | null} */
  let createdRoomId = null;
  /** @type {string | null} */
  let createdSeatMapId = null;
  /** @type {string | null} */
  let createdMovieId = null;

  beforeAll(async () => {
    config = parseEnv({
      ...process.env,
      NODE_ENV: "test",
      CORE_DATABASE_URL: process.env.CORE_DATABASE_URL,
      APP_ORIGIN: "http://localhost:3000",
      CORS_ALLOWED_ORIGINS: "http://localhost:3000,http://web:3000",
      TRUST_PROXY_HOPS: "1",
      COOKIE_SECURE: "false",
      DEMO_SEED_ENABLED: "true",
      LOG_LEVEL: "silent",
      JWT_ISSUER: "cinema-core",
      JWT_AUDIENCE: "cinema-web",
      JWT_ACCESS_TTL_SECONDS: "900",
      JWT_ACCESS_SECRET: "1".repeat(48),
      REFRESH_TOKEN_PEPPER: "2".repeat(48),
      RATE_LIMIT_HMAC_KEY: "3".repeat(48),
      OUTBOX_ENCRYPTION_KEY: `k1:${"ab".repeat(32)}`,
      S2S_ED25519_PRIVATE_KEY: TEST_ED25519_PRIVATE_KEY,
      NOTIFICATION_SERVICE_URL: "http://notification:4002",
      NOTIFICATION_S2S_API_KEY: "4".repeat(32),
    });

    db = createDb(config.CORE_DATABASE_URL);
    await db.migrate.latest();
    process.env.DEMO_SEED_ENABLED = "true";
    await seedAuth(db);
    await seedPricing(db);

    const [admin, customer, staff, manager] = await Promise.all([
      db("users").where({ email: "admin@cinema.local" }).first(),
      db("users").where({ email: "customer@cinema.local" }).first(),
      db("users").where({ email: "staff.q1@cinema.local" }).first(),
      db("users").where({ email: "manager.q1@cinema.local" }).first(),
    ]);

    const sign = async (user) =>
      signAccessToken({
        user: {
          id: user.id,
          role: user.role_code,
          cinemaClusterId: user.cinema_cluster_id,
          sessionVersion: user.session_version,
        },
        config,
      });

    [adminToken, customerToken, staffToken, managerToken] = await Promise.all([
      sign(admin),
      sign(customer),
      sign(staff),
      sign(manager),
    ]);

    // Insert real PostgreSQL venue/movie/showtime rows so ADM-17 previewShowtimeId
    // executes the live showtimes JOIN screening_rooms query (no stubShowtimes).
    const [room] = await db("screening_rooms")
      .insert({
        cinema_cluster_id: CLUSTER_Q1,
        name: `Pricing Preview Room ${Date.now()}`,
        is_active: true,
      })
      .returning(["id"]);
    createdRoomId = room.id;

    const [seatMap] = await db("seat_maps")
      .insert({ screening_room_id: room.id })
      .returning(["id"]);
    createdSeatMapId = seatMap.id;

    const [seatMapVersion] = await db("seat_map_versions")
      .insert({
        seat_map_id: seatMap.id,
        version_number: 1,
        is_current: true,
        created_by: admin.id,
      })
      .returning(["id"]);

    const [movie] = await db("movies")
      .insert({
        title: `Pricing Preview Movie ${Date.now()}`,
        description: "Movie fixture for PostgreSQL ADM-17 previewShowtimeId integration test",
        duration_minutes: 120,
      })
      .returning(["id"]);
    createdMovieId = movie.id;

    await db("showtimes")
      .insert([
        {
          id: PREVIEW_SHOWTIME_SUNDAY_EVENING,
          movie_id: movie.id,
          screening_room_id: room.id,
          seat_map_version_id: seatMapVersion.id,
          format: "2d",
          scheduled_start: new Date("2026-12-20T12:00:00Z"), // Sunday 19:00 Asia/Ho_Chi_Minh
          scheduled_end: new Date("2026-12-20T14:00:00Z"),
          status: "on_sale",
          created_by: admin.id,
        },
        {
          id: PREVIEW_SHOWTIME_HOLIDAY,
          movie_id: movie.id,
          screening_room_id: room.id,
          seat_map_version_id: seatMapVersion.id,
          format: "imax",
          scheduled_start: new Date("2026-09-02T12:00:00Z"), // 2/9 holiday 19:00 Asia/Ho_Chi_Minh
          scheduled_end: new Date("2026-09-02T14:00:00Z"),
          status: "on_sale",
          created_by: admin.id,
        },
      ])
      .onConflict("id")
      .merge([
        "movie_id",
        "screening_room_id",
        "seat_map_version_id",
        "format",
        "scheduled_start",
        "scheduled_end",
        "status",
      ]);

    app = createApp({
      config,
      db,
      logger: createLogger({ level: "silent" }),
    });
  });

  beforeEach(async () => {
    await db("price_tables").del();
    await db("concession_combos").del();
    await db("holiday_dates").del();
    await db("holiday_dates").insert({
      holiday_date: "2026-09-02",
      name: "Quốc Khánh 2/9",
      is_active: true,
    });
  });

  afterAll(async () => {
    try {
      await db("showtimes")
        .whereIn("id", [
          PREVIEW_SHOWTIME_SUNDAY_EVENING,
          PREVIEW_SHOWTIME_HOLIDAY,
        ])
        .del();
      if (createdSeatMapId) {
        await db("seat_map_versions")
          .where({ seat_map_id: createdSeatMapId })
          .del();
        await db("seat_maps").where({ id: createdSeatMapId }).del();
      }
      if (createdRoomId) {
        await db("screening_rooms").where({ id: createdRoomId }).del();
      }
      if (createdMovieId) {
        await db("movies").where({ id: createdMovieId }).del();
      }
    } finally {
      await db.destroy();
    }
  });

  it("enforces Admin-only authorization across ADM-17..ADM-24 (401 unauthenticated, 403 Customer/Staff/Manager)", async () => {
    const endpoints = [
      ["get", "/api/v1/admin/price-tables"],
      ["post", "/api/v1/admin/price-tables"],
      ["get", `/api/v1/admin/price-tables/${MISSING_UUID}`],
      ["patch", `/api/v1/admin/price-tables/${MISSING_UUID}`],
      ["get", "/api/v1/admin/concession-combos"],
      ["post", "/api/v1/admin/concession-combos"],
      ["get", `/api/v1/admin/concession-combos/${MISSING_UUID}`],
      ["patch", `/api/v1/admin/concession-combos/${MISSING_UUID}`],
    ];

    for (const [method, path] of endpoints) {
      const unauth = await request(app)[method](path);
      expect(unauth.status).toBe(401);
      expect(unauth.body.code).toBe(ERROR_CODES.AUTH_UNAUTHORIZED);

      for (const token of [customerToken, staffToken, managerToken]) {
        const client = request(app);
        let req = client[method](path).set("Authorization", `Bearer ${token}`);
        if (method === "post" || method === "patch") {
          req = req.set("Content-Type", "application/json").send({});
        }
        const forbidden = await req;
        expect(forbidden.status).toBe(403);
        expect(forbidden.body.code).toBe(ERROR_CODES.AUTH_FORBIDDEN);
      }
    }
  });


  describe("Pricing consistency (#57)", () => {
    const payload = {
      name: "Warning failure",
      criteria: {
        cinemaClusterId: null,
        format: null,
        dayType: null,
        timeSlot: null,
        validFrom: null,
        validTo: null,
      },
      priority: 7,
      regularPriceVnd: 90000,
      vipPriceVnd: 120000,
      couplePriceVnd: 170000,
      active: true,
    };
    function pricing() {
      return createPricingService({
        priceTableRepository: createPriceTableRepository(db),
      });
    }

    it.each(["create", "update"])(
      "R3 observes the first overlapping write during concurrent %s",
      async (kind) => {
        const service = pricing();
        const disabled =
          kind === "update"
            ? await service.createPriceTable({ ...payload, active: false })
            : null;
        const client = Object.getPrototypeOf(db.client);
        const query = client.query;
        let entered = 0;
        const spy = vi
          .spyOn(client, "query")
          .mockImplementation(async function (connection, statement) {
            const result = await query.call(this, connection, statement);
            if (
              /^select .*from "price_tables" where "is_active"/i.test(
                /** @type {{sql:string}} */ (statement).sql,
              ) &&
              ++entered === 1
            ) {
              // Hold the first transaction open until its peer has read or is blocked by it.
              const end = Date.now() + 3000;
              while (entered === 1) {
                const { rows } = await db.raw(
                  "select 1 from pg_stat_activity where ? = any(pg_blocking_pids(pid))",
                  [/** @type {{processID:number}} */ (connection).processID],
                );
                if (rows.length) break;
                if (Date.now() > end)
                  throw Error("Peer did not reach the concurrency barrier");
              }
            }
            return result;
          });
        try {
          const [a, b] = await Promise.all([
            service.createPriceTable({ ...payload, name: "A" }),
            disabled
              ? service.updatePriceTable(disabled.id, { active: true })
              : service.createPriceTable({ ...payload, name: "B" }),
          ]);
          expect(
            [a.conflictingTableIds, b.conflictingTableIds].flat(),
          ).toHaveLength(1);
          const preview = await service.listPriceTables({
            page: 1,
            pageSize: 20,
            previewShowtimeId: PREVIEW_SHOWTIME_SUNDAY_EVENING,
          });
          expect(preview.resolution.status).toBe("ambiguous");
        } finally {
          spy.mockRestore();
        }
      },
    );

    it("R4 keeps the preview and displayed amounts in one snapshot", async () => {
      const service = pricing();
      const table = await service.createPriceTable(payload);
      const client = Object.getPrototypeOf(db.client);
      const query = client.query;
      // Hold the rules read until the page SELECT has completed and a peer has committed.
      let releasePage;
      const pageRead = new Promise((resolve) => { releasePage = resolve; });
      let changed = false;
      const spy = vi
        .spyOn(client, "query")
        .mockImplementation(async function (connection, statement) {
          if (
            !changed &&
            /^select .*from "price_tables" where "is_active"/i.test(
              /** @type {{sql:string}} */ (statement).sql,
            )
          ) {
            await pageRead;
            changed = true;
            await db("price_tables")
              .where({ id: table.id })
              .update({ is_active: false, regular_price_vnd: 99000 });
          }
          const result = await query.call(this, connection, statement);
          const sql = /** @type {{sql:string}} */ (statement).sql;
          if (/^select .*from "price_tables" order by/i.test(sql)) releasePage();
          return result;
        });
      try {
        const result = await service.listPriceTables({
          page: 1,
          pageSize: 20,
          previewShowtimeId: PREVIEW_SHOWTIME_SUNDAY_EVENING,
        });
        expect(changed).toBe(true);
        expect(result.items[0].regularPriceVnd).toBe(90000);
        expect(result.resolution.tableIds).toEqual([table.id]);
      } finally {
        spy.mockRestore();
      }
    });

    it("R4 executes ADM-17 snapshot reads sequentially without overlapping queries on one pg client", async () => {
      await pricing().createPriceTable(payload);
      const client = Object.getPrototypeOf(db.client);
      const query = client.query;
      const inFlightByConn = new Map();
      let maxPerConnection = 0;
      const spy = vi
        .spyOn(client, "query")
        .mockImplementation(async function (connection, statement) {
          const next = (inFlightByConn.get(connection) ?? 0) + 1;
          inFlightByConn.set(connection, next);
          maxPerConnection = Math.max(maxPerConnection, next);
          try {
            return await query.call(this, connection, statement);
          } finally {
            inFlightByConn.set(
              connection,
              (inFlightByConn.get(connection) ?? 1) - 1,
            );
          }
        });
      try {
        await pricing().listPriceTables({
          page: 1,
          pageSize: 20,
          previewShowtimeId: PREVIEW_SHOWTIME_SUNDAY_EVENING,
        });
      } finally {
        spy.mockRestore();
      }
      expect(maxPerConnection).toBe(1);
    });
  });

  it("ADM-18/20 rolls back when the warning query fails and allows one clean retry", async () => {
    const payload = {
      name: "Warning failure",
      criteria: {
        cinemaClusterId: null,
        format: null,
        dayType: null,
        timeSlot: null,
        validFrom: null,
        validTo: null,
      },
      priority: 7,
      regularPriceVnd: 90000,
      vipPriceVnd: 120000,
      couplePriceVnd: 170000,
      active: true,
    };
    const create = () =>
      request(app)
        .post("/api/v1/admin/price-tables")
        .set("Authorization", `Bearer ${adminToken}`)
        .send(payload);
    const failWarning = async (operation) => {
      const client = Object.getPrototypeOf(db.client);
      const query = client.query;
      let failed = false;
      const spy = vi
        .spyOn(client, "query")
        .mockImplementation(function (connection, statement) {
          if (
            /^select .*from "price_tables" where "is_active"/i.test(
              /** @type {{ sql: string }} */ (statement).sql,
            )
          ) {
            failed = true;
            return Promise.reject(new Error("Injected warning read failure"));
          }
          return query.call(this, connection, statement);
        });
      try {
        await operation.expect(500);
        expect(failed).toBe(true);
      } finally {
        spy.mockRestore();
      }
    };
    await failWarning(create());
    expect(await db("price_tables")).toHaveLength(0);
    const { body } = await create().expect(201);
    expect(await db("price_tables")).toHaveLength(1);
    await failWarning(
      request(app)
        .patch(`/api/v1/admin/price-tables/${body.id}`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ priority: 8 }),
    );
    expect(await db("price_tables").first()).toMatchObject({
      id: body.id,
      priority: 7,
    });
  });

  it("enforces optional seat pricing references and rolls back only pricing before upgrade", async () => {
    const [booking] = await db("bookings")
      .insert({
        booking_code: "pricingfk54",
        showtime_id: PREVIEW_SHOWTIME_HOLIDAY,
        user_id: (
          await db("users").where({ email: "admin@cinema.local" }).first()
        ).id,
      })
      .returning("id");
    const selection = {
      booking_id: booking.id,
      seat_type: "regular",
      unit_label: "A1",
    };
    const fk = {
      code: "23503",
      constraint: "seat_selections_price_table_id_foreign",
    };
    try {
      await db("seat_selections").insert({
        ...selection,
        price_table_id: null,
      });
      await expect(
        db("seat_selections").insert({
          ...selection,
          unit_label: "A2",
          price_table_id: MISSING_UUID,
        }),
      ).rejects.toMatchObject(fk);
      const [price] = await db("price_tables")
        .insert({
          name: "FK",
          regular_price_vnd: 1,
          vip_price_vnd: 2,
          couple_price_vnd: 3,
        })
        .returning("id");
      await db("seat_selections")
        .where(selection)
        .update({ price_table_id: price.id, unit_price_vnd: 90000 });
      await expect(db("price_tables").where(price).del()).rejects.toMatchObject(
        fk,
      );
      const migration = "202612190007_create_pricing_and_combos.js";
      await expect(db.migrate.down({ name: migration })).rejects.toMatchObject({
        code: "23503",
        message: expect.stringContaining(
          "seat selections still reference price tables",
        ),
      });
      expect(
        await db("seat_selections").where(selection).first(),
      ).toMatchObject({
        price_table_id: price.id,
        unit_price_vnd: 90000,
      });
      expect(await db("price_tables").where(price)).toHaveLength(1);
      await expect(db("price_tables").where(price).del()).rejects.toMatchObject(
        fk,
      );
      await db("seat_selections")
        .where(selection)
        .update({ price_table_id: null });
      const [completed] = await db.migrate.list();
      const applied = completed.map(({ name }) => name);
      const bookingIndex = applied.indexOf(
        "202612190005_create_showtime_booking_tables.js",
      );
      const replays = applied.indexOf(
        "202612190006_create_showtime_transition_replays.js",
      );
      expect(bookingIndex).toBeGreaterThanOrEqual(0);
      expect(replays).toBeGreaterThan(bookingIndex);
      expect(applied.indexOf(migration)).toBeGreaterThan(replays);
      await db.migrate.down({ name: "202612210001_checkout.js" });
      expect(await db.schema.hasTable("concession_selections")).toBe(false);
      await db.migrate.down({ name: migration });
      expect(await db.schema.hasTable("price_tables")).toBe(false);
      expect(
        await db("seat_selections").where(selection).first(),
      ).toMatchObject({
        price_table_id: null,
        unit_price_vnd: 90000,
      });
      await db.migrate.latest();
      expect(await db.schema.hasTable("concession_selections")).toBe(true);
      await expect(
        db("seat_selections")
          .where(selection)
          .update({ price_table_id: MISSING_UUID }),
      ).rejects.toMatchObject(fk);
    } finally {
      await db("seat_selections").where({ booking_id: booking.id }).del();
      await db.migrate.latest();
      await db("bookings").where(booking).del();
    }
  });
  it("ADM-17..ADM-20: creates, retrieves, detects conflicts, resolves via PATCH priority, filters, and previews resolution", async () => {
    // 1. Empty list + previewShowtimeId -> no_match
    const emptyPreview = await request(app)
      .get(
        `/api/v1/admin/price-tables?previewShowtimeId=${PREVIEW_SHOWTIME_SUNDAY_EVENING}`,
      )
      .set("Authorization", `Bearer ${adminToken}`);
    expect(emptyPreview.status).toBe(200);
    expect(emptyPreview.headers["cache-control"]).toBe("no-store");
    expect(emptyPreview.body).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      totalItems: 0,
      resolution: { status: "no_match", tableIds: [] },
    });

    // 2. ADM-18 create first active table
    const createA = await request(app)
      .post("/api/v1/admin/price-tables")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Weekend evenings",
        criteria: {
          cinemaClusterId: null,
          format: null,
          dayType: "weekend",
          timeSlot: "evening",
          validFrom: null,
          validTo: null,
        },
        priority: 10,
        regularPriceVnd: 90000,
        vipPriceVnd: 120000,
        couplePriceVnd: 170000,
        active: true,
      });
    expect(createA.status).toBe(201);
    expect(createA.headers["cache-control"]).toBe("no-store");
    expect(createA.body.conflictingTableIds).toEqual([]);
    const tableAId = createA.body.id;

    // 3. ADM-19 get by ID
    const getA = await request(app)
      .get(`/api/v1/admin/price-tables/${tableAId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(getA.status).toBe(200);
    expect(getA.body.id).toBe(tableAId);
    expect(getA.body.regularPriceVnd).toBe(90000);
    expect(Object.keys(getA.body).sort()).toEqual([
      "active",
      "conflictingTableIds",
      "couplePriceVnd",
      "criteria",
      "id",
      "name",
      "priority",
      "regularPriceVnd",
      "vipPriceVnd",
    ]);

    // 4. ADM-17 preview resolves uniquely to tableA
    const resolvedPreview = await request(app)
      .get(
        `/api/v1/admin/price-tables?active=true&dayType=weekend&previewShowtimeId=${PREVIEW_SHOWTIME_SUNDAY_EVENING}`,
      )
      .set("Authorization", `Bearer ${adminToken}`);
    expect(resolvedPreview.status).toBe(200);
    expect(resolvedPreview.body.resolution).toEqual({
      status: "resolved",
      tableIds: [tableAId],
    });

    // 5. ADM-18 create overlapping equal-priority table -> 201 with warning & preview ambiguous
    const createB = await request(app)
      .post("/api/v1/admin/price-tables")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Cluster Q1 2D Special",
        criteria: {
          cinemaClusterId: CLUSTER_Q1,
          format: "2d",
          dayType: null,
          timeSlot: "evening",
          validFrom: "2026-12-01",
          validTo: "2026-12-31",
        },
        priority: 10,
        regularPriceVnd: 85000,
        vipPriceVnd: 115000,
        couplePriceVnd: 165000,
        active: true,
      });
    expect(createB.status).toBe(201);
    expect(createB.body.conflictingTableIds).toEqual([tableAId]);
    const tableBId = createB.body.id;

    const ambiguousPreview = await request(app)
      .get(
        `/api/v1/admin/price-tables?q=Weekend&previewShowtimeId=${PREVIEW_SHOWTIME_SUNDAY_EVENING}`,
      )
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ambiguousPreview.status).toBe(200);
    expect(ambiguousPreview.body.items).toHaveLength(1);
    expect(ambiguousPreview.body.items[0].conflictingTableIds).toEqual([tableBId]);
    // Resolution evaluates ALL active tables independently of q filter!
    expect(ambiguousPreview.body.resolution).toEqual({
      status: "ambiguous",
      tableIds: [tableBId, tableAId], // Cluster Q1 2D Special < Weekend evenings alphabetically
    });

    // 6. ADM-20 bump priority -> resolves overlap and preview becomes resolved
    const patchB = await request(app)
      .patch(`/api/v1/admin/price-tables/${tableBId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ priority: 20 });
    expect(patchB.status).toBe(200);
    expect(patchB.body.priority).toBe(20);
    expect(patchB.body.conflictingTableIds).toEqual([]);

    const sortedList = await request(app)
      .get(
        `/api/v1/admin/price-tables?previewShowtimeId=${PREVIEW_SHOWTIME_SUNDAY_EVENING}`,
      )
      .set("Authorization", `Bearer ${adminToken}`);
    expect(sortedList.status).toBe(200);
    expect(sortedList.body.items.map((item) => item.id)).toEqual([
      tableBId,
      tableAId,
    ]);
    expect(sortedList.body.resolution).toEqual({
      status: "resolved",
      tableIds: [tableBId],
    });
  });

  it("ADM-17..ADM-20: handles validation errors, SQL-safe q search, missing records, and holiday precedence", async () => {
    // Missing preview showtime -> 404
    const missingShowtime = await request(app)
      .get(`/api/v1/admin/price-tables?previewShowtimeId=${MISSING_UUID}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(missingShowtime.status).toBe(404);
    expect(missingShowtime.body.code).toBe(ERROR_CODES.RESOURCE_NOT_FOUND);

    // Unsupported sort filter -> 422
    const unsupportedSort = await request(app)
      .get("/api/v1/admin/price-tables?sort=name")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(unsupportedSort.status).toBe(422);
    expect(unsupportedSort.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Invalid Content-Type -> 400
    const badContentType = await request(app)
      .post("/api/v1/admin/price-tables")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Content-Type", "text/plain")
      .send("plain");
    expect(badContentType.status).toBe(400);
    expect(badContentType.body.code).toBe(ERROR_CODES.BAD_REQUEST);

    // Unknown cinemaClusterId -> 422
    const badCluster = await request(app)
      .post("/api/v1/admin/price-tables")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Bad cluster",
        criteria: {
          cinemaClusterId: MISSING_UUID,
          format: null,
          dayType: null,
          timeSlot: null,
          validFrom: null,
          validTo: null,
        },
        priority: 0,
        regularPriceVnd: 80000,
        vipPriceVnd: 100000,
        couplePriceVnd: 180000,
        active: true,
      });
    expect(badCluster.status).toBe(422);
    expect(badCluster.body.code).toBe(ERROR_CODES.VALIDATION_ERROR);

    // Empty PATCH -> 422
    const emptyPatch = await request(app)
      .patch(`/api/v1/admin/price-tables/${MISSING_UUID}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(emptyPatch.status).toBe(422);

    // Missing table -> 404
    const missingTable = await request(app)
      .get(`/api/v1/admin/price-tables/${MISSING_UUID}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(missingTable.status).toBe(404);

    // SQL injection payload in q search must safely return empty page
    const sqli = await request(app)
      .get("/api/v1/admin/price-tables")
      .query({ q: "' OR 1=1 -- %" })
      .set("Authorization", `Bearer ${adminToken}`);
    expect(sqli.status).toBe(200);
    expect(sqli.body.items).toEqual([]);

    // Holiday precedence on 2026-09-02
    const holidayTable = await request(app)
      .post("/api/v1/admin/price-tables")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Holiday IMAX",
        criteria: {
          cinemaClusterId: null,
          format: "imax",
          dayType: "holiday",
          timeSlot: null,
          validFrom: null,
          validTo: null,
        },
        priority: 50,
        regularPriceVnd: 150000,
        vipPriceVnd: 180000,
        couplePriceVnd: 340000,
        active: true,
      });
    expect(holidayTable.status).toBe(201);

    const holidayPreview = await request(app)
      .get(
        `/api/v1/admin/price-tables?previewShowtimeId=${PREVIEW_SHOWTIME_HOLIDAY}`,
      )
      .set("Authorization", `Bearer ${adminToken}`);
    expect(holidayPreview.status).toBe(200);
    expect(holidayPreview.body.resolution).toEqual({
      status: "resolved",
      tableIds: [holidayTable.body.id],
    });
  });

  it("BKG-05 resolves UUID case through PostgreSQL and rejects repeated combo selections", async () => {
    const comboId = "abcdefab-1111-4111-8111-111111111111";
    await db("price_tables").insert({
      name: "Quote",
      regular_price_vnd: 75000,
      vip_price_vnd: 100000,
      couple_price_vnd: 190000,
    });
    await db("concession_combos").insert({
      id: comboId,
      name: "Solo",
      unit_price_vnd: 65000,
    });
    const service = createPricingService({
      priceTableRepository: createPriceTableRepository(db),
      concessionComboRepository: createConcessionComboRepository(db),
    });
    const input = {
      showtimeId: PREVIEW_SHOWTIME_SUNDAY_EVENING,
      seats: [],
      concessionRequests: [{ comboId: comboId.toUpperCase(), quantity: 2 }],
    };
    const result = await service.quoteBookingPricing(input);
    expect(result.concessions).toMatchObject([
      { comboId, quantity: 2, subtotalVnd: 130000 },
    ]);
    expect(result.totalVnd).toBe(130000);
    await expect(
      service.quoteBookingPricing({
        ...input,
        concessionRequests: [{ comboId: "not-a-uuid", quantity: 1 }],
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
    await expect(
      service.quoteBookingPricing({
        ...input,
        concessionRequests: [
          ...input.concessionRequests,
          { comboId, quantity: 0 },
        ],
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: ERROR_CODES.VALIDATION_ERROR,
    });
    await db("concession_combos")
      .where({ id: comboId })
      .update({ is_active: false });
    await expect(service.quoteBookingPricing(input)).rejects.toMatchObject({
      statusCode: 409,
      code: ERROR_CODES.COMBO_UNAVAILABLE,
    });
    const removed = await service.quoteBookingPricing({
      ...input,
      concessionRequests: [{ comboId, quantity: 0 }],
    });
    expect(removed.concessions).toEqual([]);
    expect(removed.totalVnd).toBe(0);
    expect(result.concessions[0].unitPriceVnd).toBe(65000);
  });

  it("ADM-21..ADM-24: creates, lists, filters, updates, clears description, archives, and restores concession combos", async () => {
    // 1. ADM-22 create combo without description
    const createRes = await request(app)
      .post("/api/v1/admin/concession-combos")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Popcorn", unitPriceVnd: 50000 });
    expect(createRes.status).toBe(201);
    expect(createRes.headers["cache-control"]).toBe("no-store");
    expect(createRes.body).toEqual({
      id: expect.any(String),
      name: "Popcorn",
      description: null,
      unitPriceVnd: 50000,
      status: "active",
    });
    const comboId = createRes.body.id;

    // 2. ADM-23 get combo
    const getRes = await request(app)
      .get(`/api/v1/admin/concession-combos/${comboId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.id).toBe(comboId);

    // 3. ADM-24 update description + price, then archive, then clear description & restore
    const updateRes = await request(app)
      .patch(`/api/v1/admin/concession-combos/${comboId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        description: "1 Bắp lớn + 1 Nước",
        unitPriceVnd: 65000,
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.description).toBe("1 Bắp lớn + 1 Nước");
    expect(updateRes.body.unitPriceVnd).toBe(65000);

    const archiveRes = await request(app)
      .patch(`/api/v1/admin/concession-combos/${comboId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "archived" });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.status).toBe("archived");

    // 4. ADM-21 filter archived vs active vs all
    const archivedList = await request(app)
      .get("/api/v1/admin/concession-combos?status=archived")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(archivedList.status).toBe(200);
    expect(archivedList.body.totalItems).toBe(1);
    expect(archivedList.body.items[0].id).toBe(comboId);

    const activeList = await request(app)
      .get("/api/v1/admin/concession-combos?status=active")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(activeList.status).toBe(200);
    expect(activeList.body.totalItems).toBe(0);

    // Restore and clear description to null
    const restoreRes = await request(app)
      .patch(`/api/v1/admin/concession-combos/${comboId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "active", description: null });
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.status).toBe("active");
    expect(restoreRes.body.description).toBeNull();

    // Error paths: invalid price, empty PATCH, missing ID
    const badPrice = await request(app)
      .post("/api/v1/admin/concession-combos")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Negative", unitPriceVnd: -10 });
    expect(badPrice.status).toBe(422);

    const emptyPatch = await request(app)
      .patch(`/api/v1/admin/concession-combos/${comboId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(emptyPatch.status).toBe(422);

    const missingCombo = await request(app)
      .get(`/api/v1/admin/concession-combos/${MISSING_UUID}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(missingCombo.status).toBe(404);
  });
});
