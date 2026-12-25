import {
  ERROR_CODES,
  isClusterScopedRole,
  ROLES,
} from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { readAdminUser } from "../repositories/admin-user-repository.js";
import { lockCinemaCluster } from "../repositories/cinema-cluster-repository.js";
import { sha256Hex } from "./payload-crypto.js";
import { createRegistrationService } from "./registration-service.js";

/** @typedef {import("knex").Knex.Transaction} Transaction */
/** @typedef {{userId:string,sessionVersion:number}} Actor */
/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").adminUserPatchSchema>} UserPatch */
/** @typedef {import("zod").output<typeof import("@cinema-booking-system/shared/schemas").adminUserInviteSchema>} InviteInput */
/** @typedef {{actor:Actor,key:string,requestId:string}} CommandContext */

/** @param {string} message @param {string} [code] */
function conflict(message, code = ERROR_CODES.CONFLICT) {
  return new AppError({ statusCode: 409, code, message });
}

/** @param {string} field @param {string} message */
function invalid(field, message) {
  return new AppError({
    statusCode: 422,
    code: ERROR_CODES.VALIDATION_ERROR,
    message: "Request validation failed",
    details: [{ field, message }],
  });
}

/** @param {Transaction} trx @param {string} id */
async function requireActiveCluster(trx, id) {
  const cluster = await lockCinemaCluster(trx, id);
  if (!cluster?.is_active)
    throw invalid("cinemaClusterId", "Select an active Cinema Cluster");
}

/** @param {Transaction} trx @param {string} userId */
async function lockUser(trx, userId) {
  const user = await trx("users").where({ id: userId }).forUpdate().first();
  if (!user)
    throw new AppError({
      statusCode: 404,
      code: ERROR_CODES.RESOURCE_NOT_FOUND,
      message: "User not found",
    });
  return user;
}

