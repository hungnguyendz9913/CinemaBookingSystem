const clusterColumns = ["id", "name", "location", "is_active"];

/** @typedef {{id: string, name: string, location: string, is_active: boolean}} ClusterRow */
/** @typedef {import("knex").Knex} Db */

/** @param {Db} db */
export function createCinemaClusterRepository(db) {
  return {
    /** @param {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").cinemaClusterListQuerySchema>} query */
    async list({ page, pageSize, q, status }) {
      return db.transaction(async (trx) => {
        const clusters = trx("cinema_clusters");
        if (q !== undefined) {
          const literal = q.replace(/[\\%_]/g, "\\$&");
          clusters.whereILike("name", "%" + literal + "%");
        }
        if (status !== undefined) clusters.where("is_active", status === "active");
        const count = await clusters.clone().count({ total: "*" }).first();
        const totalItems = Number(count.total);
        const items = page > Math.ceil(totalItems / pageSize)
          ? []
          : await clusters.select(clusterColumns)
            .orderBy(["name", "id"]).limit(pageSize).offset((page - 1) * pageSize);
        return { items, page, pageSize, totalItems };
      }, { isolationLevel: "repeatable read", readOnly: true });
    },

    /** @param {string} clusterId */
    find(clusterId) {
      return db("cinema_clusters").where({ id: clusterId }).first(clusterColumns);
    },

    /** @param {{name: string, location: string}} fields */
    async insert(fields) {
      const [cluster] = await db("cinema_clusters").insert(fields).returning(clusterColumns);
      return cluster;
    },
  };
}

/** @param {Db} connection @param {string} clusterId */
export function lockCinemaCluster(connection, clusterId) {
  return connection("cinema_clusters").where({ id: clusterId }).forUpdate().first(clusterColumns);
}

/** @param {Db} connection @param {string} clusterId */
export async function hasLiveClusterShowtime(connection, clusterId) {
  const reference = await connection("showtimes")
    .join("screening_rooms", "screening_rooms.id", "showtimes.screening_room_id")
    .where("screening_rooms.cinema_cluster_id", clusterId)
    .whereIn("showtimes.status", ["on_sale", "started"])
    .first("screening_rooms.id");
  return reference !== undefined;
}

/**
 * @param {Db} connection
 * @param {string} clusterId
 * @param {{name?: string, location?: string, is_active?: boolean}} fields
 */
export async function updateCinemaCluster(connection, clusterId, fields) {
  const [cluster] = await connection("cinema_clusters").where({ id: clusterId })
    .update({ ...fields, updated_at: connection.fn.now() }).returning(clusterColumns);
  return cluster;
}
