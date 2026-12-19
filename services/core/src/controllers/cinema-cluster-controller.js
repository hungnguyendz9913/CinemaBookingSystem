import {
  cinemaClusterListQuerySchema,
  cinemaClusterParamsSchema,
} from "@cinema-booking-system/shared/schemas";

/** @param {ReturnType<import("../services/cinema-cluster-service.js").createCinemaClusterService>} service */
export function createCinemaClusterController(service) {
  /** @type {Record<"list"|"detail"|"create"|"update", import("express").RequestHandler>} */
  const controller = {
    async list(req, res) {
      res.json(await service.list(cinemaClusterListQuerySchema.parse(req.query)));
    },
    async detail(req, res) {
      const { clusterId } = cinemaClusterParamsSchema.parse(req.params);
      res.json(await service.detail(clusterId));
    },
    async create(req, res) {
      res.status(201).json(await service.create(req.body));
    },
    async update(req, res) {
      const { clusterId } = cinemaClusterParamsSchema.parse(req.params);
      res.json(await service.update(clusterId, req.body));
    },
  };
  return controller;
}