/** @param {{db:import("knex").Knex,config:ReturnType<import("../config/env.js").parseEnv>}} deps */
export function createAdminUserService({ db, config }) {
  const provisioning = createRegistrationService({ db, config });

  /**
   * User-admin writes serialize before authorizing the live actor and reading a receipt.
   * The transaction also serializes target access with activation and session issuance.
   * @param {CommandContext} context
   * @param {"invite"|"resend"|"update"} operation
   * @param {string} target
   * @param {object} input
   * @param {(trx:Transaction) => Promise<string>} apply
   */
  async function execute({ actor, key }, operation, target, input, apply) {
    return db.transaction(async (trx) => {
      await trx.raw(
        "SELECT pg_advisory_xact_lock(hashtextextended('user_administration', 0))",
      );
      const liveActor = await lockUser(trx, actor.userId);
      if (
        liveActor.is_locked ||
        liveActor.session_version !== actor.sessionVersion ||
        liveActor.role_code !== ROLES.ADMIN
      ) {
        throw new AppError({
          statusCode: 401,
          code: ERROR_CODES.AUTH_SESSION_REVOKED,
          message: "Session has ended",
        });
      }

      const scope = {
        actor_id: actor.userId,
        operation,
        target,
        idempotency_key: key,
      };
      const digest = sha256Hex(JSON.stringify(input));
      await trx("user_admin_replays")
        .where("expires_at", "<=", trx.raw("clock_timestamp()"))
        .delete();
      const existing = await trx("user_admin_replays").where(scope).first();
      if (existing) {
        if (existing.input_digest !== digest)
          throw conflict(
            "Idempotency key has different input",
            ERROR_CODES.IDEMPOTENCY_CONFLICT,
          );
        return existing.response;
      }

      const userId = await apply(trx);
      const response = await readAdminUser(trx, userId);
      await trx("user_admin_replays").insert({
        ...scope,
        input_digest: digest,
        response,
        expires_at: trx.raw("clock_timestamp() + interval '24 hours'"),
      });
      return response;
    });
  }

  return {
    /** @param {CommandContext} context @param {InviteInput} input */
    invite(context, input) {
      return execute(context, "invite", "", input, async (trx) => {
        await requireActiveCluster(trx, input.cinemaClusterId);
        const [user] = await trx("users")
          .insert({
            full_name: input.fullName,
            email: input.email,
            role_code: input.role,
            cinema_cluster_id: input.cinemaClusterId,
          })
          .onConflict("email")
          .ignore()
          .returning("*");
        if (!user) throw conflict("An account already uses this email");
        await provisioning.issueOperationalInvitation(trx, {
          user,
          requestId: context.requestId,
          replacement: false,
        });
        return user.id;
      });
    },

    /** @param {CommandContext} context @param {string} userId */
    resend(context, userId) {
      return execute(context, "resend", userId, {}, async (trx) => {
        const user = await lockUser(trx, userId);
        if (
          user.is_locked ||
          user.email_verified_at ||
          !isClusterScopedRole(user.role_code)
        ) {
          throw conflict("Account cannot receive a new operational invitation");
        }
        await provisioning.issueOperationalInvitation(trx, {
          user,
          requestId: context.requestId,
          replacement: true,
        });
        return user.id;
      });
    },

    /** @param {CommandContext} context @param {string} userId @param {UserPatch} patch */
    update(context, userId, patch) {
      return execute(context, "update", userId, patch, async (trx) => {
        const user = await lockUser(trx, userId);
        const role = patch.role ?? user.role_code;
        const clusterId =
          patch.cinemaClusterId === undefined
            ? user.cinema_cluster_id
            : patch.cinemaClusterId;
        const locked = patch.isLocked ?? user.is_locked;
        const roleChanged = role !== user.role_code;
        const assignmentChanged =
          roleChanged || clusterId !== user.cinema_cluster_id;
        const lockChanged = locked !== user.is_locked;
        const securityChanged = assignmentChanged || lockChanged;
        const pending = user.email_verified_at === null;
        const pendingOperational =
          pending && isClusterScopedRole(user.role_code);
        const fullName = patch.fullName ?? user.full_name;

        if (securityChanged && userId === context.actor.userId)
          throw conflict(
            "You cannot change your own role, scope or lock state",
          );
        if (isClusterScopedRole(role) !== (clusterId !== null)) {
          throw invalid(
            "cinemaClusterId",
            "Staff and Managers require one Cinema Cluster. Other roles require no cluster",
          );
        }
        if (role !== ROLES.CUSTOMER && !pending && !user.password_hash)
          throw invalid("role", "This role requires a local password");
        if (
          pending &&
          roleChanged &&
          (!pendingOperational || !isClusterScopedRole(role))
        ) {
          throw conflict(
            "This pending account must keep its provisioning role",
          );
        }
        if (
          pendingOperational &&
          assignmentChanged &&
          (user.is_locked || lockChanged)
        ) {
          throw conflict(
            "Unlock a pending account before changing its assignment",
          );
        }
        if (assignmentChanged && clusterId !== null)
          await requireActiveCluster(trx, clusterId);

        if (
          user.role_code === ROLES.ADMIN &&
          !pending &&
          !user.is_locked &&
          (role !== ROLES.ADMIN || locked)
        ) {
          const otherAdmin = await trx("users")
            .where({ role_code: ROLES.ADMIN, is_locked: false })
            .whereNotNull("email_verified_at")
            .whereNot({ id: userId })
            .first("id");
          if (!otherAdmin)
            throw conflict("The last eligible Admin must remain active");
        }
        if (!securityChanged && fullName === user.full_name) return user.id;

        const [updated] = await trx("users")
          .where({ id: userId })
          .update({
            full_name: fullName,
            role_code: role,
            cinema_cluster_id: clusterId,
            is_locked: locked,
            session_version: securityChanged
              ? user.session_version + 1
              : user.session_version,
            updated_at: trx.raw("clock_timestamp()"),
          })
          .returning("*");

        if (securityChanged) {
          await trx("refresh_tokens")
            .where({ user_id: userId, revoked_at: null })
            .update({
              revoked_at: trx.raw("clock_timestamp()"),
              revoked_reason: lockChanged
                ? "account_locked"
                : "role_or_scope_changed",
            });
        }
        if (pendingOperational && lockChanged && locked)
          await provisioning.revokeOperationalInvitation(trx, userId);
        if (pendingOperational && assignmentChanged) {
          await provisioning.issueOperationalInvitation(trx, {
            user: updated,
            requestId: context.requestId,
            replacement: true,
          });
        }
        return userId;
      });
    },
  };
}
