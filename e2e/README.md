# End-to-End Test Suite (`e2e`)

Playwright browser tests exercising the full integrated Docker Compose stack (`web` Nginx + `core` + `notification` + `postgres` + `mailpit`, `--profile e2e`) without stubbing backend services or SMTP delivery.

## Covered Journeys

- **`UC-02` / `UF-01` / `UF-02` (`1280 px`):**
  - Customer registration on `/register` (`SCR-AUTH-02`, passwordless per `DEC-03`, `AUTH-02` generic feedback + 60s resend cooldown).
  - Real email delivery through Core Outbox → Notification S2S intake → Nodemailer SMTP → Mailpit API.
  - Verification link redemption on `/verify-email#token=...` (`SCR-AUTH-03`): immediate `#token=` fragment cleanup, zero GET mutations (reopening link keeps proof valid), `422` password-matches-email retry preserving RAM token, `200 OK` `AUTH-04` with zero auto-login and zero Web Storage writes, and single-use rejection (`AUTH-05`).
  - Credential sign-in on `/sign-in` (`SCR-AUTH-01`) ignoring untrusted external `returnTo` URLs, `PublicShell` Customer navigation, consecutive page reloads exercising single-use `/api/v1/auth/refresh` rotation without reuse false positives, `UF-11` `/forbidden` & `404` recovery (`SCR-SYS-01`), and `POST /api/v1/auth/logout` rejecting subsequent protected access.
- **Role Navigation Boundaries (`1280 px`):**
  - `Staff` (`staff.q1@cinema.local`): `Suất chiếu` only; `/operations/reports` → `/forbidden`.
  - `Manager` (`manager.q1@cinema.local`): `Suất chiếu`, `Đặt chỗ`, `Báo cáo`; `/admin/cinemas` → `/forbidden`.
  - `Admin` (`admin@cinema.local`): 9 config/operational items, zero check-in links, `/operations/showtimes/:id/check-in` → `/forbidden`.
- **Responsive Layouts (`768 px` Tablet & `360 px` Mobile):**
  - `OpsAdminShell` collapsible drawer at `768 px` with zero horizontal page overflow.
  - `PublicShell` compact drawer at `360 px` with `>= 44 × 44 px` touch targets and zero horizontal overflow.
- **`UC-17` Admin Catalog (`1280 px` & `768 px`, `e2e/tests/admin-catalog.spec.js`):**
  - Admin sign-in → `/admin/genres` (`SCR-ADM-06`) create + case-insensitive `409` duplicate block (`M-03`) + URL search → `/admin/movies/new` (`SCR-ADM-08`) create with genre & Cloudinary poster → `/admin/movies` (`SCR-ADM-07`) filter/edit/archive/restore (`M-05`, `M-08`, `M-09`) → `768 px` overflow & Customer `/forbidden` guard (`SEC-03`).

## Running Locally

```bash
# Run on an isolated ephemeral Compose stack (builds web, core, notification, e2e and tears down cleanly)
pnpm run test:e2e

# Static checks for the e2e workspace
pnpm --filter ./e2e run lint
pnpm --filter ./e2e run typecheck
```

## Environment Variables

| Variable | Default in Compose `--profile e2e` | Purpose |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:3000` | The isolated Playwright container shares the Web network namespace. Loopback reaches Nginx and supports Secure checkout cookies. Core still uses the `cinema-web` alias for email links. |
| `MAILPIT_URL` | `http://mailpit:8025` | Mailpit HTTP API used to fetch verification emails |
