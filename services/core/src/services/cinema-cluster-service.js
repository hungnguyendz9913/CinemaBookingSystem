import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import {
  createCinemaClusterRepository,
  hasLiveClusterShowtime,
  lockCinemaCluster,
  updateCinemaCluster,
} from "../repositories/cinema-cluster-repository.js";

/** @param {import("../repositories/cinema-cluster-repository.js").ClusterRow | undefined} cluster */
function requireCluster(cluster) {
  if (!cluster) {
    throw new AppError({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: "Cinema cluster not found",
    });
  }
  return cluster;
}

/** @param {import("../repositories/cinema-cluster-repository.js").ClusterRow} cluster */
function toCluster(cluster) {
  return {
    id: cluster.id,
    name: cluster.name,
    location: cluster.location,
    status: cluster.is_active ? "active" : "archived",
  };
}

/** @param {import("knex").Knex} db */
export function createCinemaClusterService(db) {
  const repository = createCinemaClusterRepository(db);
  return {
    /** @param {Parameters<typeof repository.list>[0]} query */
    async list(query) {
      const page = await repository.list(query);
      return { ...page, items: page.items.map(toCluster) };
    },

    /** @param {string} clusterId */
    async detail(clusterId) {
      return toCluster(requireCluster(await repository.find(clusterId)));
    },

    /** @param {Parameters<typeof repository.insert>[0]} fields */
    async create(fields) {
      return toCluster(await repository.insert(fields));
    },

    /**
     * @param {string} clusterId
     * @param {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").cinemaClusterPatchSchema>} patch
     */
    async update(clusterId, { status, ...fields }) {
      return db.transaction(async (trx) => {
        requireCluster(await lockCinemaCluster(trx, clusterId));
        if (status === "archived" && await hasLiveClusterShowtime(trx, clusterId)) {
          throw new AppError({
            statusCode: 409,
            code: ERROR_CODES.CATALOG_IN_USE,
            message: "Cinema cluster has showtimes on sale or in progress",
          });
        }
        const changes = status === undefined ? fields : { ...fields, is_active: status === "active" };
        return toCluster(await updateCinemaCluster(trx, clusterId, changes));
      });
    },
  };
}
