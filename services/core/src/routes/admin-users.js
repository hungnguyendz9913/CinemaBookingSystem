import { ERROR_CODES, ROLES } from "@cinema-booking-system/shared/contracts";
import {
  adminUserCommandHeadersSchema,
  adminUserInviteSchema,
  adminUserListQuerySchema,
  adminUserParamsSchema,
  adminUserPatchSchema,
  adminUserResendSchema,
} from "@cinema-booking-system/shared/schemas";
import { Router } from "express";
import { AppError } from "../errors/app-error.js";
import { authorize, createAuthenticate } from "../middlewares/auth.js";
import {
  requireJsonContentType,
  validateBody,
  validateParams,
  validateQuery,
} from "../middlewares/validate.js";
import {
  listAdminUsers,
  readAdminUser,
} from "../repositories/admin-user-repository.js";
import { createUserAuthRepository } from "../repositories/user-auth-repository.js";

import { createAdminUserService } from "../services/admin-user-service.js";

/** @param {{db: import("knex").Knex, config: ReturnType<import("../config/env.js").parseEnv>,rateLimiters: ReturnType<import("../middlewares/rate-limit.js").createCoreRateLimiters>}} deps */
export function createAdminUsersRouter({ db, config, rateLimiters }) {
  const router = Router();
  const service = createAdminUserService({ db, config });
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use(
    createAuthenticate({
      config,
      userAuthRepository: createUserAuthRepository(db),
    }),
    authorize(ROLES.ADMIN),
  );
  router.get("/", validateQuery(adminUserListQuerySchema), async (req, res) => {
    res.json(await listAdminUsers(db, /** @type {any} */ (req).validatedQuery));
  });
  router.get(
    "/:userId",
    validateParams(adminUserParamsSchema),
    async (req, res) => {
      const user = await readAdminUser(
        db,
        /** @type {any} */ (req).validatedParams.userId,
      );
      if (!user) {
        throw new AppError({
          statusCode: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "User not found",
        });
      }
      res.json(user);
    },
  );
  router.post(
    "/invitations",
    rateLimiters.registerIpLimiter,
    requireJsonContentType,
    validateBody(adminUserInviteSchema),
    async (req, res) => {
      const user = await service.invite(commandContext(req), req.body);
      res.location(`/api/v1/admin/users/${user.id}`).status(201).json(user);
    },
  );
  router.post(
    "/:userId/invitations/resend",
    rateLimiters.resendIpLimiter,
    requireJsonContentType,
    validateParams(adminUserParamsSchema),
    validateBody(adminUserResendSchema),
    async (req, res) => {
      const user = await service.resend(commandContext(req), targetUserId(req));
      res.status(202).json(user);
    },
  );
  router.patch(
    "/:userId",
    requireJsonContentType,
    validateParams(adminUserParamsSchema),
    validateBody(adminUserPatchSchema),
    async (req, res) =>
      res.json(
        await service.update(commandContext(req), targetUserId(req), req.body),
      ),
  );
  return router;
}

/** @param {import("express").Request} req */
function commandContext(req) {
  const key = adminUserCommandHeadersSchema.parse({
    "Idempotency-Key": req.get("Idempotency-Key"),
  })["Idempotency-Key"];
  const { auth: actor, requestId } = /** @type {any} */ (req);
  return { actor, key, requestId };
}

/** @param {import("express").Request} req */
function targetUserId(req) {
  return /** @type {string} */ (
    /** @type {any} */ (req).validatedParams.userId
  ).toLowerCase();
}
