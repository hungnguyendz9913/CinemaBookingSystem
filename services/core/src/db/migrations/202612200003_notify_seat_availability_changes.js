/** @param {import("knex").Knex} knex */
export async function up(knex) {
  await knex.raw(`
    CREATE FUNCTION notify_seat_availability_change() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_notify('cinema_seat_availability', NEW.id::text);
      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER showtime_seat_availability_changed
      AFTER UPDATE OF seat_version, status ON showtimes
      FOR EACH ROW WHEN (OLD.seat_version IS DISTINCT FROM NEW.seat_version OR OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION notify_seat_availability_change();
  `);
}

/** @param {import("knex").Knex} knex */
export async function down(knex) {
  await knex.raw(`
    DROP TRIGGER showtime_seat_availability_changed ON showtimes;
    DROP FUNCTION notify_seat_availability_change();
  `);
}
