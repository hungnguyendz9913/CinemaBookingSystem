/** @typedef {import("knex").Knex} Db */
/** @typedef {{room_id: string, admin_id: string, idempotency_key: string}} ReplayScope */
/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").seatMapLayoutSchema>} Layout */

/** @param {Db} connection @param {ReplayScope} scope @param {string} requestJson */
export function findSeatMapReplay(connection, scope, requestJson) {
  return connection("seat_map_publication_replays").where(scope)
    .andWhere("expires_at", ">", connection.raw("clock_timestamp()"))
    .first("response_layout", connection.raw("request_payload = ?::jsonb AS same_payload", [requestJson]));
}

/** @param {Db} connection @param {ReplayScope} scope @param {string} requestJson @param {Layout | null} layout */
export async function saveSeatMapReplay(connection, scope, requestJson, layout) {
  const expired = connection("seat_map_publication_replays")
    .where({ room_id: scope.room_id }).andWhere("expires_at", "<=", connection.raw("clock_timestamp()"))
    .select("id").orderBy(["expires_at", "id"]).limit(50);
  await connection("seat_map_publication_replays").whereIn("id", expired).delete();
  await connection("seat_map_publication_replays").insert({
    ...scope,
    request_payload: requestJson,
    response_layout: layout === null ? null : JSON.stringify(layout),
    expires_at: connection.raw("clock_timestamp() + interval '24 hours'"),
  }).onConflict(["room_id", "admin_id", "idempotency_key"])
    .merge(["request_payload", "response_layout", "expires_at"]);
}
