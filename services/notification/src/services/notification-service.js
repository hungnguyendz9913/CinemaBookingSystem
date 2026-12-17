import { ERROR_CODES } from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { createNotificationRepository } from "../repositories/notification-repository.js";
import { validateVerificationUrl } from "./email-template.js";
import {
  computePayloadDigest,
  encryptPayloadToBytes,
  parseEncryptionKey,
} from "./payload-crypto.js";

/**
 * Service handling S2S notification intake, payload validation, encryption, and inbox deduplication.
 * @param {{
 *   db: import("knex").Knex,
 *   config: ReturnType<import("../config/env.js").parseEnv>,
 *   repository?: ReturnType<typeof createNotificationRepository>,
 * }} deps
 */
export function createNotificationService({ db, config, repository }) {
  const repo = repository ?? createNotificationRepository(db);
  const keySpec = parseEncryptionKey(config.NOTIFICATION_PAYLOAD_ENCRYPTION_KEY);

  return {
    /**
     * Validate, encrypt at rest, and idempotently enqueue a verification email job.
     * @param {{
     *   senderService: string,
     *   requestId: string,
     *   body: {
     *     deliveryId: string,
     *     templateType: string,
     *     recipientEmail: string,
     *     userId?: string | null,
     *     sendBefore: string,
     *     data: { fullName: string, verificationUrl: string, expiresInHours: number }
     *   }
     * }} params
     */
    async intakeJob({ senderService, requestId, body }) {
      try {
        validateVerificationUrl(body.data.verificationUrl, config.APP_ORIGIN);
      } catch (err) {
        throw new AppError({
          statusCode: 422,
          code: ERROR_CODES.VALIDATION_ERROR,
          message: "Request validation failed",
          details: [
            {
              field: "data.verificationUrl",
              message:
                err instanceof Error
                  ? err.message
                  : "Invalid verification URL",
            },
          ],
        });
      }

      const payloadDigest = computePayloadDigest(body);
      const aad = `${body.deliveryId}:${body.templateType}`;
      const payloadCiphertext = encryptPayloadToBytes(
        {
          recipientEmail: body.recipientEmail,
          data: body.data,
        },
        keySpec,
        aad,
      );

      return repo.enqueueJobIdempotent({
        senderService,
        deliveryId: body.deliveryId,
        requestId,
        templateType: body.templateType,
        userId: body.userId ?? null,
        sendBefore: new Date(body.sendBefore),
        payloadDigest,
        payloadCiphertext,
      });
    },
  };
}
