import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import {
  findScreeningRoom,
  hasLiveRoomShowtime,
  insertScreeningRoom,
  listScreeningRooms,
  lockScreeningRoom,
  updateScreeningRoom,
} from "../repositories/screening-room-repository.js";

/** @template T @param {T | undefined} record @param {string} label */
function requireRecord(record, label) {
  if (!record) {
    throw new AppError({
      statusCode: 404, code: ERROR_CODES.RESOURCE_NOT_FOUND, message: label + " not found",
    });
  }
  return record;
}

/** @param {import("../repositories/screening-room-repository.js").RoomRow} room @param {number | null} currentLayoutVersion */
export function toScreeningRoom(room, currentLayoutVersion) {
  return {
    id: room.id,
    cinemaClusterId: room.cinema_cluster_id,
    name: room.name,
    status: room.is_active ? "active" : "archived",
    currentLayoutVersion,
    schedulable: room.is_active && room.parent_active && currentLayoutVersion !== null,
  };
}

/** @param {boolean} hasLiveShowtime */
export function assertRoomCanArchive(hasLiveShowtime) {
  if (hasLiveShowtime) {
    throw new AppError({
      statusCode: 409,
      code: ERROR_CODES.CATALOG_IN_USE,
      message: "Screening room has showtimes on sale or in progress",
    });
  }
}

/** @template T @param {Promise<T>} write */
async function translateNameConflict(write) {
  try {
    return await write;
  } catch (error) {
    const failure = /** @type {{code?: string, constraint?: string} | null} */ (error);
    if (failure?.code === "23505" && failure.constraint === "uq_screening_rooms_cluster_name") {
      throw new AppError({
        statusCode: 409, code: ERROR_CODES.CONFLICT, message: "Room name already exists in this cluster",
      });
    }
    throw error;
  }
}

// Until T-032-03 delivers publication, every room has an unpublished layout.
/** @param {import("../repositories/screening-room-repository.js").RoomRow} room */
const projectUnpublishedRoom = (room) => toScreeningRoom(room, null);

/** @param {import("knex").Knex} db */
export function createScreeningRoomService(db) {
  return {
    /** @param {string} clusterId @param {Parameters<typeof listScreeningRooms>[2]} query */
    async list(clusterId, query) {
      return db.transaction(async (trx) => {
        requireRecord(await trx("cinema_clusters").where({ id: clusterId }).first("id"), "Cinema cluster");
        const result = await listScreeningRooms(trx, clusterId, query);
        return { ...result, items: result.items.map(projectUnpublishedRoom) };
      }, { isolationLevel: "repeatable read", readOnly: true });
    },

    /** @param {string} roomId */
    async detail(roomId) {
      return projectUnpublishedRoom(requireRecord(await findScreeningRoom(db, roomId), "Screening room"));
    },

    /** @param {string} clusterId @param {string} name */
    async create(clusterId, name) {
      return translateNameConflict(db.transaction(async (trx) => {
        requireRecord(await trx("cinema_clusters").where({ id: clusterId }).forKeyShare().first("id"), "Cinema cluster");
        const roomId = await insertScreeningRoom(trx, clusterId, name);
        return projectUnpublishedRoom(requireRecord(await findScreeningRoom(trx, roomId), "Screening room"));
      }));
    },

    /**
     * @param {string} roomId
     * @param {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").screeningRoomPatchSchema>} patch
     */
    async update(roomId, { status, ...fields }) {
      return translateNameConflict(db.transaction(async (trx) => {
        requireRecord(await lockScreeningRoom(trx, roomId), "Screening room");
        if (status === "archived") assertRoomCanArchive(await hasLiveRoomShowtime(trx, roomId));
        const changes = status === undefined ? fields : { ...fields, is_active: status === "active" };
        await updateScreeningRoom(trx, roomId, changes);
        return projectUnpublishedRoom(requireRecord(await findScreeningRoom(trx, roomId), "Screening room"));
      }));
    },
  };
}
