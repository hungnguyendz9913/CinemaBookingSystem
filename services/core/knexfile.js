const DEFAULT_CORE_DATABASE_URL =
  "postgresql://core_role:local@127.0.0.1:5432/core_db";

/**
 * Build a Knex 3 PostgreSQL configuration with per-connection statement_timeout (5000ms).
 * @param {string} [connection]
 */
export function createKnexConfig(
  connection = process.env.CORE_DATABASE_URL || DEFAULT_CORE_DATABASE_URL,
) {
  return {
    client: "pg",
    // Keep bound values, which can be personal data, out of error messages (SEC-09).
    compileSqlOnError: false,
    connection,
    pool: {
      min: 1,
      max: 10,
      /**
       * @param {{ query: (sql: string, cb: (err?: Error | null) => void) => void }} conn
       * @param {(err?: Error | null, conn?: unknown) => void} done
       */
      afterCreate(conn, done) {
        conn.query("SET statement_timeout = 5000", (err) => {
          done(err, conn);
        });
      },
    },
    migrations: {
      directory: "./src/db/migrations",
      tableName: "knex_migrations",
      extension: "js",
    },
    seeds: {
      directory: "./src/db/seeds",
      extension: "js",
    },
  };
}

export default createKnexConfig();
