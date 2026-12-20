# `@cinema-booking-system/shared`

Pure ES2023 ESM shared contracts, normalizers, and browser-safe Zod 4 validation schemas for the Cinema Booking System (`AD-10`, `doc/system-architecture.md §7.1`).

## Purity & Isolation Guarantees

- Runtime dependencies: `zod` 4 only (zero Express, Knex, `pg`, DOM, or `process.env` imports).
- Marked `"sideEffects": false` with explicit subpath exports for Vite tree-shaking (`QAS-04`).
- OpenAPI metadata (`@asteasolutions/zod-to-openapi`) remains strictly inside Express service workspaces.

## Subpath Exports

| Import Path | Purpose |
| --- | --- |
| `@cinema-booking-system/shared/contracts` | Canonical `ROLES`, `ROLE_LIST`, `OPERATIONAL_ROLES`, `CLUSTER_SCOPED_ROLES`, `CATALOG_STATUSES`, `CATALOG_STATUS_LIST`, `SHOWTIME_STATUSES`, `SHOWTIME_FORMATS`, `TIME_SLOTS`, `DISCOVERY_SORT_OPTIONS`, `ERROR_CODES` (including `CATALOG_IN_USE`), `NOTIFICATION_TEMPLATE_TYPES`, `S2S_CONTRACTS`, and `createErrorEnvelope`. |
| `@cinema-booking-system/shared/domain` | Browser-safe pure domain helpers: `isShowtimeBookable` (`BR-56`), `resolveTimeSlotWindow` (`DB-REV-01`, `M-02`), `parseCalendarDateParts`, and `isValidCalendarDate`. |
| `@cinema-booking-system/shared/formatters` | Pure normalizers and cinema-local formatters (`normalizeEmail`, `normalizeFullName`, `hasControlCharacters`, `utf8ByteLength`, `validateSetupPasswordBytes`, `validateLoginPasswordBytes`, `isPasswordEqualToIdentity`, `formatCinemaDate`, `formatCinemaTime`). |
| `@cinema-booking-system/shared/schemas` | Browser-safe Zod 4 schemas for Auth endpoints, Admin genre/movie catalog (`ADM-11`–`ADM-16`), Public discovery (`PUB-01`–`PUB-05`), `isValidCloudinaryPosterUrl` / `createPosterUrlSchema`, `pageSchema`, allowlisted DTOs, error envelopes, health probes, and Core-to-Notification S2S contracts. |

## Verification

```bash
pnpm --filter ./packages/shared run lint
pnpm --filter ./packages/shared run typecheck
pnpm --filter ./packages/shared run test:unit
```
