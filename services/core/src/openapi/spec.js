import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import {
  accountProfilePatchSchema,
  accountProfileSchema,
  adminMovieSchema,
  adminUserCommandHeadersSchema,
  adminUserInviteSchema,
  adminUserListQuerySchema,
  adminUserPatchSchema,
  adminUserResendSchema,
  adminUserParamsSchema,
  adminUserSchema,
  audienceListQuerySchema,
  audienceTicketSchema,
  authMessageResponseSchema,
  authSessionResponseSchema,
  bookingLookupOtpJobDataSchema,
  bookingHistoryItemSchema,
  bookingStatusSchema,
  catalogStatusSchema,
  changePasswordRequestSchema,
  checkInRequestSchema,
  checkInResponseSchema,
  cinemaClusterCreateSchema,
  cinemaClusterListQuerySchema,
  cinemaClusterPageSchema,
  cinemaClusterParamsSchema,
  cinemaClusterPatchSchema,
  cinemaClusterSchema,
  cinemaOptionSchema,
  comboCreateSchema,
  comboDtoSchema,
  comboIdParamSchema,
  comboPageResponseSchema,
  comboPatchSchema,
  createMovieCreateRequestSchema,
  createMoviePatchRequestSchema,
  dayTypeSchema,
  discoveryMovieSchema,
  emailChangeConfirmRequestSchema,
  emailChangeProgressSchema,
  emailChangeRequestSchema,
  errorEnvelopeSchema,
  forgotPasswordRequestSchema,
  genreCreateRequestSchema,
  genrePatchRequestSchema,
  genreSchema,
  googleAccountStatusSchema,
  googleAuthorizationResponseSchema,
  googleCallbackRequestSchema,
  googleCallbackResponseSchema,
  googleLinkStartRequestSchema,
  googleOAuthConfigResponseSchema,
  googleSignInStartRequestSchema,
  healthResponseSchema,
  loginRequestSchema,
  movieDetailSchema,
  operationsReportOptionsResponseSchema,
  operationsReportResponseSchema,
  pageSchema,
  paymentAttemptRequestSchema,
  paymentAttemptSchema,
  posterUploadSignatureResponseSchema,
  simulatedPaymentEventSchema,
  priceTableDtoSchema,
  priceTableIdParamSchema,
  priceTablePageResponseSchema,
  priceTablePatchSchema,
  priceTableWriteSchema,
  publicCinemaClustersQuerySchema,
  publicMovieIdParamSchema,
  publicMoviesQuerySchema,
  publicShowtimesQuerySchema,
  publicSuggestionsQuerySchema,
  registerRequestSchema,
  resendVerificationRequestSchema,
  resetPasswordRequestSchema,
  screeningFormatSchema,
  screeningRoomCreateSchema,
  screeningRoomListQuerySchema,
  screeningRoomPageSchema,
  screeningRoomParamsSchema,
  screeningRoomPatchSchema,
  screeningRoomSchema,
  showtimeCardSchema,
  suggestionSchema,
  timeSlotSchema,
  verifyEmailRequestSchema,
  publishSeatMapSchema,
  seatMapIdempotencyKeySchema,
  seatMapLayoutSchema,
} from "@cinema-booking-system/shared/schemas";

import {
  holdRequest,
  showtimeParamsSchema,
  showtimePatchSchema,
  showtimeTransitionSchema,
  showtimeWriteSchema,
} from "../routes/showtimes.js";
import { bookingSearchInput, operationalBookingsPath } from "../routes/operational-bookings.js";
import { bookingCodeInput, bookingDetailParams } from "../routes/booking-lookup.js";
import { adminCancellationInput, cancelBookingInput } from "../services/booking-cancellation.js";

let zodExtended = false;

/**
 * Register a pure Zod 4 schema imported from @cinema-booking-system/shared (AD-10)
 * regardless of whether it was instantiated before extendZodWithOpenApi(z).
 * @param {OpenAPIRegistry} registry
 * @param {string} refId
 * @param {any} schema
 * @param {Record<string, any>} [extraMetadata]
 */
function registerSharedSchema(registry, refId, schema, extraMetadata) {
  const extended =
    typeof schema.openapi === "function"
      ? extraMetadata
        ? schema.openapi(refId, extraMetadata)
        : schema.openapi(refId)
      : extraMetadata
        ? /** @type {any} */ (z.ZodType.prototype).openapi.call(
            schema,
            refId,
            extraMetadata,
          )
        : /** @type {any} */ (z.ZodType.prototype).openapi.call(schema, refId);
  return registry.register(refId, extended);
}

/**
 * Build the Core Service OpenAPI 3.1.0 specification from shared Zod 4 schemas.
 */
