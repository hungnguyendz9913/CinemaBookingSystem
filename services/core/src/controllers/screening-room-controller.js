import {
  cinemaClusterParamsSchema,
  screeningRoomListQuerySchema,
  screeningRoomParamsSchema,
} from "@cinema-booking-system/shared/schemas";

/** @param {ReturnType<import("../services/screening-room-service.js").createScreeningRoomService>} service */
export function createScreeningRoomController(service) {
  /** @type {Record<"list" | "detail" | "create" | "update", import("express").RequestHandler>} */
  const controller = {
    async list(req, res) {
      const { clusterId } = cinemaClusterParamsSchema.parse(req.params);
      res.json(await service.list(clusterId, screeningRoomListQuerySchema.parse(req.query)));
    },
    async detail(req, res) {
      const { roomId } = screeningRoomParamsSchema.parse(req.params);
      res.json(await service.detail(roomId));
    },
    async create(req, res) {
      const { clusterId } = cinemaClusterParamsSchema.parse(req.params);
      res.status(201).json(await service.create(clusterId, req.body.name));
    },
    async update(req, res) {
      const { roomId } = screeningRoomParamsSchema.parse(req.params);
      res.json(await service.update(roomId, req.body));
    },
  };
  return controller;
}
