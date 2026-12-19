# `@cinema-booking-system/shared`

Pure ES2023 ESM shared contracts, normalizers, VND/date/time formatters, and browser-safe Zod 4 validation schemas for the Cinema Booking System (`AD-10`, `doc/system-architecture.md §7.1`).

## Purity & Isolation Guarantees

- Runtime dependencies: `zod` 4 only (zero Express, Knex, `pg`, DOM, or `process.env` imports).
- Marked `"sideEffects": false` with explicit subpath exports for Vite tree-shaking (`QAS-04`).
- OpenAPI metadata (`@asteasolutions/zod-to-openapi`) remains strictly inside Express service workspaces.

## Subpath Exports

| Import Path | Purpose |
| --- | --- |
| `@cinema-booking-system/shared/contracts` | Canonical `ROLES`, `ROLE_LIST`, `OPERATIONAL_ROLES`, `CLUSTER_SCOPED_ROLES`, `CATALOG_STATUSES`, `CATALOG_STATUS_LIST`, `INT32_BOUNDS`, `SCREENING_FORMATS`, `DAY_TYPES`, `TIME_SLOTS`, `SEAT_TYPES`, `PRICE_RESOLUTION_STATUSES`, `ERROR_CODES` (including `CATALOG_IN_USE`, `PRICE_TABLE_UNAVAILABLE`, `PRICE_TABLE_CONFLICT`, `COMBO_UNAVAILABLE`), `NOTIFICATION_TEMPLATE_TYPES`, `S2S_CONTRACTS`, and `createErrorEnvelope`. |
| `@cinema-booking-system/shared/formatters` | Pure `normalizeEmail`, `normalizeFullName`, `normalizeGenreName`, `normalizeSearchText`, `tokenizeSearchQuery`, `hasControlCharacters`, `utf8ByteLength`, `validateSetupPasswordBytes`, `validateLoginPasswordBytes`, `isPasswordEqualToIdentity`, `VIETNAM_TIME_ZONE`, `isValidCalendarDate`, `formatVnd`, `formatDateVn`, `formatTimeVn`, and `formatDateTimeVn`. |
| `@cinema-booking-system/shared/schemas` | Browser-safe Zod 4 schemas for Auth endpoints, Cinema/Room/Seat Map, Admin genre/movie catalog (`ADM-11`–`ADM-16`), Admin ticket price tables & concession combos (`ADM-17`–`ADM-24`), `isValidCloudinaryPosterUrl` / `createPosterUrlSchema`, `pageSchema`, allowlisted DTOs, error envelopes, health probes, and Core-to-Notification S2S contracts. |

## Verification

```bash
pnpm --filter ./packages/shared run lint
pnpm --filter ./packages/shared run typecheck
pnpm --filter ./packages/shared run test:unit
```