export function buildCoreOpenApiDocument() {
  if (!zodExtended) {
    extendZodWithOpenApi(z);
    zodExtended = true;
  }

  const pricingRoutes = new OpenAPIRegistry();
  const registry = new OpenAPIRegistry([pricingRoutes]);

  const refreshCookieAuth = registry.registerComponent(
    "securitySchemes",
    "RefreshCookieAuth",
    {
      type: "apiKey",
      in: "cookie",
      name: "refresh_token",
      description:
        "Single-use opaque refresh token in HttpOnly, SameSite=Strict, Path=/api/v1/auth cookie (SEC-02).",
    },
  );

  const oauthFlowCookieAuth = registry.registerComponent(
    "securitySchemes",
    "OAuthFlowCookieAuth",
    {
      type: "apiKey",
      in: "cookie",
      name: "google_oauth_flow",
      description:
        "Single-use browser-binding token in HttpOnly, SameSite=Strict, Path=/api/v1/auth, Max-Age=600 cookie (EXT-04, SEC-02).",
    },
  );

  const bearerAuth = registry.registerComponent(
    "securitySchemes",
    "BearerAuth",
    {
      type: "http",
      scheme: "bearer",
      bearerFormat: "JWT",
      description:
        "Short-lived 15-minute HS256 access token held in memory (`SEC-01`).",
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
  const RegisterRequest = registerSharedSchema(
    registry,
    "RegisterRequest",
    registerRequestSchema,
  );
  const ResendVerificationRequest = registerSharedSchema(
    registry,
    "ResendVerificationRequest",
    resendVerificationRequestSchema,
  );
  const VerifyEmailRequest = registerSharedSchema(
    registry,
    "VerifyEmailRequest",
    verifyEmailRequestSchema,
  );
  const LoginRequest = registerSharedSchema(
    registry,
    "LoginRequest",
    loginRequestSchema,
  );
  const ChangePasswordRequest = registerSharedSchema(
    registry,
    "ChangePasswordRequest",
    changePasswordRequestSchema,
  );
  const ForgotPasswordRequest = registerSharedSchema(
    registry,
    "ForgotPasswordRequest",
    forgotPasswordRequestSchema,
  );
  const ResetPasswordRequest = registerSharedSchema(
    registry,
    "ResetPasswordRequest",
    resetPasswordRequestSchema,
  );
  const AuthMessageResponse = registerSharedSchema(
    registry,
    "AuthMessageResponse",
    authMessageResponseSchema,
  );
  const AuthSessionResponse = registerSharedSchema(
    registry,
    "AuthSessionResponse",
    authSessionResponseSchema,
  );
  const CatalogStatus = registerSharedSchema(
    registry,
    "CatalogStatus",
    catalogStatusSchema,
  );
  const Genre = registerSharedSchema(registry, "Genre", genreSchema);
  const GenreCreateRequest = registerSharedSchema(
    registry,
    "GenreCreateRequest",
    genreCreateRequestSchema,
  );
  const GenrePatchRequest = registerSharedSchema(
    registry,
    "GenrePatchRequest",
    genrePatchRequestSchema,
  );
  const GenrePage = registerSharedSchema(
    registry,
    "GenrePage",
    pageSchema(genreSchema),
  );
  const AdminMovie = registerSharedSchema(
    registry,
    "AdminMovie",
    adminMovieSchema,
  );
  const MovieCreateRequest = registerSharedSchema(
    registry,
    "MovieCreateRequest",
    createMovieCreateRequestSchema("cloud"),
  );
  const MoviePatchRequest = registerSharedSchema(
    registry,
    "MoviePatchRequest",
    createMoviePatchRequestSchema("cloud"),
  );
  const AdminMoviePage = registerSharedSchema(
    registry,
    "AdminMoviePage",
    pageSchema(adminMovieSchema),
  );
  const CinemaOption = registerSharedSchema(
    registry,
    "CinemaOption",
    cinemaOptionSchema,
  );
  const CinemaOptionPage = registerSharedSchema(
    registry,
    "CinemaOptionPage",
    pageSchema(CinemaOption),
  );
  const DiscoveryMovie = registerSharedSchema(
    registry,
    "DiscoveryMovie",
    discoveryMovieSchema,
  );
  const DiscoveryMoviePage = registerSharedSchema(
    registry,
    "DiscoveryMoviePage",
    pageSchema(DiscoveryMovie),
  );
  const MovieDetail = registerSharedSchema(
    registry,
    "MovieDetail",
    movieDetailSchema,
  );
  const ShowtimeCard = registerSharedSchema(
    registry,
    "ShowtimeCard",
    showtimeCardSchema,
  );
  const ShowtimeCardPage = registerSharedSchema(
    registry,
    "ShowtimeCardPage",
    pageSchema(ShowtimeCard),
  );
  const Suggestion = registerSharedSchema(
    registry,
    "Suggestion",
    suggestionSchema,
  );
  const SuggestionsResponse = registerSharedSchema(
    registry,
    "SuggestionsResponse",
    z.strictObject({
      items: z.array(Suggestion),
    }),
  );

  const originHeadersSchema = z.object({
    Origin: z.url().optional(),
    Referer: z.url().optional(),
  });

  const jsonError = (description) => ({
    description,
    content: {
      "application/json": { schema: ErrorEnvelope },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/health",
    operationId: "getCoreHealth",
    tags: ["Operations"],
    summary: "Check Core service and database readiness",
    description:
      "Runs a lightweight PostgreSQL connectivity probe and returns 200 when ready or 503 when degraded.",
    security: [],
    responses: {
      200: {
        description: "Core service and PostgreSQL database are healthy.",
        content: {
          "application/json": { schema: HealthResponse },
        },
      },
      400: jsonError("Malformed request."),
      503: {
        description: "Core database connectivity check failed.",
        content: {
          "application/json": { schema: HealthResponse },
        },
      },
    },
  });

  const AccountBookingStatus = registerSharedSchema(
    registry,
    "AccountBookingStatus",
    bookingStatusSchema,
  );
  const EmailChangeProgress = registerSharedSchema(
    registry,
    "EmailChangeProgress",
    emailChangeProgressSchema,
  );
  const GoogleAccountStatus = registerSharedSchema(
    registry,
    "GoogleAccountStatus",
    googleAccountStatusSchema,
  );
  const AccountProfile = registerSharedSchema(
    registry,
    "AccountProfile",
    accountProfileSchema.extend({ googleAccount: GoogleAccountStatus }),
  );
  const AccountProfilePatch = registerSharedSchema(
    registry,
    "AccountProfilePatch",
    accountProfilePatchSchema,
  );
  const BookingHistoryItem = registerSharedSchema(
    registry,
    "BookingHistoryItem",
    bookingHistoryItemSchema,
  );
  const BookingHistoryPage = registerSharedSchema(
    registry,
    "BookingHistoryPage",
    pageSchema(BookingHistoryItem),
  );
  const EmailChangeRequest = registerSharedSchema(
    registry,
    "EmailChangeRequest",
    emailChangeRequestSchema,
  );
  const EmailChangeConfirmRequest = registerSharedSchema(
    registry,
    "EmailChangeConfirmRequest",
    emailChangeConfirmRequestSchema,
  );

  const accountCommon = {
    tags: ["Customer Account"],
    security: [{ [bearerAuth.name]: [] }],
  };
  const accountNoStore = {
    "Cache-Control": {
      description: "Private customer response must never be cached.",
      schema: { type: /** @type {const} */ ("string"), example: "no-store" },
    },
  };
  const accountError = (description) => ({
    ...jsonError(description),
    headers: accountNoStore,
  });
  const accountRateLimit = {
    ...accountError("Rate limit exceeded."),
    headers: {
      ...accountNoStore,
      "Retry-After": {
        description: "Seconds until the caller may retry.",
        schema: { type: /** @type {const} */ ("integer") },
      },
    },
  };
  const accountBaseErrors = {
    401: accountError("Missing, expired, or revoked Customer credentials."),
    403: accountError("Customer role required (or email change unavailable for Google-only accounts)."),
    429: accountRateLimit,
    500: accountError("Unexpected internal server error."),
  };
  const accountWriteErrors = {
    ...accountBaseErrors,
    400: accountError("Invalid Content-Type or malformed JSON."),
    413: accountError("Request payload exceeds configured limit."),
    422: accountError("Request validation failed."),
  };
  const accountBookingsOpenApiQuery = z.object({
    page: z.number().int().min(1).default(1).optional(),
    pageSize: z.number().int().min(1).max(100).default(20).optional(),
    status: AccountBookingStatus.optional(),
    dateFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("Inclusive Asia/Ho_Chi_Minh start calendar date (YYYY-MM-DD)."),
    dateTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("Inclusive Asia/Ho_Chi_Minh end calendar date (YYYY-MM-DD)."),
  });

  registry.registerPath({
    ...accountCommon,
    method: "get",
    path: "/api/v1/account/profile",
    operationId: "getCustomerProfile",
    summary: "Read current Customer profile (ACC-01)",
    description:
      "Returns the authenticated Customer's allowlisted profile fields and any live unexpired pending email-change progress for the current session version with Cache-Control: no-store.",
    responses: {
      ...accountBaseErrors,
      200: {
        description: "Authenticated Customer profile.",
        headers: accountNoStore,
        content: {
          "application/json": {
            schema: AccountProfile,
            example: {
              fullName: "An Nguyen",
              email: "an@example.test",
              emailVerified: true,
              phone: null,
              canChangeEmail: true,
              pendingEmailChange: null,
              googleAccount: {
                linked: false,
                linkedAt: null,
                canLink: true,
              },
            },
          },
        },
      },
    },
  });

  registry.registerPath({
    ...accountCommon,
    method: "patch",
    path: "/api/v1/account/profile",
    operationId: "updateCustomerProfile",
    summary: "Update Customer fullName and/or phone (ACC-02)",
    description:
      "Updates trimmed fullName (1–150 chars) and/or normalized optional phone (null clears phone). Missing fields are preserved and prior booking contact snapshots remain untouched.",
    request: {
      body: {
        required: true,
        description: "Permitted profile fields to update.",
        content: {
          "application/json": {
            schema: AccountProfilePatch,
            example: { fullName: "An Nguyen", phone: "+84901234567" },
          },
        },
      },
    },
    responses: {
      ...accountWriteErrors,
      200: {
        description: "Updated Customer profile.",
        headers: accountNoStore,
        content: {
          "application/json": {
            schema: AccountProfile,
          },
        },
      },
    },
  });

  registry.registerPath({
    ...accountCommon,
    method: "get",
    path: "/api/v1/account/bookings",
    operationId: "listCustomerBookings",
    summary: "List authenticated Customer's own booking history (ACC-03)",
    description:
      "Returns a paginated list strictly scoped to the authenticated Customer, sorted by showtime start descending then booking ID descending, with optional status and Asia/Ho_Chi_Minh calendar date range filters.",
    request: {
      query: accountBookingsOpenApiQuery,
    },
    responses: {
      ...accountBaseErrors,
      422: accountError("Invalid query parameter, reversed date range, or unsupported filter."),
      200: {
        description: "Paginated owned booking history (never includes bookingCode).",
        headers: accountNoStore,
        content: {
          "application/json": {
            schema: BookingHistoryPage,
            example: {
              items: [
                {
                  id: "00000000-0000-4000-8000-000000000006",
                  movieTitle: "River",
                  cinemaName: "Riverside",
                  scheduledStart: "2026-12-20T12:00:00.000Z",
                  seatLabels: ["A5", "A6"],
                  totalVnd: 180000,
                  status: "confirmed",
                },
              ],
              page: 1,
              pageSize: 20,
              totalItems: 1,
            },
          },
        },
      },
    },
  });

  registry.registerPath({
    ...accountCommon,
    method: "post",
    path: "/api/v1/account/email-changes",
    operationId: "requestCustomerEmailChange",
    summary: "Initiate verified dual-mailbox email change (ACC-04)",
    description:
      "Verifies the Customer's current local password, enforces a 60-second cooldown and 5 requests per rolling hour, replaces any existing open request, and enqueues independent 30-minute confirmation proofs to both current and proposed mailboxes (BR-111).",
    request: {
      body: {
        required: true,
        description: "Proposed new email and current local password.",
        content: {
          "application/json": {
            schema: EmailChangeRequest,
            example: {
              newEmail: "new@example.test",
              currentPassword: "<user input>",
            },
          },
        },
      },
    },
    responses: {
      ...accountWriteErrors,
      202: {
        description: "Dual-mailbox confirmation request accepted.",
        headers: accountNoStore,
        content: {
          "application/json": {
            schema: EmailChangeProgress,
            example: {
              status: "pending",
              expiresAt: "2026-12-20T12:30:00.000Z",
              confirmed: { current: false, proposed: false },
            },
          },
        },
      },
      409: accountError("Proposed email address is already registered (CONFLICT)."),
    },
  });

  registry.registerPath({
    ...accountCommon,
    method: "post",
    path: "/api/v1/account/email-changes/confirm",
    operationId: "confirmCustomerEmailChange",
    summary: "Confirm one mailbox proof of an email change (ACC-05)",
    description:
      "Accepts either mailbox proof once in either order for the signed-in Customer. On the second confirmation, rechecks uniqueness (409 CONFLICT), updates the verified email, increments session_version, revokes all active sessions and proofs, clears the refresh cookie, and queues completion notices to both addresses.",
    request: {
      body: {
        required: true,
        description: "Single-use confirmation proof extracted from the email fragment.",
        content: {
          "application/json": {
            schema: EmailChangeConfirmRequest,
            example: { proof: "<one-time proof>" },
          },
        },
      },
    },
    responses: {
      ...accountWriteErrors,
      200: {
        description: "Mailbox confirmation recorded (pending after first, completed after second).",
        headers: accountNoStore,
        content: {
          "application/json": {
            schema: EmailChangeProgress,
            example: {
              status: "completed",
              expiresAt: "2026-12-20T12:30:00.000Z",
              confirmed: { current: true, proposed: true },
            },
          },
        },
      },
      409: accountError("Proposed email became unavailable before final confirmation (CONFLICT)."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/register",
    operationId: "registerCustomer",
    tags: ["Authentication"],
    summary: "Register a Guest as an unverified Customer (DEC-03, BR-98)",
    description:
      "Accepts fullName and email without a password field, creates or refreshes an unverified Customer verification proof, enqueues an encrypted outbox verification email, and always returns non-enumerating 202 guidance.",
    security: [],
    request: {
      body: {
        required: true,
        description: "Customer registration request.",
        content: {
          "application/json": { schema: RegisterRequest },
        },
      },
    },
    responses: {
      202: {
        description: "Registration request accepted with non-enumerating verification guidance.",
        content: {
          "application/json": { schema: AuthMessageResponse },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Request body failed schema validation."),
      429: jsonError("IP or shared email rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/resend-verification",
    operationId: "resendVerificationEmail",
    tags: ["Authentication"],
    summary: "Resend verification email for an unverified Customer (BR-98)",
    description:
      "Reissues a single-use 24-hour verification proof, supersedes prior pending outbox jobs, shares cooldown/hourly rate limits with /register, and returns uniform non-enumerating 202 guidance.",
    security: [],
    request: {
      body: {
        required: true,
        description: "Verification email resend request.",
        content: {
          "application/json": { schema: ResendVerificationRequest },
        },
      },
    },
    responses: {
      202: {
        description: "Resend request accepted with non-enumerating guidance.",
        content: {
          "application/json": { schema: AuthMessageResponse },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Request body failed schema validation."),
      429: jsonError("IP or shared email rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/verify-email",
    operationId: "verifyEmailAndSetPassword",
    tags: ["Authentication"],
    summary: "Verify Customer or operational invitation proof and set initial password (BR-98, BR-100)",
    description:
      "Atomically validates and consumes the 24-hour verification token, enforces 8–72 UTF-8 byte password rules without matching email/fullName, activates the account, and does not auto-login.",
    security: [],
    request: {
      body: {
        required: true,
        description: "Verification token and initial password setup payload.",
        content: {
          "application/json": { schema: VerifyEmailRequest },
        },
      },
    },
    responses: {
      200: {
        description: "Email verified and initial password set.",
        content: {
          "application/json": { schema: AuthMessageResponse },
        },
      },
      400: jsonError("Invalid Content-Type, malformed JSON, or invalid/expired/used verification token."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Password failed length or identity-match validation (token left unconsumed)."),
      429: jsonError("Verification attempt rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/login",
    operationId: "loginWithCredentials",
    tags: ["Authentication"],
    summary: "Sign in with email and password (FR-10, UC-08, SEC-01, SEC-02)",
    description:
      "Authenticates a verified, unlocked user via timing-consistent bcrypt verification, issues a 15-minute HS256 access token plus allowlisted user DTO, and sets a single-use HttpOnly SameSite=Strict refresh_token cookie.",
    security: [],
    request: {
      body: {
        required: true,
        description: "Email and non-empty password credentials (1–72 UTF-8 bytes).",
        content: {
          "application/json": { schema: LoginRequest },
        },
      },
    },
    responses: {
      200: {
        description: "Authenticated session issued with Cache-Control: no-store and refresh_token cookie.",
        content: {
          "application/json": { schema: AuthSessionResponse },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Invalid credentials or unverified account (uniform AUTH_INVALID_CREDENTIALS)."),
      403: jsonError("Account is locked (AUTH_ACCOUNT_LOCKED, disclosed only after password match)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Email or password bounds validation failed."),
      429: jsonError("IP or (IP, email) login rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/refresh",
    operationId: "refreshSession",
    tags: ["Authentication"],
    summary: "Rotate single-use refresh cookie and renew access token (SEC-02, SEC-05)",
    description:
      "Validates Origin (or Referer if Origin is absent), checks live account state, and atomically rotates the single-use refresh_token cookie without any server-side grace window. Replaying a rotated or revoked token revokes the entire session family.",
    security: [{ [refreshCookieAuth.name]: [] }],
    request: {
      headers: originHeadersSchema,
    },
    responses: {
      200: {
        description: "Refresh cookie rotated and new 15-minute access token issued.",
        content: {
          "application/json": { schema: AuthSessionResponse },
        },
      },
      401: jsonError("Missing/invalid/expired refresh token, revoked session, or refresh token reuse detected."),
      403: jsonError("Untrusted or missing Origin/Referer header (AUTH_ORIGIN_FORBIDDEN)."),
      429: jsonError("Refresh IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/logout",
    operationId: "logoutSession",
    tags: ["Authentication"],
    summary: "Revoke active refresh token family and clear cookie (UC-08, SEC-02, SEC-05)",
    description:
      "Validates Origin (or Referer if Origin is absent), revokes all active tokens in the cookie's family_id with revoked_reason='logout' when present, clears refresh_token (Max-Age=0), and returns 204 No Content.",
    security: [{ [refreshCookieAuth.name]: [] }],
    request: {
      headers: originHeadersSchema,
    },
    responses: {
      204: {
        description: "Session family revoked (if present) and refresh_token cookie cleared.",
      },
      403: jsonError("Untrusted or missing Origin/Referer header (AUTH_ORIGIN_FORBIDDEN)."),
      429: jsonError("Logout IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/change-password",
    operationId: "changePassword",
    tags: ["Authentication"],
    summary: "Change local password for an authenticated account (CRD-01, BR-109, SEC-02)",
    description:
      "Verifies the caller's current local password and new password policy (8–72 UTF-8 bytes, distinct from email, full name, and current password), atomically updates the hash, increments session_version, revokes all active refresh token families and outstanding password_reset proofs, enqueues credential_change_notice (password_changed), and clears the refresh_token cookie.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      body: {
        required: true,
        description: "Current password and compliant replacement password.",
        content: {
          "application/json": { schema: ChangePasswordRequest },
        },
      },
    },
    responses: {
      200: {
        description: "Password changed, all sessions and open reset proofs revoked, and refresh_token cookie cleared.",
        content: {
          "application/json": { schema: AuthMessageResponse },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing/invalid/expired/revoked bearer token or incorrect currentPassword."),
      403: jsonError("Account has no local password (Google-only account)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("New password failed policy, identity-match, or distinctness validation."),
      429: jsonError("IP or userId password-change rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/forgot-password",
    operationId: "requestPasswordReset",
    tags: ["Authentication"],
    summary: "Request a single-use password reset email (CRD-02, BR-110, SEC-08)",
    description:
      "Enumeration-resistant password recovery entry point. Always returns uniform 202 Accepted with generic guidance for syntactically valid emails within durable rolling rate limits (60s cooldown, 5/h email, 20/h IP), issuing a single-use 30-minute proof only for verified, unlocked Customer, Staff, and Manager accounts with a local password (Admin recovery is operator-only).",
    security: [],
    request: {
      body: {
        required: true,
        description: "Email address requesting password recovery.",
        content: {
          "application/json": { schema: ForgotPasswordRequest },
        },
      },
    },
    responses: {
      202: {
        description: "Generic check-email guidance returned without disclosing account existence or role.",
        content: {
          "application/json": { schema: AuthMessageResponse },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Malformed email address or unknown JSON fields."),
      429: jsonError("Rolling 60s email cooldown, 5/h email, or 20/h IP recovery limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/reset-password",
    operationId: "resetPassword",
    tags: ["Authentication"],
    summary: "Redeem a single-use password reset proof and set a new password (CRD-03, BR-110, SEC-02)",
    description:
      "Validates a single-use 30-minute password_reset proof submitted in a POST JSON body, enforces 8–72 UTF-8 byte password policy and identity-match rules (returning 422 without consuming a valid proof), atomically updates the password, increments session_version, revokes all active refresh families and open reset proofs, enqueues credential_change_notice (password_reset), clears refresh_token, and requires fresh sign-in.",
    security: [],
    request: {
      body: {
        required: true,
        description: "Opaque password reset proof token and compliant new password.",
        content: {
          "application/json": { schema: ResetPasswordRequest },
        },
      },
    },
    responses: {
      200: {
        description: "Password reset completed, all active sessions revoked, and refresh_token cookie cleared (no auto-login).",
        content: {
          "application/json": { schema: AuthMessageResponse },
        },
      },
      400: jsonError("Invalid Content-Type, malformed JSON, or invalid/expired/used/revoked/stale reset proof (AUTH_VERIFICATION_INVALID)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Token bounds or newPassword policy/identity-match validation failed (valid proof left unconsumed)."),
      429: jsonError("Per-IP password reset redemption rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  const GoogleOAuthConfigResponse = registerSharedSchema(
    registry,
    "GoogleOAuthConfigResponse",
    googleOAuthConfigResponseSchema,
  );
  const GoogleSignInStartRequest = registerSharedSchema(
    registry,
    "GoogleSignInStartRequest",
    googleSignInStartRequestSchema,
  );
  const GoogleLinkStartRequest = registerSharedSchema(
    registry,
    "GoogleLinkStartRequest",
    googleLinkStartRequestSchema,
  );
  const GoogleAuthorizationResponse = registerSharedSchema(
    registry,
    "GoogleAuthorizationResponse",
    googleAuthorizationResponseSchema,
  );
  const GoogleCallbackRequest = registerSharedSchema(
    registry,
    "GoogleCallbackRequest",
    googleCallbackRequestSchema,
  );
  const GoogleCallbackResponse = registerSharedSchema(
    registry,
    "GoogleCallbackResponse",
    googleCallbackResponseSchema,
  );

  const oauthSetFlowCookieHeaders = {
    ...accountNoStore,
    "Set-Cookie": {
      description:
        "Sets HttpOnly, SameSite=Strict, Path=/api/v1/auth, Max-Age=600 google_oauth_flow browser-binding cookie.",
      schema: { type: /** @type {const} */ ("string") },
    },
  };
  const oauthCallbackHeaders = {
    ...accountNoStore,
    "Set-Cookie": {
      description:
        "Always clears google_oauth_flow (Max-Age=0). Also issues refresh_token on sign_in success; preserves refresh_token untouched on link.",
      schema: { type: /** @type {const} */ ("string") },
    },
  };

  registry.registerPath({
    method: "get",
    path: "/api/v1/auth/google/config",
    operationId: "getGoogleOAuthConfig",
    tags: ["Authentication"],
    summary: "Check runtime Google OAuth availability (OAU-00, EXT-04, AD-11)",
    description:
      "Returns { enabled: boolean } reflecting Core's runtime Google OAuth configuration with Cache-Control: no-store and zero secrets or client identifiers.",
    security: [],
    responses: {
      200: {
        description: "Runtime Google OAuth availability flag.",
        headers: accountNoStore,
        content: {
          "application/json": { schema: GoogleOAuthConfigResponse },
        },
      },
      429: accountRateLimit,
      500: accountError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/google/start",
    operationId: "startGoogleSignIn",
    tags: ["Authentication"],
    summary: "Initiate Customer Google OIDC sign-in with PKCE S256 (OAU-01, EXT-04)",
    description:
      "Validates trusted Origin and strict empty JSON body, persists a 10-minute browser-bound PKCE S256 oauth_flows row, sets google_oauth_flow cookie, and returns Google's authorizationUrl.",
    security: [],
    request: {
      headers: originHeadersSchema,
      body: {
        required: true,
        description: "Strict empty JSON object {}.",
        content: {
          "application/json": { schema: GoogleSignInStartRequest },
        },
      },
    },
    responses: {
      200: {
        description: "Google OIDC authorization URL issued with google_oauth_flow cookie.",
        headers: oauthSetFlowCookieHeaders,
        content: {
          "application/json": { schema: GoogleAuthorizationResponse },
        },
      },
      400: accountError("Invalid Content-Type or malformed JSON."),
      403: accountError("Untrusted or missing Origin/Referer header (AUTH_ORIGIN_FORBIDDEN)."),
      413: accountError("Request payload exceeds configured limit."),
      422: accountError("Unexpected request fields rejected."),
      429: accountRateLimit,
      500: accountError("Unexpected internal server error."),
      503: accountError("Google OAuth is disabled or discovery is unavailable (AUTH_OAUTH_UNAVAILABLE)."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/google/link/start",
    operationId: "startGoogleAccountLink",
    tags: ["Authentication"],
    summary: "Initiate explicit Customer Google account linking after current-password confirmation (OAU-02, BR-104)",
    description:
      "Requires an authenticated verified Customer with a local password, trusted Origin, verified currentPassword, and live unrevoked refresh_token cookie. Persists a 10-minute link oauth_flows row bound to target_user_id, session_version, and refresh_family_id while preserving refresh_token.",
    security: [
      { [bearerAuth.name]: [], [refreshCookieAuth.name]: [] },
    ],
    request: {
      headers: originHeadersSchema,
      body: {
        required: true,
        description: "Current local password confirmation.",
        content: {
          "application/json": { schema: GoogleLinkStartRequest },
        },
      },
    },
    responses: {
      200: {
        description: "Google OIDC authorization URL issued with google_oauth_flow cookie while preserving refresh_token.",
        headers: oauthSetFlowCookieHeaders,
        content: {
          "application/json": { schema: GoogleAuthorizationResponse },
        },
      },
      400: accountError("Invalid Content-Type or malformed JSON."),
      401: accountError("Wrong currentPassword (AUTH_INVALID_CREDENTIALS) or revoked/missing refresh session (AUTH_SESSION_REVOKED)."),
      403: accountError("Customer with local password required (AUTH_FORBIDDEN) or untrusted Origin (AUTH_ORIGIN_FORBIDDEN)."),
      409: accountError("Customer already has a linked Google identity (AUTH_OAUTH_LINK_CONFLICT)."),
      413: accountError("Request payload exceeds configured limit."),
      422: accountError("Invalid currentPassword bounds or unknown fields."),
      429: accountRateLimit,
      500: accountError("Unexpected internal server error."),
      503: accountError("Google OAuth is disabled or discovery is unavailable (AUTH_OAUTH_UNAVAILABLE)."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/auth/google/callback",
    operationId: "completeGoogleOAuth",
    tags: ["Authentication"],
    summary: "Complete single-use Google OIDC sign-in or explicit account linking (OAU-03, BR-104, QAS-22)",
    description:
      "Validates trusted Origin, atomically consumes and scrubs the single-use browser-bound oauth_flows row before token exchange, verifies ID-token signature/JWKS, iss, aud, exp, nonce, and boolean email_verified === true, discards Google tokens, and completes sign_in or explicit link.",
    security: [
      { [oauthFlowCookieAuth.name]: [] },
      { [oauthFlowCookieAuth.name]: [], [refreshCookieAuth.name]: [] },
    ],
    request: {
      headers: originHeadersSchema,
      body: {
        required: true,
        description:
          "Either { state, code, iss? } on consent success or { state, error, iss? } on cancellation/provider error (optional RFC 9207 iss forwarded when returned by Google).",
        content: {
          "application/json": { schema: GoogleCallbackRequest },
        },
      },
    },
    responses: {
      200: {
        description: "Google sign-in session issued (sign_in) or Google identity linked preserving active session (link).",
        headers: oauthCallbackHeaders,
        content: {
          "application/json": { schema: GoogleCallbackResponse },
        },
      },
      400: accountError("User cancelled Google consent (AUTH_OAUTH_CANCELLED) or malformed JSON."),
      401: accountError("Invalid/expired/replayed OAuth flow or ID token (AUTH_OAUTH_INVALID), or revoked linking session (AUTH_SESSION_REVOKED)."),
      403: accountError("Ineligible sign-in, local email collision, non-authoritative email (AUTH_OAUTH_INELIGIBLE), or untrusted Origin (AUTH_ORIGIN_FORBIDDEN)."),
      409: accountError("Mismatched verified email, duplicate Google subject, or already-linked Customer (AUTH_OAUTH_LINK_CONFLICT)."),
      413: accountError("Request payload exceeds configured limit."),
      422: accountError("Invalid callback payload shape or unknown fields."),
      429: accountRateLimit,
      500: accountError("Unexpected internal server error."),
      503: accountError("Google OAuth disabled or upstream timeout/outage (AUTH_OAUTH_UNAVAILABLE)."),
    },
  });

  const adminBearer = registry.registerComponent("securitySchemes", "AdminBearerAuth", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description: "Core access token for a user with the Admin role.",
  });
  const cluster = registerSharedSchema(registry, "CinemaCluster", cinemaClusterSchema);
  const clusterPage = registerSharedSchema(registry, "CinemaClusterPage", cinemaClusterPageSchema);
  const createCluster = registerSharedSchema(registry, "CinemaClusterCreate", cinemaClusterCreateSchema);
  const patchCluster = registerSharedSchema(registry, "CinemaClusterPatch", cinemaClusterPatchSchema);
  const clusterPath = "/api/v1/admin/cinema-clusters";
  const clusterDetailPath = clusterPath + "/{clusterId}";
  const exampleCluster = {
    id: "00000000-0000-4000-8000-000000000002",
    name: "Riverside",
    location: "District 7",
    status: "active",
  };
  const clusterCommon = {
    tags: ["Cinema configuration"],
    security: [{ [adminBearer.name]: [] }],
  };
  const clusterErrors = {
    401: jsonError("Missing, invalid or revoked credentials."),
    403: jsonError("Admin role required."),
    422: jsonError("Request validation failed."),
    429: jsonError("Rate limit exceeded."),
    500: jsonError("Unexpected internal server error."),
  };
  const clusterDetailErrors = {
    ...clusterErrors,
    404: jsonError("Cinema cluster not found."),
  };
  const clusterWriteErrors = {
    400: jsonError("Invalid Content-Type or malformed JSON."),
    413: jsonError("Request payload exceeds configured limit."),
  };
  const adminUser = registerSharedSchema(registry, "AdminUser", adminUserSchema);
  const adminUserPage = registerSharedSchema(registry, "AdminUserPage", pageSchema(adminUserSchema));
  const adminUserPath = "/api/v1/admin/users";
  const adminUserCommon = { ...clusterCommon, tags: ["User administration"] };
  registry.registerPath({
    ...adminUserCommon,
    method: "get",
    path: adminUserPath,
    operationId: "listAdminUsers",
    summary: "List user accounts (ADM-25)",
    request: { query: adminUserListQuerySchema },
    responses: {
      ...clusterErrors,
      200: { description: "Filtered page of account summaries.", content: { "application/json": { schema: adminUserPage } } },
    },
  });
  registry.registerPath({
    ...adminUserCommon,
    method: "get",
    path: `${adminUserPath}/{userId}`,
    operationId: "getAdminUser",
    summary: "Read a user account (ADM-26)",
    request: { params: adminUserParamsSchema },
    responses: {
      ...clusterErrors,
      404: jsonError("User not found."),
      200: { description: "Current account summary.", content: { "application/json": { schema: adminUser } } },
    },
  });

  const inviteUserBody = registerSharedSchema(registry, "InviteUser", adminUserInviteSchema);
  const patchUserBody = registerSharedSchema(registry, "AdminUserPatch", adminUserPatchSchema);
  for (const command of [
    { method: "post", path: `${adminUserPath}/invitations`, operationId: "inviteOperationalUser",
      summary: "Invite Staff or Manager (ADM-27)", success: 201, body: inviteUserBody, hasTarget: false },
    { method: "post", path: `${adminUserPath}/{userId}/invitations/resend`, operationId: "resendOperationalInvitation",
      summary: "Replace a pending invitation (ADM-28)", success: 202, body: adminUserResendSchema, hasTarget: true },
    { method: "patch", path: `${adminUserPath}/{userId}`, operationId: "updateAdminUser",
      summary: "Update permitted user fields (ADM-29)", success: 200, body: patchUserBody, hasTarget: true },
  ]) {
    registry.registerPath({
      ...adminUserCommon,
      method: /** @type {"post"|"patch"} */ (command.method),
      path: command.path,
      operationId: command.operationId,
      summary: command.summary,
      request: {
        ...(command.hasTarget ? { params: adminUserParamsSchema } : {}),
        headers: adminUserCommandHeadersSchema,
        body: { required: true, content: { "application/json": { schema: command.body } } },
      },
      responses: {
        ...clusterErrors,
        400: jsonError("Invalid Content-Type or malformed JSON."),
        ...(command.hasTarget ? { 404: jsonError("User not found.") } : {}),
        409: jsonError("Account operation or idempotency conflict."),
        413: jsonError("Request payload exceeds configured limit."),
        429: { ...jsonError("Rate limit exceeded."), headers: {
          "Retry-After": { schema: { type: "integer", minimum: 1 } },
        } },
        [command.success]: {
          description: command.success === 200 ? "Updated account." : "Invitation accepted for delivery.",
          ...(command.success === 201 ? { headers: { Location: { schema: { type: "string" } } } } : {}),
          content: { "application/json": { schema: adminUser } },
        },
      },
    });
  }

  registry.registerPath({
    ...clusterCommon,
    method: "get",
    path: clusterPath,
    operationId: "listCinemaClusters",
    summary: "List cinema clusters (ADM-01)",
    description: "Matching clusters ordered by name then ID. Omit status to include both archive states.",
    request: { query: cinemaClusterListQuerySchema },
    responses: {
      ...clusterErrors,
      200: {
        description: "A page of cinema clusters.",
        content: {
          "application/json": {
            schema: clusterPage,
            example: { items: [exampleCluster], page: 1, pageSize: 20, totalItems: 1 },
          },
        },
      },
    },
  });
  registry.registerPath({
    ...clusterCommon,
    method: "post",
    path: clusterPath,
    operationId: "createCinemaCluster",
    summary: "Create a cinema cluster (ADM-02)",
    request: {
      body: {
        required: true,
        content: {
          "application/json": {
            schema: createCluster, example: { name: exampleCluster.name, location: exampleCluster.location },
          },
        },
      },
    },
    responses: {
      ...clusterErrors,
      ...clusterWriteErrors,
      201: {
        description: "Created an active cluster.",
        content: { "application/json": { schema: cluster, example: exampleCluster } },
      },
    },
  });
  registry.registerPath({
    ...clusterCommon,
    method: "get",
    path: clusterDetailPath,
    operationId: "getCinemaCluster",
    summary: "Read a cinema cluster (ADM-03)",
    request: { params: cinemaClusterParamsSchema },
    responses: {
      ...clusterDetailErrors,
      200: {
        description: "An active or archived cluster.",
        content: { "application/json": { schema: cluster, example: exampleCluster } },
      },
    },
  });
  registry.registerPath({
    ...clusterCommon,
    method: "patch",
    path: clusterDetailPath,
    operationId: "updateCinemaCluster",
    summary: "Edit, archive or restore a cinema cluster (ADM-04)",
    request: {
      params: cinemaClusterParamsSchema,
      body: {
        required: true,
        content: { "application/json": { schema: patchCluster, example: { status: "archived" } } },
      },
    },
    responses: {
      ...clusterDetailErrors,
      ...clusterWriteErrors,
      200: {
        description: "Updated cinema cluster.",
        content: { "application/json": { schema: cluster, example: { ...exampleCluster, status: "archived" } } },
      },
      409: jsonError("CATALOG_IN_USE when a showtime is on sale or in progress."),
    },
  });

  const room = registerSharedSchema(registry, "ScreeningRoom", screeningRoomSchema);
  const roomPage = registerSharedSchema(registry, "ScreeningRoomPage", screeningRoomPageSchema);
  const createRoom = registerSharedSchema(registry, "ScreeningRoomCreate", screeningRoomCreateSchema);
  const patchRoom = registerSharedSchema(registry, "ScreeningRoomPatch", screeningRoomPatchSchema);
  const roomCollectionPath = clusterDetailPath + "/rooms";
  const roomDetailPath = "/api/v1/admin/rooms/{roomId}";
  const exampleRoom = {
    id: "00000000-0000-4000-8000-000000000004",
    cinemaClusterId: exampleCluster.id,
    name: "Room 1",
    status: "active",
    currentLayoutVersion: 2,
    schedulable: true,
  };
  const unpublishedRoom = { ...exampleRoom, currentLayoutVersion: null, schedulable: false };
  const roomErrors = { ...clusterErrors, 404: jsonError("Screening room not found.") };
  registry.registerPath({
    ...clusterCommon,
    method: "get",
    path: roomCollectionPath,
    operationId: "listScreeningRooms",
    summary: "List screening rooms (ADM-05)",
    description: "Rooms of the specified cluster ordered by name then ID. Omit status to include both archive states.",
    request: { params: cinemaClusterParamsSchema, query: screeningRoomListQuerySchema },
    responses: {
      ...clusterDetailErrors,
      200: {
        description: "A page of screening rooms.",
        content: {
          "application/json": {
            schema: roomPage,
            example: { items: [exampleRoom], page: 1, pageSize: 20, totalItems: 1 },
          },
        },
      },
    },
  });

  registry.registerPath({
    ...clusterCommon,
    method: "post",
    path: roomCollectionPath,
    operationId: "createScreeningRoom",
    summary: "Create a screening room (ADM-06)",
    request: {
      params: cinemaClusterParamsSchema,
      body: {
        required: true,
        content: { "application/json": { schema: createRoom, example: { name: exampleRoom.name } } },
      },
    },
    responses: {
      ...clusterDetailErrors,
      ...clusterWriteErrors,
      201: {
        description: "Created an active room without a published layout.",
        content: { "application/json": { schema: room, example: unpublishedRoom } },
      },
      409: jsonError("CONFLICT when the name already exists in this cluster."),
    },
  });

  registry.registerPath({
    ...clusterCommon,
    method: "get",
    path: roomDetailPath,
    operationId: "getScreeningRoom",
    summary: "Read a screening room (ADM-07)",
    request: { params: screeningRoomParamsSchema },
    responses: {
      ...roomErrors,
      200: {
        description: "Room with its stored parent and effective scheduling readiness.",
        content: { "application/json": { schema: room, example: exampleRoom } },
      },
    },
  });

  registry.registerPath({
    ...clusterCommon,
    method: "patch",
    path: roomDetailPath,
    operationId: "updateScreeningRoom",
    summary: "Edit, archive or restore a screening room (ADM-08)",
    request: {
      params: screeningRoomParamsSchema,
      body: {
        required: true,
        content: { "application/json": { schema: patchRoom, example: { status: "active" } } },
      },
    },
    responses: {
      ...roomErrors,
      ...clusterWriteErrors,
      200: {
        description: "Updated room. The parent cluster remains fixed.",
        content: { "application/json": { schema: room, example: exampleRoom } },
      },
      409: jsonError("CONFLICT for a duplicate room name. CATALOG_IN_USE when a showtime is on sale or in progress."),
    },
  });

  const seatMapLayout = registerSharedSchema(registry, "SeatMapLayout", seatMapLayoutSchema);
  const publishSeatMap = registerSharedSchema(registry, "PublishSeatMap", publishSeatMapSchema);
  const seatMapPath = roomDetailPath + "/seat-map";
  const exampleSeats = [{
    rowLabel: "A", seatNumber: 5, label: "A5", segmentIndex: 0, segmentOrder: 0,
    gridX: 0, gridY: 0, seatType: "regular", coupleGroup: null,
  }];
  const exampleLayout = { roomId: exampleRoom.id, currentVersion: 2, seats: exampleSeats };

  registry.registerPath({
    ...clusterCommon,
    method: "get",
    path: seatMapPath,
    operationId: "getRoomSeatMap",
    summary: "Read the current seat map (ADM-09)",
    request: { params: screeningRoomParamsSchema },
    responses: {
      ...roomErrors,
      200: {
        description: "The current layout. Before first publication currentVersion is null and seats is empty.",
        content: { "application/json": { schema: seatMapLayout, example: exampleLayout } },
      },
    },
  });

  registry.registerPath({
    ...clusterCommon,
    method: "post",
    path: seatMapPath + "/versions",
    operationId: "publishRoomSeatMap",
    summary: "Publish a seat-map version (ADM-10)",
    description: "Use null expectedVersion for first publication. Authorized identical retries within 24 hours replay the original outcome.",
    request: {
      params: screeningRoomParamsSchema,
      headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }),
      body: {
        required: true,
        content: {
          "application/json": { schema: publishSeatMap, example: { expectedVersion: 2, seats: exampleSeats } },
        },
      },
    },
    responses: {
      ...roomErrors,
      ...clusterWriteErrors,
      400: jsonError("Missing or invalid Idempotency-Key, invalid Content-Type or malformed JSON."),
      201: {
        description: "Published layout or original successful result for an identical replay.",
        content: { "application/json": { schema: seatMapLayout, example: { ...exampleLayout, currentVersion: 3 } } },
      },
      409: {
        ...jsonError("LAYOUT_VERSION_CONFLICT for a stale version, IDEMPOTENCY_CONFLICT for a changed replay, or OPERATION_PENDING for an in-flight duplicate."),
        headers: { "Retry-After": { description: "Seconds to wait on OPERATION_PENDING.", schema: { type: "integer", minimum: 1 } } },
      },
    },
  });

  const adminGenresQuerySchema = z.object({
    page: z.number().int().min(1).default(1).optional(),
    pageSize: z.number().int().min(1).max(100).default(20).optional(),
    q: z.string().min(1).max(100).optional(),
  });

  const adminMoviesQuerySchema = adminGenresQuerySchema.extend({
    genreId: z.uuid().optional(),
    status: CatalogStatus.optional(),
  });

  const movieIdParamsSchema = z.object({
    movieId: z.uuid(),
  });

  const genreIdParamsSchema = z.object({
    genreId: z.uuid(),
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/admin/genres",
    operationId: "listAdminGenres",
    tags: ["Admin Catalog"],
    summary: "List and search genres (ADM-11, BR-105)",
    description:
      "Returns a paginated list of movie genres sorted by name ascending, then ID, with optional case-insensitive substring filter `q`.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      query: adminGenresQuerySchema,
    },
    responses: {
      200: {
        description: "Paginated genre list.",
        content: { "application/json": { schema: GenrePage } },
      },
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      422: jsonError("Unsupported filter, sort, or pagination bound."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/admin/genres",
    operationId: "createAdminGenre",
    tags: ["Admin Catalog"],
    summary: "Create a movie genre (ADM-12, BR-105, M-03)",
    description:
      "Creates a new genre with trimmed name preserving original casing while enforcing case-insensitive uniqueness.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      body: {
        required: true,
        description: "Genre creation payload.",
        content: { "application/json": { schema: GenreCreateRequest } },
      },
    },
    responses: {
      201: {
        description: "Genre created.",
        content: { "application/json": { schema: Genre } },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      409: jsonError("Duplicate genre name (case-insensitive CONFLICT)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Genre validation failed."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "patch",
    path: "/api/v1/admin/genres/{genreId}",
    operationId: "updateAdminGenre",
    tags: ["Admin Catalog"],
    summary: "Rename a movie genre (ADM-12B, BR-105)",
    description:
      "Renames an existing genre using normalized formatting while enforcing case-insensitive uniqueness.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: genreIdParamsSchema,
      body: {
        required: true,
        description: "Genre rename payload.",
        content: { "application/json": { schema: GenrePatchRequest } },
      },
    },
    responses: {
      200: {
        description: "Genre renamed.",
        content: { "application/json": { schema: Genre } },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      404: jsonError("Genre not found."),
      409: jsonError("Duplicate genre name (case-insensitive CONFLICT)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Genre ID or payload validation failed."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/admin/movies",
    operationId: "listAdminMovies",
    tags: ["Admin Catalog"],
    summary: "List, search, and filter admin movies (ADM-13, BR-106)",
    description:
      "Returns paginated AdminMovie records sorted by title ascending then ID (or relevance-ranked when `q` is provided via accent-insensitive FTS/substring search), supporting optional `q`, `genreId`, and `status` filters.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      query: adminMoviesQuerySchema,
    },
    responses: {
      200: {
        description: "Paginated admin movie list.",
        content: { "application/json": { schema: AdminMoviePage } },
      },
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      422: jsonError("Unsupported filter, sort, or pagination bound."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/admin/movies",
    operationId: "createAdminMovie",
    tags: ["Admin Catalog"],
    summary: "Create a movie (ADM-14, BR-105, M-04, M-07)",
    description:
      "Creates an active movie with validated metadata, unique existing genreIds, and an optional versioned Cloudinary HTTPS poster URL.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      body: {
        required: true,
        description: "Movie creation payload.",
        content: { "application/json": { schema: MovieCreateRequest } },
      },
    },
    responses: {
      201: {
        description: "Movie created.",
        content: { "application/json": { schema: AdminMovie } },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Movie field, genreIds, or posterUrl validation failed."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/admin/movies/{movieId}",
    operationId: "getAdminMovie",
    tags: ["Admin Catalog"],
    summary: "Get movie detail for admin (ADM-15, M-05)",
    description:
      "Returns active or archived AdminMovie detail including assigned genres and status.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: movieIdParamsSchema,
    },
    responses: {
      200: {
        description: "Movie detail.",
        content: { "application/json": { schema: AdminMovie } },
      },
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      404: jsonError("Movie not found (RESOURCE_NOT_FOUND)."),
      422: jsonError("Invalid movieId parameter."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "patch",
    path: "/api/v1/admin/movies/{movieId}",
    operationId: "patchAdminMovie",
    tags: ["Admin Catalog"],
    summary: "Update, archive, or restore a movie (ADM-16, BR-106, BR-107, M-06)",
    description:
      "Applies partial updates, clears posterUrl on null, replaces genre associations, handles idempotent archive/restore state repeats, and rejects archiving when live showtimes exist (409 CATALOG_IN_USE).",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: movieIdParamsSchema,
      body: {
        required: true,
        description: "Non-empty partial movie update payload.",
        content: { "application/json": { schema: MoviePatchRequest } },
      },
    },
    responses: {
      200: {
        description: "Updated movie detail.",
        content: { "application/json": { schema: AdminMovie } },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      404: jsonError("Movie not found (RESOURCE_NOT_FOUND)."),
      409: jsonError("Live on_sale or started showtime blocks archiving (CATALOG_IN_USE)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Empty PATCH or invalid field/genreIds/posterUrl."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  const noStoreHeaders = z.object({
    "Cache-Control": z.literal("no-store"),
  });

  const PosterUploadSignature = registerSharedSchema(
    registry,
    "PosterUploadSignature",
    posterUploadSignatureResponseSchema,
  );

  registry.registerPath({
    method: "post",
    path: "/api/v1/admin/movies/poster-upload-signature",
    operationId: "createAdminMoviePosterUploadSignature",
    tags: ["Admin Catalog"],
    summary: "Issue a signed Cloudinary movie poster upload payload (ADM-16B, #83)",
    description:
      "Generates short-lived SHA-1 signed Cloudinary upload parameters bound to the configured preset (cinema_posters), folder (cinema/posters), and allowed image formats (jpg, png, webp). Keeps CLOUDINARY_API_SECRET strictly server-side.",
    security: [{ [bearerAuth.name]: [] }],
    responses: {
      200: {
        description: "Signed Cloudinary upload parameters.",
        headers: noStoreHeaders,
        content: { "application/json": { schema: PosterUploadSignature } },
      },
      401: jsonError("Missing or invalid access token."),
      403: jsonError("Caller does not hold the admin role (AUTH_FORBIDDEN)."),
      429: {
        description: "Poster upload signature rate limit exceeded.",
        headers: z.object({
          "Retry-After": z.string().openapi({ example: "60" }),
        }),
        content: { "application/json": { schema: ErrorEnvelope } },
      },
      500: jsonError("Unexpected internal server error."),
      503: jsonError("Poster upload service is not configured."),
    },
  });

  const examplePublicShowtime = {
    id: "00000000-0000-4000-8000-000000000005",
    movieId: "00000000-0000-4000-8000-000000000001",
    movieTitle: "River",
    cinema: {
      id: "00000000-0000-4000-8000-000000000002",
      name: "Riverside",
    },
    roomName: "Room 1",
    scheduledStart: "2026-12-20T12:00:00Z",
    format: "2d",
    bookable: true,
  };

  const exampleDiscoveryMovie = {
    id: "00000000-0000-4000-8000-000000000001",
    title: "River",
    posterUrl: null,
    genres: [
      {
        id: "00000000-0000-4000-8000-000000000003",
        name: "Drama",
      },
    ],
    upcomingShowtimes: [examplePublicShowtime],
  };

  const exampleSuggestion = {
    kind: "movie",
    id: "00000000-0000-4000-8000-000000000001",
    movieId: "00000000-0000-4000-8000-000000000001",
    label: "River",
    showtime: null,
  };

  const exampleCinemaOption = {
    id: "00000000-0000-4000-8000-000000000002",
    name: "Riverside",
  };

  const exampleMovieDetail = {
    id: "00000000-0000-4000-8000-000000000001",
    title: "River",
    posterUrl: null,
    genres: [
      {
        id: "00000000-0000-4000-8000-000000000003",
        name: "Drama",
      },
    ],
    description: "A return to the river",
    durationMinutes: 105,
  };

  registry.registerPath({
    method: "get",
    path: "/api/v1/movies",
    tags: ["Public Discovery"],
    security: [],
    operationId: "listPublicMovies",
    summary: "List public movies with optional showtime filters (PUB-01)",
    description:
      "Public movie catalog discovery excluding draft and archived movies. Single-showtime combined filtering (cinemaClusterId, date, format, timeSlot; defaults to today onwards in Asia/Ho_Chi_Minh when date is omitted), Vietnamese accent-insensitive search (q), and sorting (nextShowtime or title). Caps upcomingShowtimes at 3 per movie.",
    request: {
      query: publicMoviesQuerySchema,
    },
    responses: {
      200: {
        description: "Paginated public discovery movies.",
        headers: noStoreHeaders,
        content: {
          "application/json": {
            schema: DiscoveryMoviePage,
            example: {
              items: [exampleDiscoveryMovie],
              page: 1,
              pageSize: 20,
              totalItems: 1,
            },
          },
        },
      },
      422: jsonError("Unsupported query filter, invalid date, invalid sort value, or out-of-range pagination."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/movies/suggestions",
    tags: ["Public Discovery"],
    security: [],
    operationId: "listPublicMovieSuggestions",
    summary: "Autocomplete matching movies and upcoming showtimes (PUB-02)",
    description:
      "Returns matching active movies first (constraining filtered showtime checks to today onwards in Asia/Ho_Chi_Minh when date is omitted) followed by upcoming on_sale showtimes within the requested limit (1-10, default 8) and optional showtime filters.",
    request: {
      query: publicSuggestionsQuerySchema,
    },
    responses: {
      200: {
        description: "Ordered autocomplete suggestions.",
        headers: noStoreHeaders,
        content: {
          "application/json": {
            schema: SuggestionsResponse,
            example: {
              items: [exampleSuggestion],
            },
          },
        },
      },
      422: jsonError("Missing or invalid query (q requires 2-100 trimmed characters), invalid limit (1-10), or unsupported filter."),
      429: jsonError("Suggestions or global IP rate limit exceeded (RATE_LIMIT_EXCEEDED with Retry-After)."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/cinema-clusters",
    tags: ["Public Discovery"],
    security: [],
    operationId: "listPublicCinemaClusters",
    summary: "List active cinema clusters for public filters (PUB-03)",
    description:
      "Returns paginated active cinema clusters sorted by name ASC, id ASC with optional wildcard-safe name search (q).",
    request: {
      query: publicCinemaClustersQuerySchema,
    },
    responses: {
      200: {
        description: "Paginated active cinema cluster filter options.",
        headers: noStoreHeaders,
        content: {
          "application/json": {
            schema: CinemaOptionPage,
            example: {
              items: [exampleCinemaOption],
              page: 1,
              pageSize: 20,
              totalItems: 1,
            },
          },
        },
      },
      422: jsonError("Unsupported query parameter or out-of-range pagination (pageSize max 100)."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/movies/{movieId}",
    tags: ["Public Discovery"],
    security: [],
    operationId: "getPublicMovieById",
    summary: "Get public movie details (PUB-04)",
    description:
      "Returns active movie details (excluding private catalog flags). Archived or nonexistent movies return 404 RESOURCE_NOT_FOUND.",
    request: {
      params: publicMovieIdParamSchema,
    },
    responses: {
      200: {
        description: "Public movie detail.",
        headers: noStoreHeaders,
        content: {
          "application/json": {
            schema: MovieDetail,
            example: exampleMovieDetail,
          },
        },
      },
      404: jsonError("Movie not found or archived (RESOURCE_NOT_FOUND)."),
      422: jsonError("Malformed movieId UUID path parameter."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/showtimes",
    tags: ["Public Discovery"],
    security: [],
    operationId: "listPublicShowtimes",
    summary: "List and filter publicly visible showtimes (PUB-05)",
    description:
      "Returns paginated publicly visible showtimes sorted by scheduledStart ASC, id ASC (defaulting to today onwards in Asia/Ho_Chi_Minh when date is omitted). Excludes draft showtimes and archived movies, rooms, or clusters while computing bookable = (status = 'on_sale' AND clock_timestamp() < scheduled_start).",
    request: {
      query: publicShowtimesQuerySchema,
    },
    responses: {
      200: {
        description: "Paginated publicly visible showtimes.",
        headers: noStoreHeaders,
        content: {
          "application/json": {
            schema: ShowtimeCardPage,
            example: {
              items: [examplePublicShowtime],
              page: 1,
              pageSize: 20,
              totalItems: 1,
            },
          },
        },
      },
      422: jsonError("Invalid movieId/cinemaClusterId, date, format, timeSlot, unsupported query parameter, or out-of-range pagination."),
      429: jsonError("Global IP rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  const PriceTableWrite = registerSharedSchema(
    registry,
    "PriceTableWrite",
    priceTableWriteSchema,
  );
  const PriceTablePatch = registerSharedSchema(
    registry,
    "PriceTablePatch",
    priceTablePatchSchema,
    { minProperties: 1 },
  );
  const PriceTable = registerSharedSchema(
    registry,
    "PriceTable",
    priceTableDtoSchema,
  );
  const PricePage = registerSharedSchema(
    registry,
    "PricePage",
    priceTablePageResponseSchema,
  );
  const ComboCreate = registerSharedSchema(
    registry,
    "ComboCreate",
    comboCreateSchema,
  );
  const ComboPatch = registerSharedSchema(
    registry,
    "ComboPatch",
    comboPatchSchema,
    { minProperties: 1 },
  );
  const Combo = registerSharedSchema(registry, "Combo", comboDtoSchema);
  const ComboPage = registerSharedSchema(
    registry,
    "ComboPage",
    comboPageResponseSchema,
  );

  const listPriceTablesOpenApiQuery = z.object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    q: z.string().min(1).max(100).optional(),
    active: z.boolean().optional(),
    cinemaClusterId: z.uuid().optional(),
    format: screeningFormatSchema.optional(),
    dayType: dayTypeSchema.optional(),
    timeSlot: timeSlotSchema.optional(),
    previewShowtimeId: z.uuid().optional(),
  });

  const listCombosOpenApiQuery = z.object({
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
    q: z.string().min(1).max(100).optional(),
    status: catalogStatusSchema.optional(),
  });

  pricingRoutes.registerPath({
    method: "get",
    path: "/api/v1/admin/price-tables",
    operationId: "listAdminPriceTables",
    tags: ["Admin Pricing"],
    summary: "List ticket price tables and optionally preview showtime resolution (ADM-17)",
    description:
      "Admin-only paginated list sorted by priority descending, name ascending, then ID ascending. Returns equal-priority overlap warnings in conflictingTableIds and optional server-authoritative resolution when previewShowtimeId is supplied.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      query: listPriceTablesOpenApiQuery,
    },
    responses: {
      200: {
        description: "Paginated ticket price tables and optional preview resolution.",
        content: {
          "application/json": { schema: PricePage },
        },
      },
      400: jsonError("Malformed request."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      404: jsonError("Preview showtime not found (RESOURCE_NOT_FOUND)."),
      422: jsonError("Invalid or unsupported filter/pagination parameters."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  pricingRoutes.registerPath({
    method: "post",
    path: "/api/v1/admin/price-tables",
    operationId: "createAdminPriceTable",
    tags: ["Admin Pricing"],
    summary: "Create a ticket price table (ADM-18)",
    description:
      "Admin-only creation of a ticket price table with integer VND prices and DB-REV-01 applicability criteria. Returns equal-priority overlap warnings in conflictingTableIds.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      body: {
        required: true,
        description: "Ticket price table payload.",
        content: {
          "application/json": { schema: PriceTableWrite },
        },
      },
    },
    responses: {
      201: {
        description: "Ticket price table created with computed equal-priority conflict warnings.",
        content: {
          "application/json": { schema: PriceTable },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Invalid criteria, nonexistent cluster reference, priority, or VND amounts."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  pricingRoutes.registerPath({
    method: "get",
    path: "/api/v1/admin/price-tables/{priceTableId}",
    operationId: "getAdminPriceTable",
    tags: ["Admin Pricing"],
    summary: "Get a ticket price table by ID (ADM-19)",
    description:
      "Admin-only retrieval of a saved ticket price table with its criteria and current equal-priority overlap warnings.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: priceTableIdParamSchema,
    },
    responses: {
      200: {
        description: "Ticket price table detail.",
        content: {
          "application/json": { schema: PriceTable },
        },
      },
      400: jsonError("Malformed request."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      404: jsonError("Price table not found."),
      422: jsonError("Invalid priceTableId path parameter."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  pricingRoutes.registerPath({
    method: "patch",
    path: "/api/v1/admin/price-tables/{priceTableId}",
    operationId: "updateAdminPriceTable",
    tags: ["Admin Pricing"],
    summary: "Update a ticket price table (ADM-20)",
    description:
      "Admin-only partial update of a ticket price table. When criteria is supplied it replaces criteria as a whole. Recomputes equal-priority overlap warnings without modifying historical locked/confirmed booking snapshots (BR-24, BR-84).",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: priceTableIdParamSchema,
      body: {
        required: true,
        description: "Partial ticket price table update payload.",
        content: {
          "application/json": { schema: PriceTablePatch },
        },
      },
    },
    responses: {
      200: {
        description: "Updated ticket price table with recomputed conflict warnings.",
        content: {
          "application/json": { schema: PriceTable },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      404: jsonError("Price table not found."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Empty patch, invalid criteria, nonexistent cluster reference, priority, or VND amounts."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  pricingRoutes.registerPath({
    method: "get",
    path: "/api/v1/admin/concession-combos",
    operationId: "listAdminConcessionCombos",
    tags: ["Admin Concessions"],
    summary: "List concession combos (ADM-21)",
    description:
      "Admin-only paginated list of active and/or archived concession combos sorted by name ascending then ID ascending.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      query: listCombosOpenApiQuery,
    },
    responses: {
      200: {
        description: "Paginated concession combos.",
        content: {
          "application/json": { schema: ComboPage },
        },
      },
      400: jsonError("Malformed request."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      422: jsonError("Invalid or unsupported filter/pagination parameters."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  pricingRoutes.registerPath({
    method: "post",
    path: "/api/v1/admin/concession-combos",
    operationId: "createAdminConcessionCombo",
    tags: ["Admin Concessions"],
    summary: "Create a concession combo (ADM-22)",
    description:
      "Admin-only creation of an active concession combo with integer VND unit price.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      body: {
        required: true,
        description: "Concession combo creation payload.",
        content: {
          "application/json": { schema: ComboCreate },
        },
      },
    },
    responses: {
      201: {
        description: "Active concession combo created.",
        content: {
          "application/json": { schema: Combo },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Invalid combo name, description, or VND unit price."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  pricingRoutes.registerPath({
    method: "get",
    path: "/api/v1/admin/concession-combos/{comboId}",
    operationId: "getAdminConcessionCombo",
    tags: ["Admin Concessions"],
    summary: "Get a concession combo by ID (ADM-23)",
    description:
      "Admin-only retrieval of a saved concession combo with its current VND unit price and active/archived status.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: comboIdParamSchema,
    },
    responses: {
      200: {
        description: "Concession combo detail.",
        content: {
          "application/json": { schema: Combo },
        },
      },
      400: jsonError("Malformed request."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      404: jsonError("Concession combo not found."),
      422: jsonError("Invalid comboId path parameter."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  pricingRoutes.registerPath({
    method: "patch",
    path: "/api/v1/admin/concession-combos/{comboId}",
    operationId: "updateAdminConcessionCombo",
    tags: ["Admin Concessions"],
    summary: "Update, archive, or restore a concession combo (ADM-24)",
    description:
      "Admin-only partial update of a concession combo including archive/restore via status without hard deletion. Preserves existing locked/confirmed booking snapshots (BR-24, BR-84, BR-106, BR-108).",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: comboIdParamSchema,
      body: {
        required: true,
        description: "Partial concession combo update payload.",
        content: {
          "application/json": { schema: ComboPatch },
        },
      },
    },
    responses: {
      200: {
        description: "Updated concession combo.",
        content: {
          "application/json": { schema: Combo },
        },
      },
      400: jsonError("Invalid Content-Type or malformed JSON."),
      401: jsonError("Missing, invalid, expired, or revoked Bearer token."),
      403: jsonError("Admin role required (AUTH_FORBIDDEN)."),
      404: jsonError("Concession combo not found."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Empty patch or invalid combo attributes."),
      429: jsonError("Rate limit exceeded."),
      500: jsonError("Unexpected internal server error."),
    },
  });

  const showtimeStatus = z.enum(["draft", "on_sale", "started", "completed"]);
  const showtimeName = z.object({ id: z.uuid(), name: z.string() });
  const showtimeSummary = z.object({
    id: z.uuid(),
    movie: z.object({ id: z.uuid(), title: z.string() }),
    cinema: showtimeName,
    room: showtimeName,
    scheduledStart: z.iso.datetime(),
    scheduledEnd: z.iso.datetime(),
    format: z.enum(["2d", "3d", "imax"]),
    status: showtimeStatus,
  });
  const showtimePage = registerSharedSchema(registry, "OpsShowtimePage", pageSchema(showtimeSummary));
  const showtimeDetail = registerSharedSchema(registry, "OpsShowtimeDetail", showtimeSummary.extend({
    canEdit: z.boolean(),
    allowedActions: showtimeTransitionSchema.shape.action.array(),
    editableFields: z.array(z.enum(["movieId", "roomId", "scheduledStart", "format"])).optional(),
    blocks: z.array(z.object({
      target: z.enum(["edit", "open_sales", "start", "complete"]),
      reason: z.enum(["archived_reference", "protected_booking", "seat_history", "invalid_state", "too_early", "cutoff", "invalid_layout"]),
    })).optional(),
  }));
  const schedulingOptionPage = registerSharedSchema(registry, "SchedulingOptionPage", pageSchema(z.object({
    id: z.uuid(),
    label: z.string(),
    cinemaClusterId: z.uuid().nullable(),
  })));
  const showtimePagination = z.object({
    page: z.int().min(1).max(Math.floor(Number.MAX_SAFE_INTEGER / 100)).default(1),
    pageSize: z.int().min(1).max(100).default(20),
    cinemaClusterId: z.uuid().optional().describe("Admin-only cinema cluster filter."),
  });
  const showtimeReadErrors = {
    401: jsonError("Missing, invalid, expired or revoked access token."),
    403: jsonError("Role, cinema assignment or query scope is not permitted."),
    422: jsonError("Invalid or unsupported query parameters."),
    429: jsonError("Global IP rate limit exceeded."),
    500: jsonError("Unexpected internal server error."),
  };

  registry.registerPath({
    method: "get",
    path: "/api/v1/operations/showtimes",
    operationId: "listOperationalShowtimes",
    tags: ["Showtime operations"],
    summary: "List operational showtimes (OPS-01)",
    description:
      "Staff and Managers see their assigned cinema cluster. Admins may filter by cluster. Local dates in Asia/Ho_Chi_Minh are inclusive. Results sort by scheduled start, then ID.",
    security: [{ [bearerAuth.name]: [] }],
    request: { query: showtimePagination.extend({
      dateFrom: z.iso.date().optional(),
      dateTo: z.iso.date().optional(),
      movieId: z.uuid().optional(),
      roomId: z.uuid().optional(),
      status: showtimeStatus.optional(),
    }) },
    responses: {
      200: {
        description: "Scoped page of showtimes. Cache-Control: no-store.",
        content: { "application/json": { schema: showtimePage } },
      },
      ...showtimeReadErrors,
    },
  });

  registry.registerPath({
    method: "get",
    path: "/api/v1/operations/showtime-options",
    operationId: "listShowtimeSchedulingOptions",
    tags: ["Showtime operations"],
    summary: "List movie or room options for scheduling (OPS-05)",
    description:
      "Manager or Admin access. Results sort by label, then ID. Only active movies and rooms with an active parent and a usable current layout are included. The cinema filter applies to Admin room requests only.",
    security: [{ [bearerAuth.name]: [] }],
    request: { query: showtimePagination.extend({
      type: z.enum(["movie", "room"]),
      q: z.string().min(1).max(100).optional().describe("Trimmed, case-insensitive label substring."),
    }) },
    responses: {
      200: {
        description: "Page of eligible scheduling options. Cache-Control: no-store.",
        content: { "application/json": { schema: schedulingOptionPage } },
      },
      ...showtimeReadErrors,
    },
  });

  const showtimeWrites = {
    ...showtimeReadErrors,
    400: jsonError("Malformed JSON or unsupported Content-Type."),
    404: jsonError("Showtime or catalog reference is missing or outside the caller's cinema scope."),
    409: jsonError("Schedule, configuration, lifecycle or idempotency conflict."),
    413: jsonError("Request body exceeds the configured limit."),
  };
  const detailPath = "/api/v1/operations/showtimes/{showtimeId}";
  const detailResponse = (description) => ({
    description,
    content: { "application/json": { schema: showtimeDetail } },
  });
  const requiredShowtimeBody = (schema) => ({
    required: true,
    content: { "application/json": { schema } },
  });

  registry.registerPath({
    method: "post",
    path: "/api/v1/operations/showtimes",
    operationId: "createOperationalShowtime",
    tags: ["Showtime operations"],
    summary: "Create a draft showtime (OPS-02)",
    description: "Manager or Admin only. Derives the cinema from the room and pins its current usable layout. An overlapping room interval returns SHOWTIME_OVERLAP.",
    security: [{ [bearerAuth.name]: [] }],
    request: { body: requiredShowtimeBody(showtimeWriteSchema) },
    responses: { 201: detailResponse("Draft created."), ...showtimeWrites },
  });

  registry.registerPath({
    method: "get",
    path: detailPath,
    operationId: "getOperationalShowtime",
    tags: ["Showtime operations"],
    summary: "Read a scoped showtime (OPS-03)",
    description: "Staff receive a read-only summary. Manager and Admin responses include editableFields and blocks. A showtime outside the caller’s scope returns 404.",
    security: [{ [bearerAuth.name]: [] }],
    request: { params: showtimeParamsSchema },
    responses: {
      200: detailResponse("Current showtime and command eligibility."),
      ...showtimeReadErrors,
      404: showtimeWrites[404],
    },
  });

  registry.registerPath({
    method: "patch",
    path: detailPath,
    operationId: "updateOperationalShowtime",
    tags: ["Showtime operations"],
    summary: "Edit a showtime schedule (OPS-04)",
    description: "Manager or Admin only. Protected bookings, overlapping room intervals, archived configuration and room moves that would invalidate seat history return 409.",
    security: [{ [bearerAuth.name]: [] }],
    request: { params: showtimeParamsSchema, body: requiredShowtimeBody(showtimePatchSchema) },
    responses: { 200: detailResponse("Edited showtime and command eligibility."), ...showtimeWrites },
  });

  registry.registerPath({
    method: "post",
    path: detailPath + "/transitions",
    operationId: "transitionOperationalShowtime",
    tags: ["Showtime operations"],
    summary: "Advance a showtime lifecycle (OPS-06)",
    description: "Manager or Admin only. A successful replay returns the original response for the same actor, showtime, key and action within 24 hours.",
    security: [{ [bearerAuth.name]: [] }],
    request: {
      params: showtimeParamsSchema,
      headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }),
      body: requiredShowtimeBody(showtimeTransitionSchema),
    },
    responses: { 200: detailResponse("Updated showtime and command eligibility."), ...showtimeWrites },
  });

  const guestCheckout = registry.registerComponent("securitySchemes", "GuestCheckout", {
    type: "apiKey", in: "cookie", name: "guest_checkout",
    description: "Opaque HttpOnly, Secure, SameSite=Strict cookie scoped to /api/v1, with booking-specific grants.",
  });
  const seatVersion = z.string().regex(/^\d+$/);
  const seatSnapshot = registerSharedSchema(registry, "SeatSnapshot", z.object({
    showtime: z.object({
      id: z.uuid(), movieId: z.uuid(), movieTitle: z.string(), cinema: showtimeName,
      roomName: z.string(), scheduledStart: z.iso.datetime(), format: z.enum(["2d", "3d", "imax"]), bookable: z.boolean(),
    }),
    serverTime: z.iso.datetime(), seatVersion, screenSide: z.literal("top"),
    units: z.array(z.object({
      unitId: z.uuid(), seatType: z.enum(["regular", "vip", "couple"]),
      slots: z.array(seatMapLayoutSchema.shape.seats.element).min(1).max(2), status: z.enum(["available", "held", "booked"]),
    })),
    pricingStatus: z.enum(["resolved", "no_match", "ambiguous"]),
    prices: z.object({ regularPriceVnd: z.int(), vipPriceVnd: z.int(), couplePriceVnd: z.int() }).nullable(),
  }));
  const seatHold = registerSharedSchema(registry, "SeatHold", z.object({
    bookingId: z.uuid(), bookingVersion: z.string(), holdId: z.uuid(), showtimeId: z.uuid(), unitIds: z.array(z.uuid()),
    expiresAt: z.iso.datetime(), serverTime: z.iso.datetime(), seatVersion,
  }));
  const checkoutHeaders = {
    "Cache-Control": { schema: { type: /** @type {const} */ ("string"), example: "no-store" } },
    "Set-Cookie": { description: "Guest checkout bootstrap or remaining lifetime of live grants, when applicable.",
      schema: { type: /** @type {const} */ ("string") } },
  };
  registry.registerPath({
    method: "get", path: "/api/v1/showtimes/{showtimeId}/seats", operationId: "getPublicSeatSnapshot",
    tags: ["Seat reservations"], summary: "Read the public seat snapshot (BKG-01)", security: [],
    description: "Returns the pinned layout and current availability. Guests can request bootstrap with checkout=true. Reading the snapshot never creates a hold.",
    request: { params: showtimeParamsSchema, query: z.object({ checkout: z.boolean().optional() }) },
    responses: {
      200: { description: "Current public seat snapshot.", headers: checkoutHeaders,
        content: { "application/json": { schema: seatSnapshot } } },
      404: jsonError("Showtime missing or unavailable to public discovery."),
      422: jsonError("Invalid showtime ID or checkout flag."),
      429: jsonError("Global IP limit exceeded."),
    },
  });
  const holdResponse = (description) => ({ description, headers: checkoutHeaders, content: { "application/json": { schema: seatHold } } });
  registry.registerPath({
    method: "post", path: "/api/v1/showtimes/{showtimeId}/holds", operationId: "reserveShowtimeSeats",
    tags: ["Seat reservations"], summary: "Create or atomically replace a seat hold (BKG-02)",
    description: "Creation takes unique unitIds. A booking holds at most 8 physical seats, counting a Couple unit as two. Replacement also requires an owned bookingId and expectedVersion. A replacement preserves the original expiry. Cookie-authenticated requests require an allowed Origin.",
    security: [{ [bearerAuth.name]: [] }, { [guestCheckout.name]: [] }],
    request: { params: showtimeParamsSchema, headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }), body: requiredShowtimeBody(holdRequest) },
    responses: {
      201: holdResponse("Created a 10-minute hold."),
      200: holdResponse("Replaced the seat selection with the original deadline."),
      400: jsonError("Malformed JSON or unsupported Content-Type."),
      401: jsonError("Missing, invalid or expired Customer or Guest credentials."),
      403: jsonError("Disallowed role or origin."),
      404: jsonError("Showtime or booking missing or outside the authorized scope."),
      409: jsonError("HOLD_EXPIRED, SHOWTIME_CLOSED, SEAT_UNAVAILABLE, CHECKOUT_LOCKED, IDEMPOTENCY_CONFLICT or BOOKING_VERSION_CONFLICT."),
      413: jsonError("Request body exceeds the configured limit."),
      422: jsonError("Invalid request, units, isolated-seat selection, or more than 8 physical seats."),
      429: jsonError("Request rate limit or active-hold cap exceeded."),
    },
  });
  const quantity = z.object({ comboId: z.uuid(), quantity: z.int().min(0).max(2147483647) });
  const normalizedPhone = z
    .string()
    .regex(/^\+?[0-9]{7,15}$/)
    .min(7)
    .max(16)
    .nullable()
    .openapi({
      description:
        "Normalized contact phone (7–15 digits with an optional leading +) or null.",
    });
  const inputPhone = z
    .string()
    .max(30)
    .regex(/^\s*[ ()-]*(?:\+[ ()-]*)?(?:[0-9][ ()-]*){7,15}\s*$/)
    .nullable()
    .openapi({
      description:
        "Optional contact phone (max 30 raw characters). Trimmed with spaces, parentheses, and hyphens removed; requires 7–15 digits with an optional leading +. Use null to clear; blank strings are rejected.",
    });
  const contact = z.object({
    fullName: z.string().min(1).max(150),
    email: z.email().max(255),
    phone: normalizedPhone,
  });
  const patchContact = z.strictObject({
    fullName: z.string().min(1).max(150).regex(/\S/),
    email: z.email().max(255),
    phone: inputPhone.optional(),
  });
  const mode = z.enum(["simulated", "vnpay_sandbox"]);
  const instant = z.iso.datetime();
  const compensation = z.enum(["none", "required", "completed"]);
  const bookingSchema = registerSharedSchema(
    registry,
    "Booking",
    z.object({
      id: z.uuid(),
      bookingVersion: z.string(),
      status: z.enum(["pending", "confirmed", "expired", "cancelled"]),
      showtime: seatSnapshot.shape.showtime,
      serverTime: instant,
      holdExpiresAt: instant,
      heldUnitIds: z.array(z.uuid()),
      seatLabels: z.array(z.string()),
      checkoutLocked: z.boolean(),
      contact: contact.nullable(),
      concessions: z.array(quantity),
      reviewStatus: z.enum([
        "ready",
        "contact_required",
        "pricing_unavailable",
        "pricing_conflict",
        "combo_unavailable",
        "locked",
        "ineligible",
      ]),
      quote: z
        .object({
          reviewVersion: z.string(),
          seats: z.array(
            z.object({ unitId: z.uuid(), seatLabels: z.array(z.string()), unitPriceVnd: z.int() }),
          ),
          concessions: z.array(quantity.extend({ name: z.string(), unitPriceVnd: z.int() })),
          seatSubtotalVnd: z.int(),
          concessionSubtotalVnd: z.int(),
          totalVnd: z.int(),
        })
        .nullable(),
      unavailableComboIds: z.array(z.uuid()),
      allowedPaymentModes: z.array(mode),
      latestAttempt: z
        .object({
          id: z.uuid(),
          mode,
          status: z.enum(["pending", "succeeded", "failed"]),
          amountVnd: z.int(),
          amountCollectedVnd: z.int().nullable(),
          confirmation: z.enum(["pending", "accepted", "unusable", "not_applicable"]),
          compensation,
        })
        .nullable(),
      canStartNewAttempt: z.boolean(),
      compensations: z.array(
        z.object({
          attemptId: z.uuid(),
          kind: z.enum(["refund", "reversal"]),
          amountVnd: z.int(),
          status: z.enum(["required", "completed"]),
          completedAt: instant.nullable(),
        }),
      ),
      tickets: z.object({
        available: z.boolean(),
        count: z.int(),
        emailStatus: z.enum(["not_queued", "queued", "submitted", "failed", "unknown"]),
      }),
    }),
  );
  const checkoutBookingSchema = registerSharedSchema(
    registry,
    "CheckoutBooking",
    bookingSchema.extend({
      bookingCode: z.string().max(32).optional().openapi({
        description: "Stored booking code returned only for a confirmed booking.",
      }),
    }),
  );
  const comboOptions = pageSchema(
    z.object({ id: z.uuid(), name: z.string(), description: z.string().nullable(), unitPriceVnd: z.int() }),
  );
  const params = z.object({ bookingId: z.uuid() });
  const version = z.string().min(1);
  const patch = z.strictObject({
    expectedVersion: version,
    contact: patchContact.optional(),
    concessions: z.array(quantity.strict()).optional(),
  }).openapi({ anyOf: [{required:["contact"]},{required:["concessions"]}] });
  const basePath = "/api/v1/bookings/{bookingId}";
  const bookingResponses = (schema) => ({
    200: {
      description: "Authorized current resource",
      headers: { "Cache-Control": checkoutHeaders["Cache-Control"] },
      content: { "application/json": { schema } },
    },
    400: jsonError("Invalid JSON, content type or idempotency key."),
    401: jsonError("Missing or expired credentials."),
    403: jsonError("Disallowed role or origin."),
    404: jsonError("Booking not found or outside authorized scope."),
    409: jsonError(
      "Ineligible hold, stale version, unavailable combo or pricing, locked checkout, changed quote or conflicting replay.",
    ),
    413: jsonError("Request payload exceeds configured limit."),
    422: jsonError("Invalid fields, duplicate combos or amount overflow."),
    429: {
      ...jsonError("IP rate limit exceeded."),
      headers: { "Retry-After": { description: "Seconds until retry when known.", schema: { type: /** @type {const} */ ("integer") } } },
    },
    500: jsonError("Unexpected server error."),
  });
  const secured = { tags: ["Checkout"], security: [{ [bearerAuth.name]: [] }, { [guestCheckout.name]: [] }] };
  registry.registerPath({
    ...secured,
    method: "get",
    path: basePath + "/concession-options",
    operationId: "listConcessionOptions",
    summary: "List active combos by name (BKG-03)",
    request: {
      params,
      query: z.object({
        page: z.int().positive().default(1),
        pageSize: z.int().min(1).max(100).default(20),
        q: z.string().min(1).max(100).optional(),
      }),
    },
    responses: bookingResponses(comboOptions),
  });
  registry.registerPath({
    ...secured,
    method: "get",
    path: basePath,
    operationId: "getBooking",
    summary: "Read the authoritative booking (BKG-04)",
    description: "An unpriceable stored selection returns a null quote and its current booking version. Remove or replace invalid concessions before confirmation. Overflow on writes returns 422.",
    request: { params },
    responses: bookingResponses(checkoutBookingSchema),
  });

  const bookingAccess = registry.registerComponent("securitySchemes", "BookingAccess", {
    type: "apiKey",
    in: "header",
    name: "X-Booking-Access",
    description: "The ten-minute booking-scoped grant issued by BKG-11.",
  });
  const bookingStatus = z.enum(["pending", "confirmed", "expired", "cancelled"]);
  const seatType = z.enum(["regular", "vip", "couple"]);
  const lookupCode = registerSharedSchema(registry, "BookingCodeInput", bookingCodeInput, {
    example: { bookingCode: "18dfb28ec45e4be091e19e649b871bb1" },
  });
  const publicSummary = registerSharedSchema(registry, "BookingLookupSummary", z.strictObject({
    movieTitle: z.string(), cinemaName: z.string(), scheduledStart: z.iso.datetime(), status: bookingStatus,
  }), { example: { movieTitle: "River", cinemaName: "Riverside", scheduledStart: "2026-12-26T12:00:00Z", status: "confirmed" } });
  const challenge = registerSharedSchema(registry, "BookingOtpChallenge", z.strictObject({
    challengeId: z.uuid(), expiresAt: z.iso.datetime(), resendAvailableAt: z.iso.datetime(),
  }), { example: { challengeId: "00000000-0000-4000-8000-000000000021", expiresAt: "2026-12-26T10:10:00Z", resendAvailableAt: "2026-12-26T10:01:00Z" } });
  const verification = registerSharedSchema(registry, "BookingOtpVerification", bookingLookupOtpJobDataSchema, {
    example: { challengeId: "00000000-0000-4000-8000-000000000021", otp: "012345" },
  });
  const grant = registerSharedSchema(registry, "BookingAccessGrant", z.strictObject({
    bookingId: z.uuid(), bookingAccessToken: z.string(), expiresAt: z.iso.datetime(),
  }), { example: { bookingId: "00000000-0000-4000-8000-000000000006", bookingAccessToken: "<booking access grant>", expiresAt: "2026-12-26T10:12:00Z" } });
  const authorizedDetail = registerSharedSchema(registry, "AuthorizedBookingDetail", z.strictObject({
    bookingId: z.uuid(), bookingCode: z.string(), status: bookingStatus, movieTitle: z.string(),
    cinemaName: z.string(), roomName: z.string(), scheduledStart: z.iso.datetime(),
    format: screeningFormatSchema, durationMinutes: z.int().positive(),
    maskedName: z.string().nullable(), maskedEmail: z.string().nullable(),
    seats: z.array(z.strictObject({ seatLabels: z.array(z.string()), seatType, amountVnd: z.int().nonnegative() })),
    concessions: z.array(z.strictObject({ name: z.string(), quantity: z.int().positive(), unitPriceVnd: z.int().nonnegative() })),
    totalVnd: z.int().nonnegative(),
    tickets: z.array(z.strictObject({ ticketId: z.uuid(), seatLabels: z.array(z.string()), seatType,
      status: z.enum(["valid", "checked_in", "cancelled"]), qrPayload: z.string().optional() })),
    emailStatus: z.enum(["not_queued", "queued", "submitted", "failed", "unknown"]),
    cancellation: z.strictObject({ eligible: z.boolean(), reason: z.enum(["BOOKING_NOT_CONFIRMED", "SHOWTIME_CLOSED", "TICKET_CHECKED_IN"]).nullable() }),
    refundStatus: z.enum(["none", "required", "completed"]),
  }), { example: {
    bookingId: "00000000-0000-4000-8000-000000000006", bookingCode: "18dfb28ec45e4be091e19e649b871bb1",
    status: "confirmed", movieTitle: "River", cinemaName: "Riverside", roomName: "Room 1",
    scheduledStart: "2026-12-26T12:00:00Z", format: "2d", durationMinutes: 131,
    maskedName: "N*** V***", maskedEmail: "a***@example.test",
    seats: [{ seatLabels: ["C5", "C6"], seatType: "couple", amountVnd: 200000 }],
    concessions: [{ name: "Popcorn combo", quantity: 1, unitPriceVnd: 65000 }], totalVnd: 265000,
    tickets: [{ ticketId: "00000000-0000-4000-8000-000000000016", seatLabels: ["C5", "C6"],
      seatType: "couple", status: "valid", qrPayload: "<issued ticket QR>" }],
    emailStatus: "submitted", cancellation: { eligible: true, reason: null }, refundStatus: "none",
  } });
  const noStore = { "Cache-Control": checkoutHeaders["Cache-Control"] };
  const lookupError = (description) => ({ ...jsonError(description), headers: noStore });
  const lookupResponse = (description, schema) => ({ description, headers: noStore, content: { "application/json": { schema } } });
  const operationsBookingSummary = registerSharedSchema(registry, "OpsBookingSummary", z.strictObject({
    ...authorizedDetail.pick({
      bookingId: true, bookingCode: true, status: true, totalVnd: true,
      maskedName: true, maskedEmail: true, refundStatus: true,
    }).shape,
    showtime: showtimeSummary,
  }));
  const operationsBookingDetail = registerSharedSchema(registry, "OpsBookingDetail", z.strictObject({
    ...operationsBookingSummary.shape,
    ...authorizedDetail.pick({ seats: true, concessions: true }).shape,
    tickets: z.array(authorizedDetail.shape.tickets.element.omit({ qrPayload: true }).extend({
      checkedInAt: z.iso.datetime().nullable().openapi({
        description: "Recorded check-in time in UTC, or null when the ticket has no admission record.",
      }),
    })),
    cancellation: authorizedDetail.shape.cancellation.optional(),
    cancelledAt: z.iso.datetime().nullable(),
  }));
  const operationalBookingErrors = {
    401: lookupError("Missing or invalid bearer session."),
    403: lookupError("Role or cluster filter is forbidden."),
    422: lookupError("Invalid request fields."),
    429: lookupError("Rate limit exceeded."),
    500: lookupError("Unexpected server error."),
  };
  const operationsBookingSecurity = {
    tags: ["Operations Bookings"],
    security: [{ [bearerAuth.name]: [] }],
  };
  registry.registerPath({
    ...operationsBookingSecurity,
    method: "post", path: operationalBookingsPath + "/search", operationId: "searchOperationalBookings",
    summary: "Search scoped operational bookings (OPS-07)",
    request: { body: requiredShowtimeBody(bookingSearchInput) },
    responses: {
      ...operationalBookingErrors,
      200: lookupResponse("Authorized booking page.", pageSchema(operationsBookingSummary)),
      400: lookupError("Invalid JSON or Content-Type."),
      413: lookupError("Request body exceeds the configured limit."),
    },
  });
  registry.registerPath({
    ...operationsBookingSecurity,
    method: "get", path: operationalBookingsPath + "/{bookingId}", operationId: "getOperationalBooking",
    summary: "Read an authorized operational booking (OPS-08)",
    request: { params: bookingDetailParams },
    responses: {
      ...operationalBookingErrors,
      200: lookupResponse("Authorized operational booking detail.", operationsBookingDetail),
      404: lookupError("Booking is missing or outside the authorized scope."),
    },
  });
  const lookupRateLimit = {
    ...lookupError("Rate limit exceeded."),
    headers: { ...noStore, "Retry-After": { description: "Seconds until retry.", schema: { type: /** @type {const} */ ("integer") } } },
  };
  const lookupWriteErrors = {
    400: lookupError("Invalid JSON or Content-Type."),
    413: lookupError("Request body exceeds the configured limit."),
    422: lookupError("Invalid request or unusable verification proof."),
    429: lookupRateLimit,
    500: lookupError("Unexpected server error."),
  };
  const lookupTag = ["Booking lookup"];
  registry.registerPath({
    method: "post", path: "/api/v1/booking-lookup", operationId: "lookupBookingByCode",
    tags: lookupTag, summary: "Read a limited booking summary (BKG-09)", security: [],
    request: { body: requiredShowtimeBody(lookupCode) },
    responses: { 200: lookupResponse("Public booking summary.", publicSummary),
      404: lookupError("Unknown booking code."), ...lookupWriteErrors },
  });
  registry.registerPath({
    method: "post", path: "/api/v1/booking-lookup/challenges", operationId: "requestBookingLookupOtp",
    tags: lookupTag, summary: "Request an email OTP (BKG-10)", security: [],
    description: "Queues delivery to the stored booking email after commit. Apply the 60-second resend cooldown and five sends per rolling hour.",
    request: { body: requiredShowtimeBody(lookupCode) },
    responses: { 202: lookupResponse("OTP challenge created and email queued.", challenge),
      404: lookupError("Unknown booking code or no recorded recipient."), ...lookupWriteErrors },
  });
  registry.registerPath({
    method: "post", path: "/api/v1/booking-lookup/challenges/verify", operationId: "verifyBookingLookupOtp",
    tags: lookupTag, summary: "Redeem current OTP once (BKG-11)", security: [],
    request: { body: requiredShowtimeBody(verification) },
    responses: { 200: lookupResponse("Booking-scoped grant. Keep it out of URLs and logs.", grant), ...lookupWriteErrors },
  });
  registry.registerPath({
    method: "get", path: basePath + "/detail", operationId: "getAuthorizedBookingDetail",
    tags: lookupTag, summary: "Read authorized booking and ticket detail (BKG-12)",
    security: [{ [bearerAuth.name]: [] }, { [bookingAccess.name]: [] }, { [guestCheckout.name]: [] }],
    description: "Send one explicit credential. The checkout cookie can read the confirmed Guest booking only when neither explicit credential is sent. A usable QR is returned for a valid ticket on a confirmed booking.",
    request: { params: bookingDetailParams },
    responses: {
      200: lookupResponse("Authorized projection with masked contact and retained prices.", authorizedDetail),
      400: lookupError("Multiple explicit credentials."),
      401: lookupError("Invalid account credentials."),
      403: lookupError("Disallowed account role."),
      404: lookupError("Booking missing or outside scope."),
      422: lookupError("Invalid booking ID."),
      429: lookupRateLimit,
      500: lookupError("Unexpected server error."),
    },
  });
  const cancellation = registerSharedSchema(registry, "BookingCancellation", z.strictObject({
    bookingId: z.uuid(),
    status: z.literal("cancelled"),
    cancelledAt: z.iso.datetime(),
    refundStatus: z.enum(["required", "completed"]),
  }), { example: {
    bookingId: "00000000-0000-4000-8000-000000000006", status: "cancelled",
    cancelledAt: "2026-12-26T10:04:00Z", refundStatus: "required",
  } });
  registry.registerPath({
    ...operationsBookingSecurity,
    method: "post", path: operationalBookingsPath + "/{bookingId}/cancel", operationId: "cancelOperationalBooking",
    summary: "Admin cancellation of a whole booking (OPS-09)",
    request: {
      params: bookingDetailParams,
      headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }),
      body: requiredShowtimeBody(adminCancellationInput),
    },
    responses: {
      ...operationalBookingErrors,
      200: lookupResponse("Cancellation committed or current authorized replay.", cancellation),
      400: lookupError("Invalid JSON, Content-Type or Idempotency-Key."),
      404: lookupError("Booking was not found."),
      409: lookupError("Booking is ineligible, the showtime is closed, or the key conflicts."),
      413: lookupError("Request body exceeds the configured limit."),
    },
  });

  const AudienceTicket = registerSharedSchema(registry, "AudienceTicket", audienceTicketSchema);
  const AudienceTicketPage = registerSharedSchema(registry, "AudienceTicketPage", pageSchema(AudienceTicket));
  const CheckInRequest = registerSharedSchema(registry, "CheckInRequest", checkInRequestSchema);
  const CheckInResult = registerSharedSchema(registry, "CheckInResult", checkInResponseSchema);
  const checkInSecurity = {
    tags: ["Ticket check-in"],
    security: [{ [bearerAuth.name]: [] }],
  };
  registry.registerPath({
    ...checkInSecurity,
    method: "get",
    path: "/api/v1/operations/showtimes/{showtimeId}/audience",
    operationId: "listShowtimeAudience",
    summary: "List scoped showtime audience tickets (OPS-10)",
    description: "Returns paginated, privacy-restricted audience tickets for Staff and Manager within their assigned cinema cluster. Never exposes QR tokens or unmasked PII.",
    request: {
      params: showtimeParamsSchema,
      query: audienceListQuerySchema,
    },
    responses: {
      200: lookupResponse("Paginated audience ticket page.", AudienceTicketPage),
      401: lookupError("Missing or invalid bearer session."),
      403: lookupError("Caller role is not permitted for audience inspection."),
      404: lookupError("Showtime is missing or outside the assigned cluster."),
      422: lookupError("Invalid showtime ID or query parameters."),
      500: lookupError("Unexpected server error."),
    },
  });
  registry.registerPath({
    ...checkInSecurity,
    method: "post",
    path: "/api/v1/operations/showtimes/{showtimeId}/check-in",
    operationId: "checkInTicket",
    summary: "Atomically admit a ticket by QR payload (OPS-11)",
    description: "Verifies QR payload, selected showtime, cluster scope, booking confirmation, unused status, and showtime cutoff atomically inside Core.",
    request: {
      params: showtimeParamsSchema,
      headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }),
      body: requiredShowtimeBody(CheckInRequest),
    },
    responses: {
      200: lookupResponse("Ticket admitted or safely replayed.", CheckInResult),
      400: lookupError("Invalid JSON, Content-Type, or Idempotency-Key."),
      401: lookupError("Missing, invalid, or revoked bearer session."),
      403: lookupError("Caller role is not permitted for check-in."),
      404: lookupError("Showtime is missing or outside the assigned cluster."),
      409: lookupError("TICKET_WRONG_SHOWTIME, TICKET_ALREADY_CHECKED_IN, TICKET_CANCELLED, SHOWTIME_CLOSED, or IDEMPOTENCY_CONFLICT."),
      413: lookupError("Request body exceeds the configured limit."),
      422: lookupError("VALIDATION_ERROR or TICKET_INVALID."),
      429: lookupRateLimit,
      500: lookupError("Unexpected server error."),
    },
  });
  registry.registerPath({
    method: "post", path: basePath + "/cancel", operationId: "cancelBooking",
    tags: lookupTag, summary: "Cancel a whole booking (BKG-13)",
    security: [{ [bearerAuth.name]: [] }, { [bookingAccess.name]: [] }],
    description: "A current owner or booking-scoped OTP grant can cancel the whole booking. An authorized replay returns the original cancellation time and current refund status. Concurrent requests wait for the booking transaction.",
    request: {
      params: bookingDetailParams,
      headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }),
      body: requiredShowtimeBody(cancelBookingInput),
    },
    responses: {
      200: lookupResponse("Committed cancellation and current refund status.", cancellation),
      400: lookupError("Invalid Idempotency-Key, invalid JSON or Content-Type, or multiple explicit credentials."),
      401: lookupError("Invalid account credentials."),
      403: lookupError("Disallowed account role."),
      404: lookupError("Booking missing or outside scope, or unusable booking grant."),
      409: lookupError("IDEMPOTENCY_CONFLICT for a changed request, SHOWTIME_CLOSED for the cutoff or sale closure, or CONFLICT for an ineligible booking, check-in or conflicting payment evidence."),
      413: lookupError("Request body exceeds the configured limit."),
      422: lookupError("Invalid booking ID or whole-booking confirmation."),
      429: lookupRateLimit,
      500: lookupError("Unexpected server error."),
    },
  });
  registry.registerPath({
    ...secured,
    method: "patch",
    path: basePath + "/checkout",
    operationId: "updateCheckout",
    summary: "Edit and reprice checkout (BKG-05)",
    description:
      "Supply contact or concessions or both. Unique combo IDs replace the selection. Zero removes a combo. Guest writes require an allowed Origin.",
    request: { params, body: requiredShowtimeBody(patch) },
    responses: bookingResponses(bookingSchema),
  });
  registry.registerPath({
    ...secured,
    method: "post",
    path: basePath + "/checkout-confirmation",
    operationId: "confirmCheckout",
    summary: "Lock the current review atomically (BKG-06)",
    request: {
      params,
      headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }),
      body: requiredShowtimeBody(z.strictObject({ expectedVersion: version, reviewVersion: version })),
    },
    responses: bookingResponses(bookingSchema),
  });
  const attempt = registerSharedSchema(registry, "PaymentAttempt", paymentAttemptSchema);
  const attemptExample = {
    id: "00000000-0000-4000-8000-000000000011",
    bookingId: "00000000-0000-4000-8000-000000000006",
    mode: "simulated",
    status: "pending",
    amountVnd: 90000,
    amountCollectedVnd: null,
    confirmation: "pending",
    compensation: "none",
    expiresAt: "2026-12-20T11:10:00Z",
    redirectUrl: null,
    canStartNewAttempt: false,
  };
  const attemptResponse = (description, example) => ({
    description, headers: checkoutHeaders, content: { "application/json": { schema: attempt, example } },
  });
  const attemptErrors = {
    400: jsonError("Malformed request or idempotency key."),
    401: jsonError("Missing or expired Customer credentials or Guest grant."),
    403: jsonError("Disallowed role or Origin."),
    404: jsonError("Booking or attempt not found in the authorized scope."),
    413: jsonError("Request payload exceeds configured limit."),
    422: jsonError("Invalid path or request body fields."),
    429: bookingResponses(attempt)[429],
    500: jsonError("Unexpected server error."),
  };
  registry.registerPath({
    ...secured,
    method: "post",
    path: basePath + "/payment-attempts",
    operationId: "initiateBookingPaymentAttempt",
    summary: "Accept simulated payment initiation (BKG-07)",
    request: {
      params,
      headers: z.object({ "Idempotency-Key": seatMapIdempotencyKeySchema }),
      body: requiredShowtimeBody(paymentAttemptRequestSchema),
    },
    responses: {
      ...attemptErrors,
      202: attemptResponse("Durably accepted attempt.", attemptExample),
      409: jsonError("CONFLICT, HOLD_EXPIRED, SHOWTIME_CLOSED, PAYMENT_IN_PROGRESS, PAYMENT_MODE_UNAVAILABLE or IDEMPOTENCY_CONFLICT."),
    },
  });
  registry.registerPath({
    ...secured,
    method: "get",
    path: basePath + "/payment-attempts/{attemptId}",
    operationId: "readBookingPaymentAttempt",
    summary: "Read the last verified payment attempt (BKG-08)",
    request: { params: params.extend({ attemptId: z.uuid() }) },
    responses: {
      ...attemptErrors,
      200: attemptResponse("Authorized current attempt.", { ...attemptExample, status: "succeeded", amountCollectedVnd: 90000 }),
    },
  });
  const paymentBearer = registry.registerComponent("securitySchemes", "PaymentServiceBearer", {
    type: "http", scheme: "bearer", bearerFormat: "JWT",
    description: "Payment service Ed25519 JWT for audience core-service with payment-events:write scope.",
  });
  const paymentEventKey = registry.registerComponent("securitySchemes", "PaymentEventApiKey", {
    type: "apiKey", in: "header", name: "X-API-Key",
  });
  registry.registerPath({
    method: "post",
    path: "/api/v1/internal/payment-events",
    operationId: "receivePaymentResult",
    tags: ["Payment events"],
    summary: "Receive an authenticated Payment attempt result (S2S-05)",
    description: "Supports the simulated payment_attempt_result slice of API Design §7.2. Compensation result handling is owned by T-042-04. The signature covers the original JSON bytes and the timestamp and event ID headers.",
    security: [{ [paymentBearer.name]: [], [paymentEventKey.name]: [] }],
    request: {
      headers: z.object({
        "X-Request-Id": z.string().min(1), "X-Event-Id": z.uuid(),
        "X-Timestamp": z.string().regex(/^\d{1,12}$/), "X-Signature": z.string().regex(/^sha256=[a-f0-9]{64}$/),
      }),
      body: requiredShowtimeBody(simulatedPaymentEventSchema),
    },
    responses: {
      204: { description: "Durably processed result or identical authenticated replay.", headers: checkoutHeaders },
      401: jsonError("Invalid service credentials, scope, signature or timestamp."),
      409: jsonError("Body digest conflict, inconsistent association or contradictory evidence."),
      413: jsonError("Request payload exceeds configured limit."),
      422: jsonError("Invalid payment event fields or header/body event ID mismatch."),
      503: jsonError("Payment confirmation is temporarily unavailable. Retry the original event."),
    },
  });
  const OperationsReportResponse = registerSharedSchema(
    registry,
    "OperationsReportResponse",
    operationsReportResponseSchema,
  );
  const OperationsReportOptionsResponse = registerSharedSchema(
    registry,
    "OperationsReportOptionsResponse",
    operationsReportOptionsResponseSchema,
  );
  const reportDatePattern = /^\d{4}-\d{2}-\d{2}$/;
  const operationsReportQueryOpenApi = z.object({
    dateFrom: z.string().regex(reportDatePattern).openapi({
      description: "Inclusive start date (YYYY-MM-DD) in Asia/Ho_Chi_Minh local showtime time.",
      example: "2026-12-01",
    }),
    dateTo: z.string().regex(reportDatePattern).openapi({
      description: "Inclusive end date (YYYY-MM-DD) in Asia/Ho_Chi_Minh local showtime time.",
      example: "2026-12-20",
    }),
    movieId: z.uuid().optional().openapi({
      description: "Optional movie UUID filter (active or archived).",
    }),
    cinemaId: z.uuid().optional().openapi({
      description:
        "Optional cinema cluster UUID filter. Managers omitting cinemaId or supplying their assigned cluster succeed; foreign cinemaId returns 404 RESOURCE_NOT_FOUND (BR-92, AVS-07).",
    }),
    groupBy: z
      .enum(["movie", "cinema", "date", "cinema_movie"])
      .optional()
      .openapi({
        description: "Breakdown grouping dimension (default: movie).",
        example: "movie",
      }),
    page: z.number().int().min(1).optional().openapi({
      description: "1-based breakdown page index (default: 1).",
      example: 1,
    }),
    pageSize: z.number().int().min(1).max(100).optional().openapi({
      description: "Breakdown page size (default: 20, max: 100).",
      example: 20,
    }),
  });
  const operationsReportOptionsQueryOpenApi = z.object({
    page: z.number().int().min(1).optional().openapi({
      description: "1-based page index applied to both option lists (default: 1).",
      example: 1,
    }),
    pageSize: z.number().int().min(1).max(100).optional().openapi({
      description: "Maximum items per option list (default: 20, max: 100).",
      example: 20,
    }),
    cinemaId: z.uuid().optional().openapi({
      description:
        "Optional cinema cluster UUID scope verification. Manager foreign cinemaId returns 404 RESOURCE_NOT_FOUND.",
    }),
    q: z.string().min(1).max(100).optional().openapi({
      description: "Optional case-insensitive substring filter for movie titles.",
    }),
  });
  const reportExample = {
    filters: {
      dateFrom: "2026-12-01",
      dateTo: "2026-12-20",
      timezone: "Asia/Ho_Chi_Minh",
      movieId: null,
      cinemaId: "11111111-1111-4111-8111-111111111111",
      groupBy: "movie",
    },
    scope: {
      role: "manager",
      isSystemWide: false,
      cinema: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Cinema Quận 1",
        status: "active",
      },
    },
    totals: {
      showtimeCount: 2,
      grossRevenueVnd: 300000,
      completedRefundsVnd: 100000,
      pendingRefundsVnd: 0,
      netRevenueVnd: 200000,
      netTicketsSold: 1,
      bookedPhysicalSeats: 2,
      sellablePhysicalSeats: 30,
      occupancyPercent: 6.67,
    },
    breakdown: {
      items: [
        {
          key: "cccc1111-1111-4111-8111-111111111111",
          label: "Dòng Sông Ký Ức",
          date: null,
          movie: {
            id: "cccc1111-1111-4111-8111-111111111111",
            title: "Dòng Sông Ký Ức",
            status: "active",
          },
          cinema: null,
          showtimeCount: 2,
          grossRevenueVnd: 300000,
          completedRefundsVnd: 100000,
          pendingRefundsVnd: 0,
          netRevenueVnd: 200000,
          netTicketsSold: 1,
          bookedPhysicalSeats: 2,
          sellablePhysicalSeats: 30,
          occupancyPercent: 6.67,
        },
      ],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    },
  };
  const reportOptionsExample = {
    scope: {
      role: "manager",
      isSystemWide: false,
      cinema: {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Cinema Quận 1",
        status: "active",
      },
    },
    cinemas: {
      items: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          name: "Cinema Quận 1",
          status: "active",
        },
      ],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    },
    movies: {
      items: [
        {
          id: "cccc1111-1111-4111-8111-111111111111",
          title: "Dòng Sông Ký Ức",
          status: "active",
        },
      ],
      page: 1,
      pageSize: 20,
      totalItems: 1,
    },
  };
  const reportError = (/** @type {string} */ description, headers = noStoreHeaders) => ({ ...jsonError(description), headers });
  const reportCommonErrors = {
    401: reportError("Missing, expired, invalid, or revoked credentials."),
    403: reportError("Manager or Admin role required (Customer and Staff denied)."),
    404: reportError("Cinema cluster not found or outside Manager assigned scope (BR-92, AVS-07)."),
    422: reportError("Invalid report filters, malformed/reversed calendar dates, unknown query keys, or pagination bounds."),
    429: reportError("Global IP rate limit exceeded.", noStoreHeaders.extend({
      "Retry-After": z.number().int().min(1),
    })),
    500: reportError("Unexpected internal server error."),
  };
  registry.registerPath({
    method: "get",
    path: "/api/v1/operations/reports",
    operationId: "getOperationsBusinessReport",
    tags: ["Business reports"],
    summary: "Get scoped business reports and statistics (OPS-12)",
    description:
      "Aggregates gross/net VND revenue, completed and pending cancellation refunds, net tickets sold (1 Couple = 1 ticket), and weighted physical-seat occupancy (1 Couple = 2 physical seats) in Asia/Ho_Chi_Minh local showtime date boundaries across on_sale, started, and completed showtimes (BR-94..BR-97, BR-106).",
    security: [{ [bearerAuth.name]: [] }],
    request: { query: operationsReportQueryOpenApi },
    responses: {
      200: {
        description: "Consistent business report snapshot with totals and paginated breakdown.",
        headers: noStoreHeaders,
        content: {
          "application/json": {
            schema: OperationsReportResponse,
            example: reportExample,
          },
        },
      },
      ...reportCommonErrors,
    },
  });
  registry.registerPath({
    method: "get",
    path: "/api/v1/operations/reports/options",
    operationId: "getOperationsReportOptions",
    tags: ["Business reports"],
    summary: "List scoped filter options for business reports (OPS-13)",
    description:
      "Returns the caller's authorized cinema scope, paginated cinema clusters and movies using the same page and pageSize with separate totals. Cinema clusters are scoped (restricted strictly to the assigned cluster for Manager), and movies with qualifying showtimes in that cluster for Manager (or filtered cluster / full catalog for Admin), retaining archived historical records (BR-92, BR-106).",
    security: [{ [bearerAuth.name]: [] }],
    request: { query: operationsReportOptionsQueryOpenApi },
    responses: {
      200: {
        description: "Scoped cinema cluster and movie filter options.",
        headers: noStoreHeaders,
        content: {
          "application/json": {
            schema: OperationsReportOptionsResponse,
            example: reportOptionsExample,
          },
        },
      },
      ...reportCommonErrors,
    },
  });
  const generator = new OpenApiGeneratorV31(registry.definitions);
  const document = generator.generateDocument({
    openapi: "3.1.0",
    info: {
      title: "Cinema Booking System — Core Service API",
      version: "1.0.0",
      description:
        "Public authentication, session lifecycle, and operational readiness REST API for the Cinema Booking System Core Service.",
      license: {
        name: "MIT",
        identifier: "MIT",
      },
    },
    servers: [
      {
        url: "/",
        description: "Same-origin API proxy",
      },
      {
        url: "http://core:4000",
        description: "Internal Docker Compose Core Service",
      },
    ],
    tags: [
      { name: "Payment events", description: "Internal Payment-to-Core event delivery." },
      { name: "Booking lookup", description: "Code-based summary, OTP and authorized ticket detail." },
      {
        name: "Operations",
        description: "Service health and readiness endpoints.",
      },
      {
        name: "Business reports",
        description: "Manager-scoped and Admin system-wide revenue, ticket sales, and physical-seat occupancy reports (OPS-12, OPS-13).",
      },
      {
        name: "Showtime operations",
        description: "Scoped showtime reads and scheduling options.",
      },
      {
        name: "Ticket check-in",
        description: "Scoped showtime audience lists and atomic QR ticket check-in (OPS-10..OPS-11).",
      },
      {
        name: "Seat reservations",
        description: "Public seat inventory, Guest and Customer holds, and committed availability updates.",
      },
      {
        name: "Authentication",
        description: "Customer registration, email verification, credential sign-in, single-use refresh rotation, and logout.",
      },
      {
        name: "Customer Account",
        description: "Authenticated Customer profile management, dual-mailbox email change, and owned booking history (ACC-01 through ACC-05).",
      },
      {
        name: "Public Discovery",
        description: "Public movie discovery, autocomplete suggestions, active cinema cluster options, movie details, and showtime availability (PUB-01 through PUB-05).",
      },
      {
        name: "Cinema configuration",
        description: "Admin operations for cinema clusters.",
      },
      {
        name: "User administration",
        description: "Admin-only account reads, operational invitation and account updates (ADM-25..ADM-29).",
      },
      {
        name: "Admin Catalog",
        description: "Admin-only movie genre and movie catalog management (ADM-11 through ADM-16).",
      },
      {
        name: "Admin Pricing",
        description: "Admin-only ticket price-table configuration, conflict warnings, and showtime pricing resolution preview (ADM-17..ADM-20).",
      },
      {
        name: "Admin Concessions",
        description: "Admin-only concession combo configuration and archive/restore lifecycle (ADM-21..ADM-24).",
      },
    ],
  });
  return { ...document, "x-websocket": {
    path: "/ws",
    description: "Upgrade from an allowed Origin. Wait for subscribed before requesting BKG-01. On a gap, reconnect, or RESYNC_REQUIRED, reload BKG-01. See API design §§6.5 and 11.8.",
    clientMessages: ["subscribe", "unsubscribe"],
    serverMessages: ["subscribed", "seatAvailabilityChanged", "error"],
    upgradeStatus: [101, 403, 429, 503],
  } };
}
