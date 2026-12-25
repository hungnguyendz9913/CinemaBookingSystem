import {
  ERROR_CODES,
  NOTIFICATION_TEMPLATE_TYPES,
} from "@cinema-booking-system/shared/contracts";
import { AppError } from "../errors/app-error.js";
import { createNotificationRepository } from "../repositories/notification-repository.js";
import {
  validateEmailChangeConfirmationUrl,
  validatePasswordResetUrl,
  validateVerificationUrl,
} from "./email-template.js";
import {
  computePayloadDigest,
  encryptPayloadToBytes,
  parseEncryptionKey,
} from "./payload-crypto.js";

/**
 * Validate template-specific URL origin & fragment rules before persistence.
 * @param {any} body
 * @param {string} appOrigin
 */
function validateTemplateSpecificPayload(body, appOrigin) {
  if (body.templateType === NOTIFICATION_TEMPLATE_TYPES.EMAIL_VERIFICATION) {
    try {
      validateVerificationUrl(body.data.verificationUrl, appOrigin);
    } catch (err) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Request validation failed",
        details: [
          {
            field: "data.verificationUrl",
            message:
              err instanceof Error ? err.message : "Invalid verification URL",
          },
        ],
      });
    }
    return;
  }

  if (
    body.templateType === NOTIFICATION_TEMPLATE_TYPES.EMAIL_CHANGE_CONFIRMATION
  ) {
    try {
      validateEmailChangeConfirmationUrl(body.data.confirmationUrl, appOrigin);
    } catch (err) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Request validation failed",
        details: [
          {
            field: "data.confirmationUrl",
            message:
              err instanceof Error ? err.message : "Invalid confirmation URL",
          },
        ],
      });
    }
    return;
  }

  if (body.templateType === NOTIFICATION_TEMPLATE_TYPES.PASSWORD_RESET) {
    try {
      validatePasswordResetUrl(body.data.resetUrl, appOrigin);
    } catch (err) {
      throw new AppError({
        statusCode: 422,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: "Request validation failed",
        details: [
          {
            field: "data.resetUrl",
            message:
              err instanceof Error ? err.message : "Invalid password reset URL",
          },
        ],
      });
    }
  }
}

/**
 * Service handling S2S notification intake, payload validation, encryption,
 * inbox deduplication (S2S-06), and caller-scoped status reads (S2S-07).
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
     * Validate, encrypt at rest, and idempotently enqueue a multi-template email job (S2S-06).
     * @param {{
     *   senderService: string,
     *   requestId: string,
     *   body: any
     * }} params
     */
    async intakeJob({ senderService, requestId, body }) {
      validateTemplateSpecificPayload(body, config.APP_ORIGIN);

      const bookingId =
        body.templateType === NOTIFICATION_TEMPLATE_TYPES.TICKET_E_TICKETS
          ? body.data.bookingId
          : null;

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
        bookingId,
        userId: body.userId ?? null,
        sendBefore: new Date(body.sendBefore),
        payloadDigest,
        payloadCiphertext,
      });
    },

    /**
     * Read allowlisted non-sensitive delivery status within the authenticated caller scope (S2S-07).
     * Returns identical 404 RESOURCE_NOT_FOUND for unknown or foreign-sender deliveries.
     * @param {{ senderService: string, deliveryId: string }} params
     */
    async getJobStatus({ senderService, deliveryId }) {
      const row = await repo.findJobStatusByScope({
        senderService,
        deliveryId,
      });
      if (!row) {
        throw new AppError({
          statusCode: 404,
          code: ERROR_CODES.RESOURCE_NOT_FOUND,
          message: "Notification delivery job not found",
        });
      }

      return {
        deliveryId: row.delivery_id,
        status: row.status,
        sentAt:
          row.status === "sent" && row.sent_at
            ? new Date(row.sent_at).toISOString()
            : null,
      };
    },
  };
}
