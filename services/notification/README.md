# Notification Service (`services/notification`)

Internal asynchronous email delivery service for the Cinema Booking System (`AD-01`, `AD-04`, `DEC-10`, `SEC-07`, `SEC-08`, `OPS-03`).

## Responsibilities

- Exposes internal S2S job intake `POST /api/v1/internal/notifications/jobs` (no browser CORS).
- Enforces dual-factor S2S authentication (`X-API-Key` verified with `crypto.timingSafeEqual` against `CORE_S2S_API_KEY_HASH` + `Ed25519` JWT with `iss: core-service`, `aud: notification-service`, `scope: notification:write`, `exp - iat <= 60s`) and required `X-Request-Id` prior to inbox deduplication.
- Deduplicates deliveries atomically via `notification_inbox_events (sender_service, delivery_id)` (`202` on identical replay, `409 CONFLICT` on conflicting payload digest).
- Encrypts `notification_jobs.payload_ciphertext` at rest using AES-256-GCM with `keyId` and AAD (`deliveryId:templateType`), and scrubs `payload_ciphertext = NULL` immediately upon `sent`, `failed_terminal`, or `send_before` expiry.
- Renders HTML-escaped `email_verification` templates pinning links to `<APP_ORIGIN>/verify-email#<token>` and dispatches over SMTP with a `15s` timeout, `60s` `FOR UPDATE SKIP LOCKED` lease, max `4` attempts (`30s`, `2m`, `5m` backoff), stable RFC-5322 `Message-ID`, and sanitized `delivery_attempts` audit records.
- Serves live OpenAPI 3.1 contract at `/openapi.json` and Swagger UI at `/docs`.

## Environment Variables

Validated fail-fast on startup in `src/config/env.js`:

| Variable | Description |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PORT` | HTTP listen port (default `4002`) |
| `NOTIFICATION_DATABASE_URL` | PostgreSQL connection URL for `notification_db` |
| `APP_ORIGIN` | Allowed public SPA origin for verification link validation |
| `LOG_LEVEL` | `pino` log level (default `info`) |
| `JSON_BODY_LIMIT` | Express JSON payload limit (default `100kb`) |
| `NOTIFICATION_PAYLOAD_ENCRYPTION_KEY` | 256-bit hex AES-GCM key (`<keyId>:<64-hex>`) |
| `CORE_S2S_ED25519_PUBLIC_KEY` | Core S2S Ed25519 public key (PEM or base64 SPKI DER) |
| `CORE_S2S_API_KEY_HASH` | SHA-256 hex digest of the shared `X-API-Key` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_REQUIRE_TLS`, `SMTP_USER`, `SMTP_PASS` | SMTP server configuration (Mailpit in local/test) |
| `EMAIL_FROM` | Sender address for outbound transactional email |

## Scripts

```bash
pnpm --filter ./services/notification run lint
pnpm --filter ./services/notification run typecheck
pnpm --filter ./services/notification run test:unit
pnpm --filter ./services/notification run openapi:generate
pnpm --filter ./services/notification run check:openapi
node scripts/isolated.js integration notification
node scripts/isolated.js coverage notification
```
