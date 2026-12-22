import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  compensationSchema,
  createCompensationSchema,
  createPaymentExecutionSchema,
  errorEnvelopeSchema,
  healthResponseSchema,
  paymentExecutionSchema,
  paymentOperationParamsSchema,
} from "@cinema-booking-system/shared/schemas";

extendZodWithOpenApi(z);

const attempt = {
  operationId: "00000000-0000-4000-8000-000000000012",
  bookingId: "00000000-0000-4000-8000-000000000006",
  amountVnd: 90_000,
  mode: "simulated",
  expiresAt: "2026-12-20T11:10:00Z",
};
const pending = {
  ...attempt,
  paymentId: "00000000-0000-4000-8000-000000000020",
  status: "pending",
  amountCollectedVnd: null,
  redirectUrl: null,
  evidenceSource: null,
};

export function buildPaymentOpenApiDocument() {
  const registry = new OpenAPIRegistry();
  registry.registerComponent("securitySchemes", "ApiKeyAuth", {
    type: "apiKey",
    in: "header",
    name: "X-API-Key",
  });
  registry.registerComponent("securitySchemes", "ServiceBearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
  });
  /** @param {string} name @param {any} schema */
  const register = (name, schema) =>
    registry.register(
      name,
      schema.openapi
        ? schema.openapi(name)
        : /** @type {any} */ (z.ZodType.prototype).openapi.call(schema, name),
    );
  const execution = register("PaymentExecution", paymentExecutionSchema);
  const payload = register("CreateAttempt", createPaymentExecutionSchema);
  const errors = register("ErrorEnvelope", errorEnvelopeSchema);
  const health = register("HealthResponse", healthResponseSchema);
  const security = [{ ApiKeyAuth: [], ServiceBearerAuth: [] }];
  const headers = z.object({ "X-Request-Id": z.string().min(1).max(100) });
  /** @param {string} description @param {any} schema @param {unknown} [example] */
  const response = (description, schema, example) => ({
    description,
    content: { "application/json": { schema, example } },
  });
  const sharedErrors = {
    400: response("Malformed request", errors),
    401: response("Invalid service credentials", errors),
    403: response("Scope denied", errors),
    422: response("Validation failed", errors, {
      code: "VALIDATION_ERROR",
      message: "Request validation failed",
      requestId: "demo-payment-validation",
    }),
    500: response("Internal error", errors),
  };
  const compensation = register("Compensation", compensationSchema);
  const compensationCommand = register("CreateCompensation", createCompensationSchema);
  const compensationExample = {
    operationId: "00000000-0000-4000-8000-000000000013",
    bookingId: attempt.bookingId,
    paymentId: pending.paymentId,
    kind: "reversal",
    reason: "late_payment",
    amountVnd: attempt.amountVnd,
  };
  const missingCompensation = response("Charge or compensation not found", errors, {
    code: "RESOURCE_NOT_FOUND",
    message: "Payment charge or compensation not found",
    requestId: "demo-s2s-compensation",
  });
  registry.registerPath({
    method: "post",
    path: "/api/v1/internal/payment-compensations",
    operationId: "S2S-03",
    summary: "Accept a compensation obligation (payment:write)",
    security,
    request: {
      headers,
      body: {
        required: true,
        content: { "application/json": { schema: compensationCommand, example: compensationExample } },
      },
    },
    responses: {
      ...sharedErrors,
      202: response("Accepted obligation", compensation, {
        ...compensationExample, status: "required", completedAt: null,
      }),
      404: missingCompensation,
      409: response("Conflicting obligation", errors),
      413: response("Payload too large", errors),
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/v1/internal/payment-compensations/{operationId}",
    operationId: "S2S-04",
    summary: "Read an obligation by operation (payment:read)",
    security,
    request: { headers, params: paymentOperationParamsSchema },
    responses: {
      ...sharedErrors,
      200: response("Current obligation", compensation, {
        ...compensationExample, status: "completed", completedAt: "2026-12-20T13:00:00Z",
      }),
      404: missingCompensation,
    },
  });
  registry.registerPath({
    method: "post",
    path: "/api/v1/internal/payment-attempts",
    operationId: "S2S-01",
    summary: "Accept a simulated payment attempt (payment:write)",
    security,
    request: {
      headers,
      body: {
        required: true,
        content: { "application/json": { schema: payload, example: attempt } },
      },
    },
    responses: {
      ...sharedErrors,
      202: response("Accepted execution", execution, pending),
      409: response("Conflicting operation", errors, {
        code: "CONFLICT",
        message: "Payment operation has different input",
        requestId: "demo-s2s-01",
      }),
      413: response("Payload too large", errors),
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/v1/internal/payment-attempts/by-operation/{operationId}",
    operationId: "S2S-02",
    summary: "Find an execution by operation (payment:read)",
    security,
    request: { headers, params: paymentOperationParamsSchema },
    responses: {
      ...sharedErrors,
      200: response("Current execution", execution, pending),
      404: response("Execution not found", errors, {
        code: "RESOURCE_NOT_FOUND",
        message: "Payment execution not found",
        requestId: "demo-s2s-02",
      }),
    },
  });
  registry.registerPath({
    method: "get",
    path: "/health",
    operationId: "getPaymentHealth",
    summary: "Payment readiness",
    security: [],
    responses: {
      200: response("Ready", health),
      503: response("Payment database is unavailable", health),
    },
  });
  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: "Cinema Booking Payment Service",
      version: "1.0.0",
      license: { name: "MIT", identifier: "MIT" },
    },
    servers: [{ url: "http://payment:4001" }],
    security,
  });
}
