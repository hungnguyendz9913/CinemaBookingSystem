const userStatus =
  "CASE WHEN is_locked THEN 'locked' WHEN email_verified_at IS NOT NULL THEN 'active' ELSE 'pending' END";

/** @param {import("knex").Knex} db */
function accountSummaries(db) {
  return db("users").select(
    "id",
    "full_name",
    "email",
    "role_code",
    "cinema_cluster_id",
    "is_locked",
    "email_verified_at",
    db.raw(`${userStatus} AS status`),
    db.raw("clock_timestamp() AS read_at"),
    db("account_tokens")
      .select("expires_at")
      .whereRaw("account_tokens.user_id = users.id")
      .whereRaw(
        "users.role_code IN ('staff', 'manager') AND users.email_verified_at IS NULL AND NOT users.is_locked",
      )
      .where({
        token_type: "operational_invitation",
        revoked_at: null,
        consumed_at: null,
      })
      .orderBy("created_at", "desc")
      .limit(1)
      .as("invitation_expires_at"),
  );
}

/** @param {import("knex").Knex} db @param {string} userId */
export async function readAdminUser(db, userId) {
  const row = await accountSummaries(db).where({ id: userId }).first();
  return row ? toAdminUser(row) : null;
}

/** @param {import("knex").Knex} db @param {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").adminUserListQuerySchema>} filters */
export function listAdminUsers(
  db,
  { page, pageSize, q, role, cinemaClusterId, status },
) {
  return db.transaction(
    async (trx) => {
      const query = trx("users");
      if (q) {
        query.whereRaw(
          "(strpos(lower(full_name), lower(?)) > 0 OR strpos(lower(email), lower(?)) > 0)",
          [q, q],
        );
      }
      if (role) query.where({ role_code: role });
      if (cinemaClusterId) query.where({ cinema_cluster_id: cinemaClusterId });
      if (status) query.whereRaw(`(${userStatus}) = ?`, [status]);
      const [{ count }] = await query.clone().count("*");
      const totalItems = Number(count);
      const rows =
        page > Math.ceil(totalItems / pageSize)
          ? []
          : await accountSummaries(trx)
              .whereIn("id", query.select("id"))
              .orderByRaw("lower(full_name), id")
              .limit(pageSize)
              .offset((page - 1) * pageSize);
      return { items: rows.map(toAdminUser), page, pageSize, totalItems };
    },
    { isolationLevel: "repeatable read", readOnly: true },
  );
}

/** @param {{id:string, full_name:string, email:string, role_code:string, cinema_cluster_id:string|null, status:string, email_verified_at:Date|null, invitation_expires_at:Date|null, read_at:Date}} row */
function toAdminUser(row) {
  const expiry = row.invitation_expires_at;
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role_code,
    cinemaClusterId: row.cinema_cluster_id,
    status: row.status,
    emailVerified: row.email_verified_at !== null,
    invitation: expiry
      ? {
          status:
            expiry.getTime() > row.read_at.getTime() ? "pending" : "expired",
          expiresAt: expiry.toISOString(),
        }
      : null,
  };
}
