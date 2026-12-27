const DEFAULT_NOTIFICATION_DATABASE_URL =
  "postgresql://notification_role:local@127.0.0.1:5432/notification_db";

/**
 * Build a Knex 3 PostgreSQL configuration with per-connection statement_timeout (5000ms).
 * @param {string} [connection]
 */
export function createKnexConfig(
  connection = process.env.NOTIFICATION_DATABASE_URL ||
    DEFAULT_NOTIFICATION_DATABASE_URL,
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
  };
}

export default createKnexConfig();
