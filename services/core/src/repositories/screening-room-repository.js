const columns = [
  "room.id", "room.cinema_cluster_id", "room.name", "room.is_active",
  "cluster.is_active as parent_active", "version.version_number as current_layout_version",
];

/** @typedef {{id: string, cinema_cluster_id: string, name: string, is_active: boolean, parent_active: boolean}} RoomRow */
/** @typedef {RoomRow & {current_layout_version: number | null}} RoomWithLayout */
/** @typedef {import("knex").Knex} Db */
/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").screeningRoomListQuerySchema>} RoomQuery */

/** @param {Db} connection */
function roomsWithParent(connection) {
  return connection("screening_rooms as room")
    .join("cinema_clusters as cluster", "room.cinema_cluster_id", "cluster.id");
}

/** @param {Db} connection @param {string} clusterId @param {RoomQuery} query */
export async function listScreeningRooms(connection, clusterId, { page, pageSize, q, status }) {
  const rooms = roomsWithParent(connection).where("room.cinema_cluster_id", clusterId);
  if (q !== undefined) {
    rooms.whereILike("room.name", "%" + q.replace(/[\\%_]/g, "\\$&") + "%");
  }
  if (status !== undefined) rooms.where("room.is_active", status === "active");
  const count = await rooms.clone().count({ total: "*" }).first();
  const totalItems = Number(count.total);
  /** @type {RoomWithLayout[]} */
  const items = page > Math.ceil(totalItems / pageSize)
    ? []
    : await withCurrentLayout(rooms).select(columns).orderBy(["room.name", "room.id"])
      .limit(pageSize).offset((page - 1) * pageSize);
  return { items, page, pageSize, totalItems };
}

/** @param {import("knex").Knex.QueryBuilder} rooms */
function withCurrentLayout(rooms) {
  return rooms.leftJoin("seat_maps as map", "map.screening_room_id", "room.id")
    .leftJoin("seat_map_versions as version", function () {
      this.on("version.seat_map_id", "map.id").andOnVal("version.is_current", true);
    });
}

/** @param {Db} connection @param {string} roomId @returns {Promise<RoomWithLayout | undefined>} */
export async function findScreeningRoom(connection, roomId) {
  return withCurrentLayout(roomsWithParent(connection)).where("room.id", roomId).first(columns);
}

/** @param {Db} connection @param {string} clusterId @param {string} name @returns {Promise<string>} */
export async function insertScreeningRoom(connection, clusterId, name) {
  const [room] = await connection("screening_rooms")
    .insert({ cinema_cluster_id: clusterId, name }).returning("id");
  return room.id;
}

/** @param {Db} connection @param {string} roomId */
export function lockScreeningRoom(connection, roomId) {
  return connection("screening_rooms").where({ id: roomId }).forUpdate().first("id");
}

/** @param {Db} connection @param {string} roomId */
export async function hasLiveRoomShowtime(connection, roomId) {
  const reference = await connection("showtimes")
    .where("screening_room_id", roomId).whereIn("status", ["on_sale", "started"])
    .first("screening_room_id");
  return reference !== undefined;
}

/** @param {Db} connection @param {string} roomId @param {{name?: string, is_active?: boolean}} fields */
export function updateScreeningRoom(connection, roomId, fields) {
  return connection("screening_rooms").where({ id: roomId })
    .update({ ...fields, updated_at: connection.fn.now() });
}
