import knex from "knex";
import { createKnexConfig } from "../../knexfile.js";

/**
 * Create a Knex 3 connection pool for notification_db with 5000ms statement_timeout.
 * @param {string} connectionString
 */
export function createDb(connectionString) {
  return knex(createKnexConfig(connectionString));
}

/**
 * Run a bounded SELECT 1 readiness check against notification_db.
 * @param {import("knex").Knex} db
 * @returns {Promise<boolean>}
 */
export async function checkDbHealth(db) {
  try {
    await db.raw("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
