import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  createNotificationJobRequestSchema,
  createNotificationJobResponseSchema,
  errorEnvelopeSchema,
  healthResponseSchema,
  notificationJobStatusParamsSchema,
  notificationJobStatusResponseSchema,
} from "@cinema-booking-system/shared/schemas";

let zodExtended = false;

/**
 * Register a pure Zod 4 schema imported from @cinema-booking-system/shared (AD-10)
 * regardless of whether it was instantiated before extendZodWithOpenApi(z).
 * @param {OpenAPIRegistry} registry
 * @param {string} refId
 * @param {any} schema
 */
function registerSharedSchema(registry, refId, schema) {
  const extended =
    typeof schema.openapi === "function"
      ? schema.openapi(refId)
      : /** @type {any} */ (z.ZodType.prototype).openapi.call(schema, refId);
  return registry.register(refId, extended);
}

/**
 * Build the Notification Service OpenAPI 3.1.0 specification from shared Zod 4 schemas.
 */
export function buildNotificationOpenApiDocument() {
  if (!zodExtended) {
    extendZodWithOpenApi(z);
    zodExtended = true;
  }

  const registry = new OpenAPIRegistry();

  const apiKeyAuth = registry.registerComponent("securitySchemes", "ApiKeyAuth", {
    type: "apiKey",
    in: "header",
    name: "X-API-Key",
    description: "Server-to-server shared API key validated in constant time (SEC-07).",
  });

  const serviceBearerAuth = registry.registerComponent(
    "securitySchemes",
    "ServiceBearerAuth",
    {
      type: "http",
      scheme: "bearer",
      bearerFormat: "JWT",
      description:
        "Short-lived Ed25519 service JWT (iss: core-service, aud: notification-service, scope: notification:write for S2S-06 or notification:read for S2S-07, exp - iat <= 60s).",
    },
  );

  const HealthResponse = registerSharedSchema(
    registry,
    "HealthResponse",
    healthResponseSchema,
  );
  const ErrorEnvelope = registerSharedSchema(
    registry,
    "ErrorEnvelope",
    errorEnvelopeSchema,
  );
  const CreateNotificationJobRequest = registerSharedSchema(
    registry,
    "CreateNotificationJobRequest",
    createNotificationJobRequestSchema,
  );
  const CreateNotificationJobResponse = registerSharedSchema(
    registry,
    "CreateNotificationJobResponse",
    createNotificationJobResponseSchema,
  );
  const NotificationJobStatusResponse = registerSharedSchema(
    registry,
    "NotificationJobStatusResponse",
    notificationJobStatusResponseSchema,
  );

  const requestIdHeaderSchema = z.object({
    "X-Request-Id": z.string().min(1).max(100),
  });

  registry.registerPath({
    method: "get",
    path: "/health",
    operationId: "getNotificationHealth",
    tags: ["Operations"],
    summary: "Check Notification service and database readiness",
    description:
      "Runs a lightweight PostgreSQL connectivity probe and returns 200 when ready or 503 when degraded.",
    security: [],
    responses: {
      200: {
        description: "Notification service and PostgreSQL database are healthy.",
        content: {
          "application/json": { schema: HealthResponse },
        },
      },
      400: {
        description: "Malformed request.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      503: {
        description: "Notification database connectivity check failed.",
        content: {
          "application/json": { schema: HealthResponse },
        },
      },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/internal/notifications/jobs",
    operationId: "enqueueNotificationJob",
    tags: ["Internal Notifications"],
    summary: "Enqueue an idempotent S2S multi-template email job (S2S-06)",
    description:
      "Authenticated internal endpoint for Core Service to enqueue an encrypted email delivery job (email_verification, operational_invitation, password_reset, ticket_e_tickets, booking_lookup_otp, email_change_confirmation, credential_change_notice) deduplicated by (sender_service, delivery_id).",
    security: [{ [apiKeyAuth.name]: [], [serviceBearerAuth.name]: [] }],
    request: {
      headers: requestIdHeaderSchema,
      body: {
        required: true,
        description: "Notification job request envelope.",
        content: {
          "application/json": { schema: CreateNotificationJobRequest },
        },
      },
    },
    responses: {
      202: {
        description: "Job accepted and queued (or idempotent duplicate matching original digest).",
        content: {
          "application/json": { schema: CreateNotificationJobResponse },
        },
      },
      400: {
        description: "Missing X-Request-Id, invalid Content-Type, or malformed JSON.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      401: {
        description: "Missing, invalid, expired, wrong-audience, or invalid-signature S2S credentials.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      403: {
        description: "Valid service token missing required notification:write scope.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      409: {
        description: "deliveryId reused with a conflicting payload digest.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      413: {
        description: "Request body exceeds configured payload limit.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      422: {
        description: "Request body failed schema or template proof URL (verificationUrl, activationUrl, confirmationUrl, resetUrl) validation.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      500: {
        description: "Unexpected internal server error.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/internal/notifications/jobs/{deliveryId}",
    operationId: "getNotificationJobStatus",
    tags: ["Internal Notifications"],
    summary: "Query caller-scoped notification delivery status (S2S-07)",
    description:
      "Authenticated internal endpoint requiring notification:read scope. Returns non-sensitive allowlisted delivery status for jobs created by the authenticated sender service and 404 outside that scope.",
    security: [{ [apiKeyAuth.name]: [], [serviceBearerAuth.name]: [] }],
    request: {
      headers: requestIdHeaderSchema,
      params: notificationJobStatusParamsSchema,
    },
    responses: {
      200: {
        description: "Caller-scoped non-sensitive notification delivery status.",
        content: {
          "application/json": { schema: NotificationJobStatusResponse },
        },
      },
      400: {
        description: "Missing X-Request-Id header or malformed request.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      401: {
        description: "Missing, invalid, expired, wrong-audience, or invalid-signature S2S credentials.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      403: {
        description: "Valid service token missing required notification:read scope.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      404: {
        description: "Delivery job does not exist or belongs to another sender service.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      422: {
        description: "Malformed deliveryId path parameter.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
      500: {
        description: "Unexpected internal server error.",
        content: {
          "application/json": { schema: ErrorEnvelope },
        },
      },
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: "3.1.0",
    info: {
      title: "Cinema Booking System — Notification Service API",
      version: "1.0.0",
      description:
        "Internal S2S notification intake and health contract for asynchronous email delivery.",
      license: {
        name: "MIT",
        identifier: "MIT",
      },
    },
    servers: [
      {
        url: "http://notification:4002",
        description: "Internal Docker network",
      },
    ],
    tags: [
      {
        name: "Operations",
        description: "Service health and readiness endpoints.",
      },
      {
        name: "Internal Notifications",
        description: "Authenticated S2S endpoints for queueing email deliveries.",
      },
    ],
  });
}
