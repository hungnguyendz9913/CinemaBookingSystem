import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../src/db/knex.js";
import { rollBackThrough } from "./helpers/rollback-migrations.js";

describe("check-in migrations", () => {
  const migration = "202612260001_create_check_ins.js";
  /** @type {ReturnType<typeof createDb>} */
  let db;

  beforeAll(async () => {
    db = createDb(process.env.CORE_DATABASE_URL);
    await db.migrate.latest();
  });

  afterAll(async () => db.destroy());

  it("creates check_ins and check_in_replays with unique ticket admission, FK RESTRICT, and digest constraints", async () => {
    expect(await db.schema.hasTable("check_ins")).toBe(true);
    expect(await db.schema.hasTable("check_in_replays")).toBe(true);

    await db.transaction(async (trx) => {
      const [cluster] = await trx("cinema_clusters")
        .insert({ name: "CheckIn Schema Cluster", location: "Q1" })
        .returning("id");
      const [room] = await trx("screening_rooms")
        .insert({ cinema_cluster_id: cluster.id, name: "CheckIn Room" })
        .returning("id");
      const [map] = await trx("seat_maps")
        .insert({ screening_room_id: room.id })
        .returning("id");
      const [version] = await trx("seat_map_versions")
        .insert({ seat_map_id: map.id, version_number: 1, is_current: true })
        .returning("id");
      const [seat] = await trx("seats")
        .insert({
          seat_map_version_id: version.id,
          row_label: "A",
          seat_number: 1,
          seat_label: "A1",
          segment_index: 0,
          segment_order: 0,
          grid_x: 0,
          grid_y: 0,
          seat_type: "regular",
        })
        .returning("id");
      const [genre] = await trx("genres")
        .insert({ name: `CheckIn Genre ${randomUUID().slice(0, 6)}` })
        .returning("id");
      const [movie] = await trx("movies")
        .insert({
          title: "CheckIn Movie",
          description: "CheckIn migration test movie",
          duration_minutes: 120,
          is_active: true,
        })
        .returning("id");
      await trx("movie_genres").insert({ movie_id: movie.id, genre_id: genre.id });

      await trx("roles")
        .insert({ code: "staff", name: "Staff" })
        .onConflict("code")
        .ignore();
      const [staff] = await trx("users")
        .insert({
          email: `checkin.staff.${randomUUID().slice(0, 6)}@cinema.local`,
          full_name: "Staff Test",
          password_hash: "hash",
          role_code: "staff",
          cinema_cluster_id: cluster.id,
          email_verified_at: new Date(),
        })
        .returning("id");

      const start = new Date(Date.now() + 3600_000);
      const end = new Date(start.getTime() + 7200_000);
      const [showtime] = await trx("showtimes")
        .insert({
          movie_id: movie.id,
          screening_room_id: room.id,
          seat_map_version_id: version.id,
          format: "2d",
          scheduled_start: start,
          scheduled_end: end,
          status: "on_sale",
          created_by: staff.id,
        })
        .returning("id");
      const [showtimeSeat] = await trx("showtime_seats")
        .insert({ showtime_id: showtime.id, seat_id: seat.id })
        .returning("id");

      const now = new Date();
      const [booking] = await trx("bookings")
        .insert({
          booking_code: `CHK-${randomUUID().slice(0, 8)}`.toUpperCase(),
          showtime_id: showtime.id,
          user_id: staff.id,
          status: "confirmed",
          is_locked: true,
          locked_at: now,
          confirmed_at: now,
          confirming_payment_id: randomUUID(),
          ticket_total_vnd: 90000,
          concession_total_vnd: 0,
          total_amount_vnd: 90000,
        })
        .returning("id");
      await trx("showtime_seats")
        .where({ id: showtimeSeat.id })
        .update({ status: "booked", confirmed_booking_id: booking.id });
      const [selection] = await trx("seat_selections")
        .insert({
          booking_id: booking.id,
          seat_type: "regular",
          unit_label: "A1",
          unit_price_vnd: 90000,
        })
        .returning("id");
      const [ticket] = await trx("tickets")
        .insert({
          booking_id: booking.id,
          showtime_id: showtime.id,
          seat_selection_id: selection.id,
          qr_token: `tkt_mig_${randomUUID().replace(/-/g, "")}`,
          status: "checked_in",
        })
        .returning("id");

      const [checkIn] = await trx("check_ins")
        .insert({
          ticket_id: ticket.id,
          showtime_id: showtime.id,
          checked_in_by: staff.id,
        })
        .returning("*");
      expect(checkIn).toMatchObject({
        id: expect.any(String),
        ticket_id: ticket.id,
        showtime_id: showtime.id,
        checked_in_by: staff.id,
        checked_in_at: expect.any(Date),
      });

      // uq_check_ins_ticket prevents second admission row for same ticket
      await expect(
        trx.transaction((sp) =>
          sp("check_ins").insert({
            ticket_id: ticket.id,
            showtime_id: showtime.id,
            checked_in_by: staff.id,
          }),
        ),
      ).rejects.toMatchObject({ code: "23505" });

      // ON DELETE RESTRICT prevents deleting referenced ticket or actor
      await expect(
        trx.transaction((sp) => sp("tickets").where({ id: ticket.id }).del()),
      ).rejects.toMatchObject({ code: "23503" });
      await expect(
        trx.transaction((sp) => sp("users").where({ id: staff.id }).del()),
      ).rejects.toMatchObject({ code: "23503" });

      // check_in_replays enforces sha256 hex digest and case-sensitive COLLATE "C" key
      await expect(
        trx.transaction((sp) =>
          sp("check_in_replays").insert({
            showtime_id: showtime.id,
            principal: `staff:${staff.id}`,
            key: "ValidIdempotencyKey_01",
            request_digest: "not-a-sha256-digest",
            response_status: 200,
            response_body: { ticketId: ticket.id },
          }),
        ),
      ).rejects.toMatchObject({ code: "23514" });

      const digest = "a".repeat(64);
      await trx("check_in_replays").insert([
        {
          showtime_id: showtime.id,
          principal: `staff:${staff.id}`,
          key: "CaseKey_000000000001",
          request_digest: digest,
          response_status: 200,
          response_body: { ticketId: ticket.id },
        },
        {
          showtime_id: showtime.id,
          principal: `staff:${staff.id}`,
          key: "casekey_000000000001",
          request_digest: digest,
          response_status: 200,
          response_body: { ticketId: ticket.id },
        },
      ]);

      // Clean up test fixtures so subsequent rollback tests find empty check-in tables
      await trx("check_in_replays").where({ showtime_id: showtime.id }).del();
      await trx("check_ins").where({ ticket_id: ticket.id }).del();
      await trx("tickets").where({ id: ticket.id }).del();
      await trx("seat_selections").where({ id: selection.id }).del();
      await trx("showtime_seats").where({ id: showtimeSeat.id }).del();
      await trx("bookings").where({ id: booking.id }).del();
      await trx("showtimes").where({ id: showtime.id }).del();
      await trx("users").where({ id: staff.id }).del();
      await trx("movie_genres").where({ movie_id: movie.id }).del();
      await trx("movies").where({ id: movie.id }).del();
      await trx("genres").where({ id: genre.id }).del();
      await trx("seats").where({ id: seat.id }).del();
      await trx("seat_map_versions").where({ id: version.id }).del();
      await trx("seat_maps").where({ id: map.id }).del();
      await trx("screening_rooms").where({ id: room.id }).del();
      await trx("cinema_clusters").where({ id: cluster.id }).del();
    });
  });

  it("can roll back and reapply cleanly when empty", async () => {
    await rollBackThrough(db, migration);
    expect(await db.schema.hasTable("check_ins")).toBe(false);
    expect(await db.schema.hasTable("check_in_replays")).toBe(false);
    await db.migrate.latest();
    expect(await db.schema.hasTable("check_ins")).toBe(true);
    expect(await db.schema.hasTable("check_in_replays")).toBe(true);
  });
});
