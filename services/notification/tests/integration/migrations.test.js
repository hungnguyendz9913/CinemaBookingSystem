import knex from "knex";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createKnexConfig } from "../../knexfile.js";

describe("Notification DB migrations & schema constraints", () => {
  /** @type {import("knex").Knex} */
  let db;

  beforeAll(async () => {
    db = knex(createKnexConfig(process.env.NOTIFICATION_DATABASE_URL));
    await db.migrate.latest();
  });

  afterAll(async () => {
    await db.destroy();
  });

  it("enforces PostgreSQL statement_timeout = 5s on pooled connections", async () => {
    const result = await db.raw("SHOW statement_timeout");
    expect(result.rows[0].statement_timeout).toBe("5s");
  });

  it("creates notification_jobs, delivery_attempts, and notification_inbox_events", async () => {
    const tables = await db("information_schema.tables")
      .select("table_name")
      .where({ table_schema: "public" });
    const names = tables.map((r) => r.table_name);
    expect(names).toEqual(
      expect.arrayContaining([
        "notification_jobs",
        "delivery_attempts",
        "notification_inbox_events",
      ]),
    );
  });

  it("enforces CHECK, UNIQUE, and FK constraints across notification tables", async () => {
    // status='sent' with sent_at NULL -> chk_notification_jobs_sent_at
    await expect(
      db("notification_jobs").insert({
        delivery_id: "44444444-4444-4444-8444-444444444441",
        request_id: "req-1",
        template_type: "email_verification",
        send_before: new Date(Date.now() + 60_000),
        status: "sent",
        sent_at: null,
      }),
    ).rejects.toThrow(/chk_notification_jobs_sent_at/);

    // invalid template_type
    await expect(
      db("notification_jobs").insert({
        delivery_id: "44444444-4444-4444-8444-444444444442",
        request_id: "req-2",
        template_type: "unknown_template",
        send_before: new Date(Date.now() + 60_000),
      }),
    ).rejects.toThrow(/chk_notification_jobs_template_type/);

    // insert valid job then verify unique (notification_job_id, attempt_number) & FK
    const [job] = await db("notification_jobs")
      .insert({
        delivery_id: "44444444-4444-4444-8444-444444444443",
        request_id: "req-3",
        template_type: "email_verification",
        send_before: new Date(Date.now() + 60_000),
      })
      .returning(["id"]);

    await db("delivery_attempts").insert({
      notification_job_id: job.id,
      attempt_number: 1,
      outcome: "accepted",
      smtp_message_id: "<msg-1@cinema.local>",
    });

    await expect(
      db("delivery_attempts").insert({
        notification_job_id: job.id,
        attempt_number: 1,
        outcome: "accepted",
      }),
    ).rejects.toThrow(/uq_delivery_attempts_job_number/);

    await expect(
      db("delivery_attempts").insert({
        notification_job_id: "99999999-9999-4999-8999-999999999999",
        attempt_number: 1,
        outcome: "transient_error",
      }),
    ).rejects.toThrow(/foreign key/);

    // duplicate inbox (sender_service, delivery_id)
    await db("notification_inbox_events").insert({
      sender_service: "core-service",
      delivery_id: "44444444-4444-4444-8444-444444444443",
      payload_digest: "abc123",
    });

    await expect(
      db("notification_inbox_events").insert({
        sender_service: "core-service",
        delivery_id: "44444444-4444-4444-8444-444444444443",
        payload_digest: "abc123",
      }),
    ).rejects.toThrow(/uq_notif_inbox/);
  });
});
