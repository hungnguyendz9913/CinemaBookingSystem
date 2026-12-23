import knex from "knex";
import { createKnexConfig } from "../../knexfile.js";

/**
 * Create a Knex 3 connection pool for payment_db with 5000ms statement_timeout.
 * @param {string} connectionString
 */
export function createDb(connectionString) {
  return knex(createKnexConfig(connectionString));
}

/**
 * Check that the Payment schema is present before advertising readiness.
 * @param {import("knex").Knex} db
 * @returns {Promise<boolean>}
 */
export async function checkDbHealth(db) {
  try {
    const {
      rows: [result],
    } = await db.raw(`
      SELECT to_regclass('payments') IS NOT NULL
        AND to_regclass('payment_inbox_events') IS NOT NULL
        AND to_regclass('payment_outbox_events') IS NOT NULL AS ready
    `);
    return result.ready === true;
  } catch {
    return false;
  }
}
