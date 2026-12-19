import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { screeningRoomParamsSchema, seatMapIdempotencyKeySchema } from "@cinema-booking-system/shared/schemas";
import { AppError } from "../errors/app-error.js";

/** @param {ReturnType<import("../services/seat-map-service.js").createSeatMapService>} service */
export function createSeatMapController(service) {
  /** @type {Record<"read" | "publish", import("express").RequestHandler>} */
  const controller = {
    async read(req, res) {
      const { roomId } = screeningRoomParamsSchema.parse(req.params);
      res.json(await service.read(roomId));
    },
    async publish(req, res) {
      const { roomId } = screeningRoomParamsSchema.parse(req.params);
      const key = seatMapIdempotencyKeySchema.safeParse(req.get("Idempotency-Key"));
      if (!key.success) {
        throw new AppError({
          statusCode: 400, code: ERROR_CODES.BAD_REQUEST, message: "Missing or invalid Idempotency-Key",
        });
      }
      const { auth } = /** @type {typeof req & {auth: {userId: string}}} */ (req);
      res.status(201).json(await service.publish(roomId, auth.userId, key.data, req.body));
    },
  };
  return controller;
}
