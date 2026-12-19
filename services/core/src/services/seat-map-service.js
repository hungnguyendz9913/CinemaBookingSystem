import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { lockScreeningRoom } from "../repositories/screening-room-repository.js";
import { findRoomSeatMap, insertSeatMapVersion, listVersionSeats } from "../repositories/seat-map-repository.js";
import { findSeatMapReplay, saveSeatMapReplay } from "../repositories/seat-map-replay-repository.js";

/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").publishSeatMapSchema>} PublishLayout */

/** @template T @param {T | undefined} record */
function requireRoom(record) {
  if (!record) {
    throw new AppError({ statusCode: 404, code: ERROR_CODES.RESOURCE_NOT_FOUND, message: "Screening room not found" });
  }
  return record;
}

/** @param {import("knex").Knex} db */
export function createSeatMapService(db) {
  return {
    /** @param {string} roomId */
    async read(roomId) {
      return db.transaction(async (trx) => {
        const map = requireRoom(await findRoomSeatMap(trx, roomId));
        const seats = map.versionId === null ? [] : await listVersionSeats(trx, map.versionId);
        return { roomId, currentVersion: map.currentVersion, seats };
      }, { isolationLevel: "repeatable read", readOnly: true });
    },

    /** @param {string} roomId @param {string} adminId @param {string} key @param {PublishLayout} input */
    async publish(roomId, adminId, key, input) {
      const scope = { room_id: roomId, admin_id: adminId, idempotency_key: key };
      const requestJson = JSON.stringify(input);
      const outcome = await db.transaction(async (trx) => {
        requireRoom(await lockScreeningRoom(trx, roomId));
        const replay = await findSeatMapReplay(trx, scope, requestJson);
        if (replay) {
          if (!replay.same_payload) {
            throw new AppError({
              statusCode: 409, code: ERROR_CODES.IDEMPOTENCY_CONFLICT,
              message: "Idempotency-Key was already used for a different publication",
            });
          }
          return replay.response_layout;
        }
        const map = requireRoom(await findRoomSeatMap(trx, roomId));
        if (map.currentVersion !== input.expectedVersion) {
          await saveSeatMapReplay(trx, scope, requestJson, null);
          return null;
        }
        if (map.mapId === null) throw new Error("Screening room is missing its seat map");
        const currentVersion = (map.currentVersion ?? 0) + 1;
        const versionId = await insertSeatMapVersion(trx, {
          mapId: map.mapId, oldVersionId: map.versionId, version: currentVersion, adminId, seats: input.seats,
        });
        const result = { roomId, currentVersion, seats: await listVersionSeats(trx, versionId) };
        await saveSeatMapReplay(trx, scope, requestJson, result);
        return result;
      });
      if (outcome === null) {
        throw new AppError({
          statusCode: 409, code: ERROR_CODES.LAYOUT_VERSION_CONFLICT, message: "Seat map version has changed",
        });
      }
      return outcome;
    },
  };
}
