import { Router } from "express";
import { checkDbHealth } from "../db/knex.js";

/**
 * Create GET /health route reporting DB readiness without leaking DB URLs or errors (OPS-01).
 * @param {import("knex").Knex} db
 */
export function createHealthRouter(db) {
  const router = Router();

  router.get("/health", async (_req, res) => {
    const healthy = await checkDbHealth(db);
    const timestamp = new Date().toISOString();
    if (healthy) {
      res.status(200).json({
        status: "ok",
        service: "notification",
        db: "up",
        timestamp,
      });
      return;
    }

    res.status(503).json({
      status: "degraded",
      service: "notification",
      db: "down",
      timestamp,
    });
  });

  return router;
}
