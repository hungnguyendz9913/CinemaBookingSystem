/** @typedef {import("knex").Knex} Db */
/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").publishSeatMapSchema>["seats"][number]} SeatSlot */

/** @param {Db} connection @param {string} roomId */
export function findRoomSeatMap(connection, roomId) {
  return connection("screening_rooms as room")
    .leftJoin("seat_maps as map", "map.screening_room_id", "room.id")
    .leftJoin("seat_map_versions as version", function () {
      this.on("version.seat_map_id", "map.id").andOnVal("version.is_current", true);
    })
    .where("room.id", roomId)
    .first({ mapId: "map.id", versionId: "version.id", currentVersion: "version.version_number" });
}

/** @param {Db} connection @param {string} versionId @returns {Promise<SeatSlot[]>} */
export async function listVersionSeats(connection, versionId) {
  return connection("seats").where({ seat_map_version_id: versionId, is_active: true })
    .select({
      rowLabel: "row_label", seatNumber: "seat_number", label: "seat_label",
      segmentIndex: "segment_index", segmentOrder: "segment_order", gridX: "grid_x", gridY: "grid_y",
      seatType: "seat_type", coupleGroup: "couple_group_key",
    })
    .orderBy(["grid_y", "grid_x", "row_label", "seat_label"]);
}

/**
 * @param {import("knex").Knex.Transaction} connection
 * @param {{mapId: string, oldVersionId: string | null, version: number, adminId: string, seats: SeatSlot[]}} publication
 */
export async function insertSeatMapVersion(connection, { mapId, oldVersionId, version, adminId, seats }) {
  if (oldVersionId !== null) {
    await connection("seat_map_versions").where({ id: oldVersionId }).update({ is_current: false });
  }
  const [created] = await connection("seat_map_versions").insert({
    seat_map_id: mapId, version_number: version, created_by: adminId, is_current: true,
  }).returning("id");
  await connection.batchInsert("seats", seats.map((seat) => ({
    seat_map_version_id: created.id,
    row_label: seat.rowLabel,
    seat_number: seat.seatNumber,
    seat_label: seat.label,
    segment_index: seat.segmentIndex,
    segment_order: seat.segmentOrder,
    grid_x: seat.gridX,
    grid_y: seat.gridY,
    seat_type: seat.seatType,
    couple_group_key: seat.coupleGroup,
  })), 500).transacting(connection);
  await connection("seat_maps").where({ id: mapId }).update({ updated_at: connection.fn.now() });
  return created.id;
}
