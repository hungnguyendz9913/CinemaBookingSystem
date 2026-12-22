# Payment Service

Payment owns simulated execution in `payment_db`. Core owns the locked checkout and booking confirmation. Start the service in the development Compose stack with `docker compose up -d --build --wait payment`. The Dockerfile runs Knex migrations before starting Payment. `/health` reports readiness using the Payment database.

| Operation | Purpose |
|---|---|
| `S2S-01 POST /api/v1/internal/payment-attempts` | Accept a simulated command and return the durable execution. A matching `operationId` replay returns the existing execution. |
| `S2S-02 GET /api/v1/internal/payment-attempts/by-operation/{operationId}` | Return the current execution and its verified outcome to Core. |
| `GET /openapi.json` and `GET /docs` | Serve the API contract and Swagger UI on the private service network. |

Set `PAYMENT_DATABASE_URL`, `CORE_S2S_ED25519_PUBLIC_KEY`, and `CORE_PAYMENT_API_KEY_HASH` in the service environment. `CORE_PAYMENT_API_KEY_HASH` is the SHA-256 hex digest of Core's Payment API key. Transport requests require `X-Request-Id`, the API key, and a short-lived Core service bearer token for the `payment-service` audience. Use `payment:write` for initiation and `payment:read` for lookup. Local Compose supplies development defaults. Set dedicated secrets for shared and production environments.

The migrations create `payments`, `payment_inbox_events` and `payment_outbox_events` in that order. Terminal execution and its pending `payment_attempt_result` event commit together.

For the Core handoff, `BKG-07` sends the locked VND amount, the checkout deadline and the same initiation `operationId` on each retry. `BKG-08` can recover the current execution through `S2S-02` by operation ID. The follow-up integration delivers pending events to Core through `S2S-05`. Enable live Core traffic with that integration so booking outcomes can be reconciled. See `doc/api-design.md` §§7.1–7.2 and the `add-payment-simulation` OpenSpec design.

Run `pnpm --dir services/payment test:unit`, `node scripts/isolated.js integration payment`, and `node scripts/isolated.js coverage payment` from the repo root. Regenerate the contract with `pnpm --dir services/payment openapi:generate` and lint it with `pnpm --dir services/payment check:openapi`.
