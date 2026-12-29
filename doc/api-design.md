# API Contracts for Discovery, Configuration, and Checkout

**Status** Design decisions confirmed by the team · **Issue** [DESIGN-API-01 (#22)](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/22)

## 1. Scope and sources

This document covers the 24 screens listed in issue #22, the approved user administration and Staff/Manager activation flows from [issue #39](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/39), and the proposed business reporting endpoints from [issue #47](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/47). Core owns the browser API.
Payment owns payment attempts, provider evidence and compensation execution.
Notification owns email submission. The browser reaches Payment outcomes and
ticket status through Core. Services communicate through authenticated interfaces
and retain independent databases. [Architecture §§2, 4–6 and 11](system-architecture.md#4-data-ownership-and-transactional-scope)

The six identity endpoints in [issue #20](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/20)
are inherited. This document uses the [Core OpenAPI](https://github.com/hungnguyendz9913/CinemaBookingSystem/blob/887735df9edc6ecbf18b252909b106d0889f6e78/services/core/openapi.yaml)
and [Notification OpenAPI](https://github.com/hungnguyendz9913/CinemaBookingSystem/blob/887735df9edc6ecbf18b252909b106d0889f6e78/services/notification/openapi.yaml)
from [PR #25](https://github.com/hungnguyendz9913/CinemaBookingSystem/pull/25)
at commit `887735d`. Customer email change is a profile capability in
`SCR-ACC-01` under `BR-111`. Operational activation (Issue #39) is specified in
[§4.3](#43-operational-activation), password change and password recovery
(`CRD-01`–`CRD-03`, extended in Issue #38 via OpenSpec `password-management`)
are specified in [§4.4](#44-password-management) and [§7.2](#72-events-and-notifications),
and Customer Google sign-in and explicit account linking (`OAU-00`–`OAU-03`,
extended in Issue #75 / `EXT-04` via OpenSpec `google-oauth-and-linking`) are
specified in [§4.5](#45-google-oauth-sign-in-and-account-linking-ext-04) along
with the additive `Profile.googleAccount` status in [§4.2](#42-customer-account).
The LLM assistant remains a separate contract. This document includes the
interfaces that the scoped screens use to enter or recover from those adjacent
flows. Configuration of providers and implementation belong to their respective work.
The [#44 supplement](#66-booking-lookup-ticket-detail-and-cancellation-44)
records the approved self-service booking contracts,
[§5.7](#57-audience-list-and-qr-check-in-45) records the approved #45 check-in
contracts (`OPS-10`, `OPS-11`), and
[§5.8](#58-business-reports-and-statistics-47) records the proposed Manager/Admin
reporting contracts (`OPS-12`, `OPS-13`) pending review.

| Source | Application |
| --- | --- |
| [Requirements](requirement.md), [business rules](business-rules.md), [actor analysis](actor-analysis.md), [domain model](domain-model.md) | Scope, approved policies, roles and resource ownership |
| [Architecture](system-architecture.md), [database design](database-design.md) | Interfaces, security, transaction boundaries and data constraints |
| [Use cases](use-cases.md), [business processes](business-processes.md), [state models](state-models.md) | Success paths, lifecycle rules and failure handling |
| [Screen specification](screen-specification.md), [sitemap](sitemap.md), [user flows](user-flows.md), [UI states](ui-states.md), [traceability](ui-traceability.md), [prototype](ui-prototype.md) | Screen actions, role variants, routing, responsive coverage and feedback |

The team confirmed the 13 decision groups underlying these contracts.
Business rules and architecture decisions govern policy. See
[§10](#10-source-alignment-and-verification) for source differences and integration checks.

## 2. Common contract

- All paths in the endpoint tables are relative to `/api/v1`. Use plural
  resource names, camelCase JSON, and Vietnamese UI text. Responses contain a
  resource directly or a `Page<T>` object. Requests with JSON bodies send
  `Content-Type: application/json`. Reject unknown write fields. GET reads have
  no request body. The read-only booking-code searches in §§5.6 and 6.6 use JSON POST bodies. Sources: `ARC-05`, `ARC-07` and `SEC-04`.
- `Id` is a UUID string. `Date` is `YYYY-MM-DD`. `Instant` is an RFC 3339
  timestamp with an explicit offset, emitted in UTC. Calendar filters and
  local time windows use `Asia/Ho_Chi_Minh`. Date ranges are inclusive and
  reject reversed bounds. Amounts named `*Vnd` are nonnegative JSON integers
  within the safe integer range. Unit prices, quantities, line subtotals
  and duration have an upper bound of 2,147,483,647. Priority is a signed
  32-bit integer. Overflow returns `422 VALIDATION_ERROR`. Core calculates the amount
  once per review and again at lock. Payment uses the locked value.
- `Page<T> = {items: T[], page: integer, pageSize: integer, totalItems: integer}`.
  Default to page 1, size 20, cap size at 100 and reject invalid inputs. Use a
  stable ID tie-breaker for sort order. A valid query with no results returns an
  empty page. Only `PUB-01` accepts `sort`. Other orders are fixed as documented.
  Reject unsupported filters or sorts with `422 VALIDATION_ERROR`. Page/search
  adds optional `q` (trimmed, 1–100 characters, case-insensitive substring
  of the displayed name, title or option label). Use the same length for
  discovery search except autocomplete. Omitted filters apply no restriction.
- In schema declarations, `?` means optional, `Nullable<T>` permits JSON
  `null`, and `enum(a, b)` names accepted values. Other fields are required.
  PATCH preserves omitted fields. A nullable field accepts explicit `null`
  to clear its value. Reject an empty PATCH. Examples that use `movieId`,
  `bookingId` or similar stand-ins assume valid fixture UUIDs. Examples with
  named request/response objects refer to the schemas in the same section.
- Core returns the #20 `ErrorEnvelope` with `code`, `message`,
  `requestId` and optional `details: {field, message}[]`. Carry the
  correlation ID as `X-Request-Id` across services. Use the existing codes
  for common errors. Clients use the error code and current resource state
  to choose the next action.
  Never include stack traces, private provider data, raw proof, passwords or
  SQL details. [Architecture §5.2](system-architecture.md#52-rest-api-conventions-and-openapi-31)

| HTTP status | Rule |
| --- | --- |
| `200`, `201`, `202`, `204` | Query or applied update, created resource, durable acceptance with further work pending, or empty acknowledgement |
| `400`, `422` | Malformed request shape or a well-formed request that fails field or domain validation |
| `401`, `403`, `404` | Missing or invalid credential, wrong role or untrusted Origin, or missing resource including wrong owner or cinema cluster (`BR-70`, `BR-92`) |
| `409` | Resource or command conflict. Refetch after a stale write or disputed seat. |
| `413`, `429` | Payload cap or rate limit. Return `Retry-After` when known. |
| `500`, `502`, `503`, `504` | Safe unexpected error, disabled/temporarily unavailable optional extension provider (`503`), or unresolved transport failure. Status reads keep the last verified outcome and preserve uncertainty. |

The following codes extend the #20 error enum without changing the envelope.

| Candidate code | HTTP | Trigger and client action |
| --- | --- | --- |
| `SEAT_UNAVAILABLE` | `409` | Another caller owns a requested seat. Refresh availability and the current booking. |
| `HOLD_EXPIRED`, `SHOWTIME_CLOSED` | `409` | Core time or showtime state blocks the command. Return to seat selection or fetch the current payment result. |
| `INVALID_SEAT_SELECTION` | `422` | Invalid units, incomplete Couple unit or an isolated-seat violation under BR-86. Use `details` to identify the applicable selection field. |
| `CHECKOUT_LOCKED`, `QUOTE_CHANGED` | `409` | A locked checkout rejected an edit, or prices/inputs changed before lock. Render the latest authoritative booking. |
| `PRICE_TABLE_UNAVAILABLE`, `PRICE_TABLE_CONFLICT`, `COMBO_UNAVAILABLE` | `409` | Review cannot lock while pricing is unresolved or a selected combo has been archived. Refetch the review and use available selections. |
| `PAYMENT_IN_PROGRESS`, `PAYMENT_MODE_UNAVAILABLE` | `409` | Core refuses another attempt or an unavailable mode. Inspect the existing attempt or re-read allowed modes. |
| `INVALID_SHOWTIME_TRANSITION`, `SHOWTIME_OVERLAP`, `CATALOG_IN_USE`, `LAYOUT_VERSION_CONFLICT` | `409` | Schedule, archive or publish conflicts with current stored state. Refetch the relevant Admin/Operations record. |
| `BOOKING_VERSION_CONFLICT` | `409` | A different edit won. Reload the booking and ask the user to review their selection. |
| `SHOWTIME_SEAT_HISTORY` | `409` | A room change would break historical references. Preserve the original schedule. |
| `OPERATION_PENDING` | `409` | Wait for `Retry-After` and replay the original key. |
| `IDEMPOTENCY_CONFLICT` | `409` | An existing operation key was reused with changed input. Reconcile the original operation before issuing a new intent. |
| `TICKET_INVALID` | `422` | Submitted QR payload does not match any valid issued ticket. Prompt the operator to rescan without disclosing private data. |
| `TICKET_WRONG_SHOWTIME`, `TICKET_ALREADY_CHECKED_IN`, `TICKET_CANCELLED` | `409` | Ticket belongs to another showtime, was already checked in, or belongs to a cancelled/unconfirmed booking. Render the specific Vietnamese rejection state; never treat duplicate scans as success. |
| `AUTH_OAUTH_INVALID` | `401` | Missing, expired, replayed, or browser-mismatched OAuth `state`/`nonce`/cookie, invalid Google ID token (`sig`/`iss`/`aud`/`exp`), or non-boolean/`false` `email_verified` (`QAS-22`). Issue zero sessions; prompt the user to retry cleanly. |
| `AUTH_OAUTH_CANCELLED` | `400` | User cancelled consent on Google (`error=access_denied`). Core consumes and scrubs the flow without touching any existing `refresh_token`; return safely to sign-in or profile. |
| `AUTH_OAUTH_INELIGIBLE` | `403` | Uniform non-enumerating rejection for Google sign-in (`BR-104`): linked user locked/unverified/non-Customer, local email collision (never auto-links), or unlinked non-authoritative email requiring `BR-98` local verification. Offer generic existing-sign-in or registration guidance. |
| `AUTH_OAUTH_LINK_CONFLICT` | `409` | Explicit Google linking failed because verified emails do not match, Google `sub` is already linked to another account, or Customer already has a linked Google identity (`BR-104`). Preserve both accounts and the active session. |
| `AUTH_OAUTH_UNAVAILABLE` | `503` | Google OAuth is not configured on Core or Google's OIDC endpoints timed out/failed (`AD-11`, `QAS-23`). Local auth and profile flows remain usable. |

```json
{
  "code": "SEAT_UNAVAILABLE",
  "message": "Ghế vừa được giữ bởi khách khác.",
  "requestId": "req-demo-23",
  "details": [{"field": "unitIds", "message": "Tải lại sơ đồ ghế để chọn lại."}]
}
```

See [§11](#11-endpoint-request-and-response-examples) for paired HTTP examples,
request headers and route-specific errors for each operation.

### 2.1 Authorization, privacy and repeat requests

| Access | Requirement |
| --- | --- |
| Public | Discovery and public seat snapshot use allowlisted DTOs. Exclude archived catalog and venues, drafts, personal information and hold ownership. |
| Customer | Send `Authorization: Bearer <access-token>`. Resolve profile and history from the session. Check booking ownership server-side on every booking read and command. |
| Guest | Use the checkout cookie in §6. An opaque booking ID identifies a resource and Core checks its grant. Lookup by code and its OTP grant follow `BR-102` and `BR-103`. |
| Admin | Require the Admin role for administrative catalog, venue, layout, pricing and user-management routes. |
| Operations | Require Staff, Manager or Admin for showtime reads. Restrict Staff/Manager to the assigned cluster and Staff to the audience-selection view. Only Manager and Admin may obtain scheduling options or write showtimes. |
| Services and provider | Authenticate caller, audience and operation scope before processing or deduplicating messages. VNPAY uses the provider signature. See §7. |

Return `Cache-Control: no-store` on private, credential and checkout responses.
Prevent logging of credentials, booking codes, OTPs, QR values, contact data and
gateway redirect payloads. Rate-limit discovery autocomplete, holds per
principal/session and IP, credential proofs, payment initiation and status polling.
Keep the active-hold limits in addition to request throttles. Reuse verified #20
middleware. Cookie-authenticated write requests use same-origin JSON and validate
Origin against the configured frontend. [SEC-03–SEC-09 and AD-06](system-architecture.md#82-security-control-allocation-sec-01sec-09) ·
[OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)

Routes marked **Key** require a case-sensitive `Idempotency-Key` matching
`^[A-Za-z0-9_-]{16,128}$`. Generate a fresh UUID per intent. After a timeout,
read current state or replay the same key under the same principal, operation
and target. Authorization is checked on every replay.

| Request | Result |
| --- | --- |
| Same key and input, ignoring JSON object key order and unit ID order | Return the original result or pending ID before checking versions. Preserve the hold deadline and never restore expired access or redirects. |
| Original request still running | Wait for its result or return `409 OPERATION_PENDING` with `Retry-After` in seconds. |
| Same key with different input | `409 IDEMPOTENCY_CONFLICT` |

Nonfinancial keys remain valid for 24 hours after completion. Refetch state
after that window. Financial keys follow [DEC-10](system-architecture.md#54-delivery-guarantees).

### 2.2 Backward compatibility

Keep existing requests, responses and event semantics compatible within
`/api/v1`. New endpoints and optional request fields may use v1 when
omitting the new fields preserves existing behavior. Check consumers
before adding response fields, event variants, enum values or error codes.
Strict schemas can reject additions. For example, deploy Notification
support for a new template before Core starts sending it.

Removing or renaming a field, changing its type or meaning, or making
an optional input required is a breaking change. Introduce a new API
version for incompatible HTTP changes and a separately versioned contract
for incompatible events. Document affected consumers, migration steps and
retirement criteria in OpenSpec. Keep the old contract available during migration.

## 3. Screen-to-API matrix

The IDs below point to operation definitions in §§4–6. Role and responsive
variants reuse the same operation where the workflow is shared. The display
layer handles layout, labels and navigation. Links into other screens cross
the boundary described in §9. [Screen specification](screen-specification.md#9-requirement-and-use-case-coverage) ·
[UI state applicability](ui-states.md#14-per-screen-state-applicability)

| Screen | Use case / requirement | Operation IDs |
| --- | --- | --- |
| `SCR-AUTH-01` | `UC-08`, `FR-10`, `EXT-04`, `BR-104/109/110`, `SEC-02/06/08` | `CRD-02/03` (recovery & one-time reset); `CRD-01` in signed-in shells for all four local roles; `OAU-00/01` (Google sign-in when enabled) |
| `SCR-AUTH-02` | `UC-07`, `FR-10`, `EXT-04`, `BR-98/104` | Inherited `register` / `resendVerification`; `OAU-00/01` (Google sign-in when enabled) |
| `/auth/google/callback` | `UC-08/09`, `EXT-04`, `BR-104`, `QAS-22` | `OAU-03` (sign-in & explicit link completion or cancellation) |
| `SCR-PUB-01` | `UC-06`, `FR-01/02`, `BR-56/106` | `PUB-01/02/03`, `PUB-05` for the full schedule |
| `SCR-PUB-02` | `UC-06`, `FR-01/02`, `BR-56/106` | `PUB-03/04/05` |
| `SCR-ACC-01` | `UC-09/08`, `FR-10`, `EXT-04`, `BR-99/104/109/111` | `ACC-01/02/04/05`, `CRD-01` (local password change), `OAU-02` (explicit Google linking) |
| `SCR-ACC-02` | `UC-09/14`, `FR-10`, `BR-37/70` | `ACC-03`, `BKG-04` at the booking detail boundary |
| `SCR-ADM-01` | `UC-16`, `FR-11`, `BR-106` | `ADM-01` |
| `SCR-ADM-02` | `UC-16`, `FR-11`, `BR-106` | `ADM-02/03/04` |
| `SCR-ADM-03` | `UC-16`, `FR-11`, `BR-106/107` | `ADM-03/05` |
| `SCR-ADM-04` | `UC-16`, `FR-11`, `BR-106/107` | `ADM-03/06/07/08` |
| `SCR-ADM-05` | `UC-16/10`, `FR-03/11`, `BR-01/07/15/87/88/107` | `ADM-09/10` |
| `SCR-ADM-06` | `UC-17`, `FR-12`, `BR-105` | `ADM-11/12/12B` |
| `SCR-ADM-07` | `UC-17`, `FR-12`, `BR-106` | `ADM-11/13` |
| `SCR-ADM-08` | `UC-17`, `FR-12`, `BR-105–107` | `ADM-11/14/15/16/16B` |
| `SCR-ADM-09` | `UC-18`, `FR-13`, `BR-18–20/81–83` | `ADM-17` |
| `SCR-ADM-10` | `UC-18`, `FR-13`, `BR-18–20/81–84` | `ADM-01/17/18/19/20`, `OPS-01` for preview |
| `SCR-ADM-11` | `UC-18`, `FR-13`, `BR-21/22/106` | `ADM-21` |
| `SCR-ADM-12` | `UC-18`, `FR-13`, `BR-24/84/108` | `ADM-22/23/24` |
| `SCR-ADM-13` | `UC-21`, `FR-16`, `BR-100/101` | `ADM-25/26` |
| `SCR-ADM-14` | `UC-21`, `FR-16`, `BR-100/101/106` | `ADM-01/03`, `ADM-26/27/28/29` |
| `SCR-AUTH-03` | `UC-07/21`, `FR-10/16`, `BR-98/100/101` | Inherited `verifyEmailAndSetPassword`, extended in §4.3 |
| `SCR-OPS-01` | `UC-19/22`, `FR-14/17`, `BR-43–45/51–60` | `OPS-01` |
| `SCR-OPS-02` | `UC-19`, `FR-14`, `BR-57–59/106/107` | `OPS-02/03/04/05` |
| `SCR-OPS-03` | `UC-19/22`, `FR-14/17`, `BR-54–60/72` | `OPS-03/06` |
| `SCR-OPS-04` | `UC-22/05`, `FR-17`, `BR-43–50/68/71/92`, `DEC-07` | `OPS-10/11` plus `OPS-03` for selected showtime header |
| `SCR-OPS-05` | `UC-20`, `FR-15`, `BR-75/76/92` | `OPS-07` plus `OPS-01` and Admin `ADM-01` for filter options |
| `SCR-OPS-06` | `UC-20`, `FR-15`, `BR-38–42/93` | `OPS-08/09` plus `OPS-03` for related showtime |
| `SCR-OPS-07` | `UC-23`, `FR-18`, `BR-89/90/92/94–97/106` | `OPS-12/13` |
| `SCR-BKG-01` | `UC-10`, `FR-03–05`, `BR-01–17/56/61/62/85–88` | `BKG-01/02/04`, seat WebSocket |
| `SCR-BKG-02` | `UC-11`, `FR-05`, `BR-21–24/84/108` | `BKG-03/04/05` |
| `SCR-BKG-03` | `UC-11`, `FR-05/06`, `BR-23/73/74/81–84/108` | `BKG-04/05/06` |
| `SCR-BKG-04` | `UC-12`, `FR-07`, `BR-28/32/35/63–65/77–84` | `BKG-04/07/08` |
| `SCR-BKG-05` | `UC-12/13`, `FR-07/08`, `BR-29/32/33/66/78–80` | `BKG-04/08`, Payment and Notification outcomes |

### 3.1 Internal and provider traceability

| Operation | Screens | Use case / requirement | Rules and decisions |
| --- | --- | --- | --- |
| `S2S-01`, `S2S-02` | SCR-BKG-04/05 | UC-12, FR-07 | BR-28/32/35/56/64/84, AD-01 |
| `S2S-03`, `S2S-04` | SCR-BKG-05 | UC-12, FR-07 | BR-78/79, DEC-10. UC-15 cancellation shares the refund contract outside this scope. |
| `S2S-05` | SCR-BKG-04/05 | UC-12/13, FR-07/08 | BR-32/65/77–80, AD-08 |
| `S2S-06`, `S2S-07` | SCR-BKG-05, SCR-ACC-01, SCR-AUTH-01 | UC-12/13/08/09, FR-08/10 | BR-29/66/109/110/111, DEC-09/10. Status polling is internal. |
| `GATEWAY-01` | SCR-BKG-04/05 | UC-12, FR-07, EXT-02 | BR-32/35/65/78–80, DEC-10 |

## 4. Core discovery and account

### 4.1 Discovery

All operations in this table are public. List filters accept only the named
fields. The showtime filter keys are `movieId?: Id`, `cinemaClusterId?: Id`,
`date?: Date`, `format?: Format`, and `timeSlot?: TimeSlot`. `Format =
enum(2d, 3d, imax)`. `TimeSlot = enum(morning, afternoon, evening, late)`
uses §5.3. A browsing date refers to the scheduled start in cinema-local time.

```text
CinemaOption = {id: Id, name: string}
Genre = {id: Id, name: string}
MovieCard = {id: Id, title: string, posterUrl: Nullable<string>, genres: Genre[]}
DiscoveryMovie = MovieCard + {upcomingShowtimes: ShowtimeCard[]}
MovieDetail = MovieCard + {description: string, durationMinutes: integer}
ShowtimeCard = {id: Id, movieId: Id, movieTitle: string, cinema: CinemaOption, roomName: string,
                scheduledStart: Instant, format: Format, bookable: boolean}
Suggestion = {kind: enum(movie, showtime), id: Id, movieId: Id, label: string,
              showtime: Nullable<ShowtimeCard>}
```

| ID | Operation | Request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `PUB-01` | `GET /movies` | Page, `q?: string`, showtime filters except `movieId`, `sort?: enum(title, nextShowtime)` | `200 Page<DiscoveryMovie>` | Apply any showtime filter to the same showing. Default to next showtime, then ID. Example `?q=river&format=2d&page=1` → a page of matching movies. |
| `PUB-02` | `GET /movies/suggestions` | `q: string`, optional filters from `PUB-01` except sort/page, `limit?: integer` (default 8, max 10) | `200 {items: Suggestion[]}` | Trim input. Require 2–100 characters and rate-limit. Example `?q=river&limit=5` → movie and showtime suggestions. |
| `PUB-03` | `GET /cinema-clusters` | Page, `q?: string` | `200 Page<CinemaOption>` | Sort by name, then ID. Example `?pageSize=20` → active cinema options. |
| `PUB-04` | `GET /movies/{movieId}` | Path ID | `200 MovieDetail` | `404` for missing or archived movie. Example `/movies/{movieId}` → title, poster, genres, description and duration. |
| `PUB-05` | `GET /showtimes` | Page and showtime filters | `200 Page<ShowtimeCard>` | Sort by start, then ID. Only publicly visible showtimes appear. An unavailable visible showtime has `bookable: false`. Example `?movieId={movieId}&date=2026-12-20` → showtime cards. |

`PUB-01` embeds up to three upcoming public showtimes
per movie on the requested page, ordered by start then ID and matching
all supplied showtime filters. With no filters an active movie may have
an empty preview and sorts after movies with upcoming shows under
`nextShowtime`. Use `PUB-05` with that movie ID and the same filters to
page through the full schedule. Only `on_sale` shows before cutoff are
bookable (`BR-56`). Never infer availability from a preview.

Search query length is bounded to 100 characters across discovery. The poster
URL is optional and UI renders its placeholder on null or image load failure.
Discovery never exposes guest grants or QR data. [FR-01/02 and UC-06](use-cases.md#uc-06--discover-movies-and-showtimes) ·
[BR-56/106](business-rules.md#11-catalog-and-cinema-configuration)

### 4.2 Customer account

```text
GoogleAccountStatus = {linked: boolean, linkedAt: Nullable<Instant>, canLink: boolean}
Profile = {fullName: string, email: string, emailVerified: boolean, phone: Nullable<string>,
           canChangeEmail: boolean, pendingEmailChange: Nullable<EmailChangeProgress>,
           googleAccount: GoogleAccountStatus}
ProfilePatch = {fullName?: string, phone?: Nullable<string>}
BookingHistoryItem = {id: Id, movieTitle: string, cinemaName: string, scheduledStart: Instant,
                      seatLabels: string[], totalVnd: Nullable<integer>, status: BookingStatus}
EmailChangeRequest = {newEmail: string, currentPassword: string}
EmailChangeProgress = {status: enum(pending, completed), expiresAt: Instant,
                       confirmed: {current: boolean, proposed: boolean}}
```

All five operations require an authenticated Customer and return private
responses. Verify the Customer and live session version before applying either
mailbox proof. Password and proof fields follow the same redaction rules as #20.

| ID | Operation | Request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `ACC-01` | `GET /account/profile` | Session only | `200 Profile` | Return current account fields including `googleAccount`. Example `GET /account/profile` → `{fullName:"An Nguyen",email:"an@example.test",emailVerified:true,phone:null,canChangeEmail:true,pendingEmailChange:null,googleAccount:{linked:false,linkedAt:null,canLink:true}}`. |
| `ACC-02` | `PATCH /account/profile` | `ProfilePatch` | `200 Profile` | Trim and require a nonempty name, max 150 characters. Optional phone max 30 characters under the shared contact rules below. Example `{phone:null}` clears the phone. |
| `ACC-03` | `GET /account/bookings` | Page, `status?: BookingStatus`, `dateFrom?: Date`, `dateTo?: Date` | `200 Page<BookingHistoryItem>` | Sort by showtime descending with a stable tie-breaker. Scope to owned bookings. Example `?status=confirmed` → owned confirmed rows. |
| `ACC-04` | `POST /account/email-changes` | `EmailChangeRequest` | `202 EmailChangeProgress` | Verify the current local password, normalize the proposed address and require an unused value. Send independent 30-minute proofs to both mailboxes. Enforce one pending request, 60-second replacement cooldown and five requests per hour. Example `{newEmail:"new@example.test",currentPassword:"<user input>"}` → both confirmations pending. |
| `ACC-05` | `POST /account/email-changes/confirm` | `{proof: string}` | `200 EmailChangeProgress` | Accept each proof once and in either order. A replaced or invalid proof returns safe `422`. On second valid proof recheck uniqueness (`409` on conflict), commit the new email and revoke sessions/proofs atomically. Example `{proof:"<one-time proof>"}` → completed when both mailboxes are confirmed. |

`canChangeEmail` indicates an eligible active Customer
with a local password. A Google-only account receives `false`. `googleAccount`
reports whether a Google identity is currently linked (`linked`, `linkedAt` UTC
timestamp or `null`) and whether explicit linking is currently eligible and
enabled (`canLink` is `true` only for an active, verified Customer with a local
password, no existing Google link, and Google OAuth configured on Core); never
expose `provider_subject` (`SEC-08`). Return only
live pending confirmation flags and expiry in `pendingEmailChange`, else
`null`. Never return proofs. Recheck eligibility, account binding and
session version for both links. Completion revokes sessions and invalidates
outstanding proofs under `BR-109/111`. Keep proof in memory through sign-in.

Shared contact validation for `ACC-02/04` and `BKG-05/06` uses trimmed
nonblank names (1–150 characters), #20 email validation and normalization
(max 255 characters), and nullable phone (max 30 input characters).
For phone trim whitespace, remove spaces, parentheses and hyphens, then
require 7–15 digits with an optional leading plus. Reject blank strings,
use `null` to clear. Missing optional fields on profile PATCH are preserved.
Report invalid fields as `422 VALIDATION_ERROR`.

Keep the current address available until completion. The final response tells the
SPA to clear private state and sign in again. Send completion notices to both
addresses. Prior booking snapshots and a linked Google subject retain their
existing identity. Mailbox links carry proof in the URL fragment and redeem it
by POST after clearing the fragment. [BR-99 and BR-111](business-rules.md#12-password-and-email-changes) ·
[Checkout and account UI](screen-specification.md#scr-acc-01---customer-profile)

### 4.3 Operational activation

Keep inherited `verifyEmailAndSetPassword` on `POST /auth/verify-email`. Request remains `{token: string, password: string}` and successful `200` remains `{message: string}`. Use SCR-AUTH-03 at the configured SPA origin with `/verify-email#token=<proof>`. Clear the fragment into memory before submitting. No activation on page load. Use the #20 8–72 UTF-8 byte password constraints and identity checks. A valid operational proof must match its pending, unlocked Staff/Manager account. Read role and scope from Core under lock. Unknown, expired, used, revoked or ineligible proof uses the inherited `400 AUTH_VERIFICATION_INVALID`. Password validation retains `422` without consuming proof. Use the existing IP limit and `429` response. Activation never issues session credentials. Keep public registration and resend on the Customer path.

### 4.4 Password management

Extends the inherited #20 `/api/v1/auth` surface for all four roles under
`BR-109`, `BR-110`, `SEC-02`, `SEC-06`, `SEC-08`, and `DEC-09` (Issue #38).
All responses under `/api/v1/auth` return `Cache-Control: no-store`, reject
unknown write fields, and redact `currentPassword`, `newPassword`, `token`,
`resetUrl`, and `email` in logs.

```text
ChangePasswordRequest = {currentPassword: string, newPassword: string}
ForgotPasswordRequest = {email: string}
ResetPasswordRequest = {token: string, newPassword: string}
AuthMessageResponse = {message: string}
// Additive field on inherited #20 AuthSessionResponse.user (login & refresh):
AuthUser = {id: Id, email: string, fullName: string, role: Role,
            cinemaClusterId: Nullable<Id>, hasLocalPassword: boolean}
```

| ID | Operation | Request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `CRD-01` | `POST /auth/change-password` (`changePassword`) | Bearer (`customer`, `staff`, `manager`, `admin`) + `ChangePasswordRequest` | `200 AuthMessageResponse` + clear `refresh_token` cookie | Verify current local password (`401 AUTH_INVALID_CREDENTIALS` on mismatch; `403 AUTH_FORBIDDEN` for Google-only accounts). Validate `newPassword` (`8–72` UTF-8 bytes, distinct from email, full name, and `currentPassword` → `422 VALIDATION_ERROR`). Under `FOR UPDATE` recheck live `session_version` and lock state, store new hash, increment `session_version`, revoke all active refresh families (`password_change`), revoke open `password_reset` proofs, and enqueue `credential_change_notice` (`password_changed`). Apply per-IP and per-`userId` credential rate limits (`429`). |
| `CRD-02` | `POST /auth/forgot-password` (`requestPasswordReset`) | Public + `ForgotPasswordRequest` | `202 AuthMessageResponse` | Enforce durable PostgreSQL rolling limits (`60s` cooldown, `5/rolling hour` per normalized email digest, `20/rolling hour` per IP digest → `429 RATE_LIMIT_EXCEEDED` with `Retry-After`) identically for known and unknown emails. Issue a 32-byte single-use `password_reset` proof (`30m` TTL, bound to `session_version` and `sha256("pwreset-email:" + normalizedEmail)`) only for active, verified, unlocked `customer`/`staff`/`manager` accounts with a local password; supersede prior unused proofs and pending reset outbox jobs; enqueue `password_reset` via `S2S-06`. Return the same `202` message for unknown, unverified, locked, Google-only, and `admin` emails. |
| `CRD-03` | `POST /auth/reset-password` (`resetPasswordWithProof`) | Public + `ResetPasswordRequest` | `200 AuthMessageResponse` + clear `refresh_token` cookie | Validate in order: (1) schema (`token` 1–256 chars, `newPassword` 8–72 UTF-8 bytes → `422`); (2) lookup proof validity (`400 AUTH_VERIFICATION_INVALID`); (3) reject `newPassword` matching holder email/full name (`422` without consuming proof). Under `FOR UPDATE` + post-lock `clock_timestamp()` verify proof is unused, unrevoked, unexpired (`clock_timestamp() < expires_at`), and matches live `session_version`, verified email digest, unlocked status, and non-null local password (allowing operator-issued `admin` proofs). Consume proof, update password, increment `session_version`, revoke all refresh families (`password_change`) and other open `password_reset` proofs, and enqueue `credential_change_notice` (`password_reset`). Never auto-login. |

Replaying any refresh token cookie revoked by `CRD-01` or `CRD-03` (`revoked_reason = 'password_change'`) preserves the inherited #20 response (`401 AUTH_TOKEN_REUSED` and cookie clear), while unexpired access JWTs with stale `session_version` fail immediately on protected endpoints with `401 AUTH_SESSION_REVOKED`. Deployment operators initiate `admin` recovery via Core's audited command (`command_id`, `operator_id`, `reason`) subject to the same per-address rolling limits; the Admin redeems the link through `CRD-03`. The SPA receives the reset proof in the `/reset-password#token=<raw>` URL fragment, strips it into memory via `history.replaceState`, never mutates on `GET`, and receives `Cache-Control: no-store` and `Referrer-Policy: no-referrer` from the web proxy. [BR-109 and BR-110](business-rules.md#12-password-and-email-changes) · [Auth UI](screen-specification.md#scr-auth-01---sign-in)

### 4.5 Google OAuth sign-in and account linking (`EXT-04`)

Extends the `/api/v1/auth` surface for Customer Google OpenID Connect sign-in and
explicit password-reauthenticated account linking under `EXT-04`, `BR-98`,
`BR-101`, `BR-104`, `AD-11`, `QAS-22`, `QAS-23`, and `SEC-01`–`SEC-09` (Issue #75 /
`T-EXT-04-01`, OpenSpec `google-oauth-and-linking`). All four operations return
`Cache-Control: no-store`, reject unknown JSON fields, redact OAuth artifacts
(`code`, `state`, `nonce`, `codeVerifier`, `idToken`, `authorizationUrl`,
`googleClientSecret`, `browserBinding`, `currentPassword`) in logs, and never
persist or expose Google access, refresh, or ID tokens.

Both `OAU-02` and `OAU-03` are intentionally mounted under `/api/v1/auth/google/*`
so same-origin browser requests automatically attach both the `google_oauth_flow`
flow-binding cookie (`HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`,
`Max-Age=600`, `Secure` per `COOKIE_SECURE`) and the existing restricted
`refresh_token` cookie (`Path=/api/v1/auth`) needed to bind and reverify
`refresh_family_id` during explicit linking.

```text
GoogleOAuthConfigResponse = {enabled: boolean}
GoogleSignInStartRequest = {}
GoogleLinkStartRequest = {currentPassword: string}
GoogleAuthorizationResponse = {authorizationUrl: string}
GoogleCallbackRequest = {state: string, code: string, iss?: string} | {state: string, error: string, iss?: string}
GoogleSignInCompleteResponse = {purpose: "sign_in", session: AuthSessionResponse}
GoogleLinkCompleteResponse = {purpose: "link", linked: true, provider: "google", linkedAt: Instant}
```

| ID | Operation | Request | Success response | Validation and behavior |
| --- | --- | --- | --- | --- |
| `OAU-00` | `GET /auth/google/config` (`getGoogleOAuthConfig`) | Public (no body) | `200 GoogleOAuthConfigResponse` | Return `{enabled: true}` only when `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, and `OAUTH_FLOW_ENCRYPTION_KEY` are all validly configured, else `{enabled: false}`. Never return client IDs or secrets. |
| `OAU-01` | `POST /auth/google/start` (`startGoogleSignIn`) | Public + trusted `Origin` + `GoogleSignInStartRequest` | `200 GoogleAuthorizationResponse` + `Set-Cookie: google_oauth_flow` | Return `503 AUTH_OAUTH_UNAVAILABLE` if disabled. Enforce per-IP rate limits (`429`). Persist a 10-minute `purpose = 'sign_in'` `oauth_flows` row (`state_hash`, `browser_binding_hash`, `nonce_hash` from deterministic HMAC nonce, AES-256-GCM encrypted PKCE `S256` verifier only; `target_user_id`/`refresh_family_id`/`session_version` all `NULL`). Return Google OIDC `authorizationUrl`. |
| `OAU-02` | `POST /auth/google/link/start` (`startGoogleAccountLink`) | Bearer (`customer`) + trusted `Origin` + active `refresh_token` cookie + `GoogleLinkStartRequest` | `200 GoogleAuthorizationResponse` + `Set-Cookie: google_oauth_flow` (preserves `refresh_token`) | Return `503 AUTH_OAUTH_UNAVAILABLE` if disabled. Reject non-Customer or Google-only accounts (`403 AUTH_FORBIDDEN`). Verify `currentPassword` (`401 AUTH_INVALID_CREDENTIALS` on mismatch without ending the active session; apply IP + user credential rate limits with `skipSuccessfulRequests: true`). Under `users FOR UPDATE` then `lockRefreshFamily`, recheck active verified unlocked Customer, `session_version`, live unrevoked `refresh_token` belonging to the caller, and no existing Google link (`409 AUTH_OAUTH_LINK_CONFLICT`). Persist a 10-minute `purpose = 'link'` `oauth_flows` row bound to `target_user_id`, `refresh_family_id`, and `session_version`. |
| `OAU-03` | `POST /auth/google/callback` (`completeGoogleOAuth`) | Trusted `Origin` + `google_oauth_flow` cookie (+ `refresh_token` cookie for `link`) + `GoogleCallbackRequest` | `sign_in`: `200 GoogleSignInCompleteResponse` + `Set-Cookie: refresh_token` + clear `google_oauth_flow`<br>`link`: `200 GoogleLinkCompleteResponse` + clear `google_oauth_flow` (preserves `refresh_token`) | Enforce per-IP rate limits (`429`). Atomically claim the live unconsumed `oauth_flows` row (`SELECT ... FOR UPDATE`, verify expiry and constant-time `browser_binding_hash`) and immediately set `consumed_at` and `pkce_verifier_ciphertext = NULL` before outbound Google I/O (`401 AUTH_OAUTH_INVALID` on unknown/expired/replayed/mismatched flow). For `{state, error: "access_denied"}` return `400 AUTH_OAUTH_CANCELLED` preserving any active `refresh_token`. Otherwise exchange `code` + PKCE `S256` and verify ID token signature/JWKS, `iss`, `aud`, `exp`, `nonce`, and strict boolean `email_verified === true` via OIDC library (`401 AUTH_OAUTH_INVALID` on invalid token; `503 AUTH_OAUTH_UNAVAILABLE` on provider outage/timeout). Discard Google tokens immediately. |

**`OAU-03` resolution rules (`BR-104`):**
- **`purpose = 'sign_in'`:** Resolve `(google, sub)` first. If linked to an active, verified, unlocked `Customer`, issue a standard Core session (new `refresh_token` family + 15-minute access JWT) without changing `users.email` even if the provider email changed. If linked to a locked, unverified, or non-Customer user, return `403 AUTH_OAUTH_INELIGIBLE`. If unlinked and any local `users.email` matches (Customer, pending, locked, or operational), never sign in or auto-link — return the same `403 AUTH_OAUTH_INELIGIBLE`. If unlinked with no email match, create a verified Google-only Customer (`password_hash = NULL`) + `oauth_identities` row atomically **only** when Google is authoritative (`@gmail.com` or non-empty `hd` matching the email domain); otherwise return `403 AUTH_OAUTH_INELIGIBLE` directing the user to local sign-in or `BR-98` registration.
- **`purpose = 'link'`:** Lock `users` (`FOR UPDATE`) then `lockRefreshFamily(trx, flow.refresh_family_id)`. Verify live Customer role, unlocked/verified status, non-null local password, matching `session_version`, and a live unrevoked `refresh_token` cookie belonging to `target_user_id` and `refresh_family_id` (allowing normal token rotation within the same family; `401 AUTH_SESSION_REVOKED` otherwise). Require verified Google email equal to `users.email` (any `BR-98`-verified address is permitted) and atomically insert `oauth_identities` under `uq_oauth_provider_sub` and `uq_oauth_user_provider` (`409 AUTH_OAUTH_LINK_CONFLICT` on email mismatch or unique conflict, preserving both accounts and the active session).

The web proxy serves `/auth/google/callback` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. The SPA strips `code`/`state`/`error`/`iss` from the address via `history.replaceState` before calling `OAU-03` (forwarding optional RFC 9207 `iss` when present), waits for initial session bootstrap to settle before posting, and keeps `localStorage` and `sessionStorage` empty. [BR-104](business-rules.md#10-account-provisioning-email-verification-and-booking-code-access) · [Architecture §6.6](system-architecture.md#ext-04--google-identity-and-explicit-linking) · [Extension UI states](ui-states.md#16-extension-ui-states-ext-01ext-04)

## 5. Core administration and operations

### 5.1 Venues and layout publication

All `ADM` routes require Admin. `CatalogStatus = enum(active, archived)`.
List queries accept page and `q?: string` (max 100 characters) plus the filters
shown in their rows. Omitted status includes both archive states in Admin lists.
Default sort is name ascending, then ID. For rooms, validate the parent on create
and list, and use the stored parent on update. An archived parent keeps its
rooms out of scheduling even when a room's own status is active.

```text
Cluster = {id: Id, name: string, location: string, status: CatalogStatus}
ClusterCreate = {name: string, location: string}
ClusterPatch = {name?: string, location?: string, status?: CatalogStatus}
Room = {id: Id, cinemaClusterId: Id, name: string, status: CatalogStatus,
        currentLayoutVersion: Nullable<integer>, schedulable: boolean}
RoomCreate = {name: string}
RoomPatch = {name?: string, status?: CatalogStatus}
SeatSlot = {rowLabel: string, seatNumber: integer, label: string,
            segmentIndex: integer, segmentOrder: integer, gridX: integer, gridY: integer,
            seatType: enum(regular, vip, couple), coupleGroup: Nullable<string>}
Layout = {roomId: Id, currentVersion: Nullable<integer>, seats: SeatSlot[]}
PublishLayout = {expectedVersion: Nullable<integer>, seats: SeatSlot[]}
```

| ID | Operation | Request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `ADM-01` | `GET /admin/cinema-clusters` | Page/search, `status?: CatalogStatus` | `200 Page<Cluster>` | Example `?status=archived` shows clusters that can be restored. |
| `ADM-02` | `POST /admin/cinema-clusters` | `ClusterCreate` | `201 Cluster` | Trim name and location and require both. Example `{name:"Riverside",location:"District 7"}` creates an active cluster. |
| `ADM-03` | `GET /admin/cinema-clusters/{clusterId}` | Path ID | `200 Cluster` | Missing cluster gives `404`. Example loads a saved cluster for editing or parent context. |
| `ADM-04` | `PATCH /admin/cinema-clusters/{clusterId}` | Path ID, `ClusterPatch` | `200 Cluster` | Example `{status:"archived"}` retains its rooms and history. Live showtime references give `409`. |
| `ADM-05` | `GET /admin/cinema-clusters/{clusterId}/rooms` | Path ID, page/search, `status?: CatalogStatus` | `200 Page<Room>` | Show layout readiness via `currentLayoutVersion`. Example `?status=active` lists active rooms of the cluster. |
| `ADM-06` | `POST /admin/cinema-clusters/{clusterId}/rooms` | Path ID, `RoomCreate` | `201 Room` | Enforce unique room name in the cluster. Example `{name:"Room 1"}` returns `currentLayoutVersion:null` before publication. |
| `ADM-07` | `GET /admin/rooms/{roomId}` | Path ID | `200 Room` | Returns the stored parent and effective `schedulable` flag. |
| `ADM-08` | `PATCH /admin/rooms/{roomId}` | Path ID, `RoomPatch` | `200 Room` | Example `{status:"active"}` restores the room. Reparenting is excluded by `BR-107`. Archive gives `409` on live showtime references. |
| `ADM-09` | `GET /admin/rooms/{roomId}/seat-map` | Path ID | `200 Layout` | For a room with no published layout return `currentVersion:null` and empty seats. A missing room gives `404`. |
| `ADM-10` | `POST /admin/rooms/{roomId}/seat-map/versions` | Path ID, `PublishLayout`, **Key** | `201 Layout` | Example `{expectedVersion:2,seats:[...]}` publishes version 3. Stale expected version gives `409`; invalid geometry or Couple pairing gives `422`. |

Use DB length limits for cluster name/location and the room name (150/255/100
characters). Seat slots require unique labels and coordinates in the version,
nonnegative coordinates and ordered segments. A Couple group contains exactly
two adjacent slots of the same row and segment. Require nonblank
`rowLabel` (≤10), `label` (≤20) and a nonblank `coupleGroup` (≤30) only
for Couple slots. Other slots require `null`. Segment indices are
nonnegative. Within each row segment require consecutive zero-based
`segmentOrder` in physical order, splitting at aisles and gaps. Reject
duplicate row/gridX combinations and empty layouts with `422`. Publication
affects new showtimes only. Archiving a cluster, room or movie referenced
by an `on_sale` or `started` showtime returns `409 CATALOG_IN_USE`.
[UC-16](use-cases.md#uc-16--manage-cinema-clusters-rooms-and-seat-maps) ·
[BR-106/107](business-rules.md#11-catalog-and-cinema-configuration) ·
[Venue and catalog data](database-design.md#23-table-specifications--venue--catalog-core_db)

### 5.2 Genre and movie catalog

```text
AdminMovie = MovieDetail + {status: CatalogStatus}
MovieCreate = {title: string, description: string, durationMinutes: integer,
               genreIds: Id[], posterUrl?: Nullable<string>}
MoviePatch = optional fields from MovieCreate + {status?: CatalogStatus}
PosterUploadSignature = {uploadUrl: string, cloudName: string, apiKey: string,
                         timestamp: integer, signature: string,
                         uploadPreset: string, folder: string,
                         allowedFormats: string[]}
```

| ID | Operation | Request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `ADM-11` | `GET /admin/genres` | Page/search | `200 Page<Genre>` | Accent-insensitive FTS/substring search ranked by relevance when `q` is given (default `name ASC, id ASC`). Also supplies options for movie editing. Example `?q=hanh%20dong` finds matching names. |
| `ADM-12` | `POST /admin/genres` | `{name: string}` | `201 Genre` | Nonempty normalized name (`1–100` chars, must contain a letter/number). Case-insensitive duplicate name gives `409`. Example `{name:"Drama"}`. |
| `ADM-12B` | `PATCH /admin/genres/{genreId}` | Path ID, `{name: string}` | `200 Genre` | Renames an existing genre using the same normalization and `409` duplicate check (`404` if missing). Example `{name:"Khoa học viễn tưởng"}`. |
| `ADM-13` | `GET /admin/movies` | Page/search, `genreId?: Id`, `status?: CatalogStatus` | `200 Page<AdminMovie>` | Accent-insensitive FTS/substring search ranked by relevance when `q` is given (default `title ASC, id ASC`). Example `?genreId={genreId}&status=archived`. |
| `ADM-14` | `POST /admin/movies` | `MovieCreate` | `201 AdminMovie` | Example `{title:"River",description:"A journey",durationMinutes:105,genreIds:[]}`. |
| `ADM-15` | `GET /admin/movies/{movieId}` | Path ID | `200 AdminMovie` | Include the archive state and expanded `genres` (each with `id` and `name`). |
| `ADM-16` | `PATCH /admin/movies/{movieId}` | Path ID, `MoviePatch` | `200 AdminMovie` | Example `{posterUrl:null}` clears the poster. `{status:"archived"}` from `active` returns `409` when live showtimes exist; repeating current status is idempotent `200`. |
| `ADM-16B` | `POST /admin/movies/poster-upload-signature` | None (Admin JWT) | `200 PosterUploadSignature` | Returns signed Cloudinary upload params (`uploadPreset:"cinema_posters"`, `folder:"cinema/posters"`, `allowedFormats:["jpg","png","webp"]`) with `Cache-Control: no-store`. Rejects non-Admin (`401`/`403`), throttles excess requests (`429`), and returns `503` if upload credentials are not configured. Never exposes `CLOUDINARY_API_SECRET`. |

Genres permit listing, creation, and renaming under `BR-105` (no archive/delete). Validate positive integer
duration, nonempty trimmed title (up to 255), nonempty trimmed description, and
existing unique genre IDs. A non-null poster URL must use the configured
Cloudinary HTTPS host, account and image delivery path, include a version
segment (`v` followed by digits) immediately followed by an image public ID (no
transformation segments, queries or fragments), and fit 500 characters. Reject
other origins, accounts, unversioned paths and transformation segments with
`422`. Admins may upload `JPG`, `PNG`, or `WebP` posters directly from
`SCR-ADM-08` using a short-lived signature from `ADM-16B` targeting the signed
`cinema_posters` preset (`cinema/posters`, incoming `800 × 1200` normalization),
or paste/clear a valid Cloudinary URL manually.
Editing duration applies to new scheduling and preserves existing intervals.
Archiving keeps historical records and prevents selection for public discovery
and new scheduling. [UC-17](use-cases.md#uc-17--enter-genres-and-manage-movies) ·
[BR-105–107](business-rules.md#11-catalog-and-cinema-configuration)

### 5.3 Pricing and concession configuration

```text
DayType = enum(weekday, weekend, holiday)
PriceCriteria = {cinemaClusterId: Nullable<Id>, format: Nullable<Format>,
                 dayType: Nullable<DayType>, timeSlot: Nullable<TimeSlot>,
                 validFrom: Nullable<Date>, validTo: Nullable<Date>}
PriceTableWrite = {name: string, criteria: PriceCriteria, priority: integer,
                   regularPriceVnd: integer, vipPriceVnd: integer,
                   couplePriceVnd: integer, active: boolean}
PriceTable = PriceTableWrite + {id: Id, conflictingTableIds: Id[]}
PriceResolution = {status: enum(resolved, no_match, ambiguous), tableIds: Id[]}
PricePage = Page<PriceTable> + {resolution: Nullable<PriceResolution>}
ComboCreate = {name: string, description?: Nullable<string>, unitPriceVnd: integer}
Combo = {id: Id, name: string, description: Nullable<string>,
         unitPriceVnd: integer, status: CatalogStatus}
ComboPatch = optional fields from ComboCreate + {status?: CatalogStatus}
```

| ID | Operation | Request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `ADM-17` | `GET /admin/price-tables` | Page/search, `active?: boolean`, `cinemaClusterId?: Id`, `format?: Format`, `dayType?: DayType`, `timeSlot?: TimeSlot`, `previewShowtimeId?: Id` | `200 PricePage` | Sort by priority descending, name, then ID. Example `?active=true&dayType=holiday`. |
| `ADM-18` | `POST /admin/price-tables` | `PriceTableWrite` | `201 PriceTable` | Example table `Weekend evenings` uses priority 10 and prices 90000/120000/170000. Return any equal-priority overlap warnings. |
| `ADM-19` | `GET /admin/price-tables/{priceTableId}` | Path ID | `200 PriceTable` | Example opens the saved table with its criteria and warning IDs. |
| `ADM-20` | `PATCH /admin/price-tables/{priceTableId}` | Path ID, optional fields from `PriceTableWrite` | `200 PriceTable` | If provided, replace `criteria` as a whole. Example `{priority:20}` resolves an overlap when no other highest-priority tie remains. |
| `ADM-21` | `GET /admin/concession-combos` | Page/search, `status?: CatalogStatus` | `200 Page<Combo>` | Example `?status=archived` returns restorable combos. |
| `ADM-22` | `POST /admin/concession-combos` | `ComboCreate` | `201 Combo` | Example `{name:"Popcorn",unitPriceVnd:50000}` creates an active combo. |
| `ADM-23` | `GET /admin/concession-combos/{comboId}` | Path ID | `200 Combo` | Example opens the saved combo with its current VND price and status. |
| `ADM-24` | `PATCH /admin/concession-combos/{comboId}` | Path ID, `ComboPatch` | `200 Combo` | Example `{status:"archived"}` prevents fresh selection. Existing locked bookings retain the combo and price. |

`ADM-17` returns `resolution:null` unless an Admin
supplies `previewShowtimeId`. Resolve against all persisted active tables
for the specified showing independently of list filters and pagination.
Return the highest-priority table IDs in stable order. Zero IDs means
`no_match`, one means `resolved`, and multiple mean `ambiguous`. A
missing showtime gives `404 RESOURCE_NOT_FOUND`. The editor may use
`OPS-01` to choose a showing and refresh the preview after saving.
Warnings on a table describe potential overlaps only.

Preview and checkout use the same `DB-REV-01` criteria. Null means any
value. Validity dates are inclusive. Configured holidays take precedence.
Local start times map to morning, afternoon, evening and late at 05:00,
12:00, 17:00 and 22:00 respectively. Late continues until 05:00, using
the actual calendar date after midnight. Only a unique highest-priority
match permits checkout (`BR-82/83`). Equal-priority overlaps appear in
`conflictingTableIds`.
Validate nonnegative integer VND amounts, a nonempty name up to 150 characters,
ordered validity bounds, and existing cluster references. Couple pricing is
per selectable pair. [BR-18–24 and BR-81–84](business-rules.md#4-ticket-and-concession-pricing) ·
[DB-REV-01](database-design.md#7-open-database-decisions-for-joint-team-review-proposed--pending-team-review)

### 5.4 Showtime operations

```text
ShowtimeStatus = enum(draft, on_sale, started, completed)
LifecycleAction = enum(open_sales, start, complete)
OpsShowtime = {id: Id, movie: {id: Id, title: string}, cinema: CinemaOption,
               room: {id: Id, name: string}, scheduledStart: Instant, scheduledEnd: Instant,
               format: Format, status: ShowtimeStatus}
EditField = enum(movieId, roomId, scheduledStart, format)
Block = {target: enum(edit, open_sales, start, complete),
         reason: enum(archived_reference, protected_booking, seat_history,
                      invalid_state, too_early, cutoff, invalid_layout)}
OpsShowtimeDetail = OpsShowtime + {canEdit: boolean, allowedActions: LifecycleAction[],
                                  editableFields?: EditField[], blocks?: Block[]}
ShowtimeWrite = {movieId: Id, roomId: Id, scheduledStart: Instant, format: Format}
SchedulingOption = {id: Id, label: string, cinemaClusterId: Nullable<Id>}
```

| ID | Operation | Access and request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `OPS-01` | `GET /operations/showtimes` | Staff/Manager/Admin. Page, optional `dateFrom: Date`, `dateTo: Date`, `movieId: Id`, `roomId: Id`, `status: ShowtimeStatus`, plus `cinemaClusterId: Id` for Admin | `200 Page<OpsShowtime>` | Filter by local start date. Sort by start then ID. Staff receive audience-selection information within their cluster. Example `?dateFrom=2026-12-20&status=on_sale`. |
| `OPS-02` | `POST /operations/showtimes` | Manager/Admin. `ShowtimeWrite` | `201 OpsShowtimeDetail` | Example creates a draft at `2026-12-20T12:00:00Z` with `format:"2d"`. Derive the cinema from room and pin the layout. |
| `OPS-03` | `GET /operations/showtimes/{showtimeId}` | Staff/Manager/Admin. Path ID | `200 OpsShowtimeDetail` | Staff receive `canEdit:false` and empty actions. Cross-cluster individual requests get `404`. |
| `OPS-04` | `PATCH /operations/showtimes/{showtimeId}` | Manager/Admin. Path ID and optional fields from `ShowtimeWrite` | `200 OpsShowtimeDetail` | Example `{scheduledStart:"2026-12-20T13:00:00Z"}`. Reject restricted edits under `BR-59`, overlaps or invalid lifecycle with `409`. |
| `OPS-05` | `GET /operations/showtime-options` | Manager/Admin. Page/search, `type: enum(movie, room)`, optional `cinemaClusterId: Id` for Admin room options | `200 Page<SchedulingOption>` | Sort by label, then ID. Example `?type=room` returns rooms with active parent and usable layout. Movie options include active schedulable movies even when they have no public listings. |
| `OPS-06` | `POST /operations/showtimes/{showtimeId}/transitions` | Manager/Admin. Path ID, `{action: LifecycleAction}`, **Key** | `200 OpsShowtimeDetail` | Example `{action:"open_sales"}` moves an eligible draft to `on_sale`. Invalid status or timing gives `409`. |

Manager/Admin detail responses require `editableFields`
and `blocks`. An empty field list implies `canEdit:false`. Staff receive
neither management field. Report blockers for unavailable actions and
restricted edits, including archived references on a draft. Only accept
edits in `draft` or `on_sale`. With active holds or confirmed bookings
protect movie, start and room under `BR-59` and also freeze format to
preserve reviewed pricing. Recheck the final configuration under `BR-106`.

`OPS-04` requires access to both rooms (`404` outside scope). Reject
moves that would break historical seat references with `409 SHOWTIME_SEAT_HISTORY`.
A successful room change applies the destination's current layout and
advances the seat version atomically. Subscribers must fetch a new snapshot.
Other edits preserve the assigned layout. A failed move leaves the original
schedule and seats intact. [Layout integrity](database-design.md#23-table-specifications--venue--catalog-core_db)

Open sales only before scheduled start from `draft` and
with active configuration. Start manually at or after scheduled start from
`on_sale`. Complete manually from `started` when the screening ends. Core
independently applies the scheduled-start cutoff to booking, payment,
cancellation and check-in. A missed draft must be rescheduled before opening
sales. Replaying one transition cannot repeat hold expiry or compensation.
Core rechecks eligibility on submission. Overlap checks use
`[scheduledStart, scheduledEnd)`. The end equals the start plus movie
duration without a turnover buffer. Later duration edits preserve existing
intervals. [UC-19](use-cases.md#uc-19--manage-showtimes-and-their-lifecycle) ·
[Showtime state and boundaries](state-models.md#8-showtime-lifecycle) ·
[Cinema scope](actor-analysis.md#cinema-level-access-restrictions)

### 5.5 User administration

Paths are relative to `/api/v1`. Use the common contract in api-design.md §2 for identifiers, errors, pagination, PATCH semantics and idempotency. Every operation requires an authenticated Admin with a live session and returns `Cache-Control: no-store`. Admin access spans all Cinema Clusters. Filters narrow results, and never grant scope. Guests receive `401`. Other authenticated roles receive `403 AUTH_FORBIDDEN`. Apply authorization before account lookup, writes or replay. For private responses and logs follow SEC-08.

~~~text
UserRole = enum(customer, staff, manager, admin)
StaffRole = enum(staff, manager)
UserStatus = enum(pending, active, locked)
InvitationSummary = {status: enum(pending, expired), expiresAt: Instant}
AdminUser = {id: Id, fullName: string, email: string, role: UserRole,
             cinemaClusterId: Nullable<Id>, status: UserStatus,
             emailVerified: boolean, invitation: Nullable<InvitationSummary>}
InviteUser = {fullName: string, email: string, role: StaffRole, cinemaClusterId: Id}
AdminUserPatch = {fullName?: string, role?: UserRole,
                  cinemaClusterId?: Nullable<Id>, isLocked?: boolean}
~~~

| ID | Method and path | Request | Success |
| --- | --- | --- | --- |
| `ADM-25` | `GET /admin/users` | Page, optional `q: string`, `role: UserRole`, `cinemaClusterId: Id`, `status: UserStatus` | `200 Page<AdminUser>` |
| `ADM-26` | `GET /admin/users/{userId}` | Path ID | `200 AdminUser` |
| `ADM-27` | `POST /admin/users/invitations` | Key and `InviteUser` | `201 AdminUser` with pending invitation |
| `ADM-28` | `POST /admin/users/{userId}/invitations/resend` | Key and empty JSON object | `202 AdminUser` with replacement invitation accepted for delivery |
| `ADM-29` | `PATCH /admin/users/{userId}` | Key and `AdminUserPatch` | `200 AdminUser` reflecting the committed account |

**Reads and examples.** Combine filters with AND. The trimmed 1–100 character `q` is a case-insensitive substring of `fullName` or normalized `email`. Sort by lowercased `fullName`, then ID ascending. A valid cluster filter with no accounts returns an empty page, and may retrieve accounts still assigned to archived clusters. Example query `?q=linh&role=staff&status=pending&page=1&pageSize=20`. In the following examples, `userId` and `clusterId` represent fixture UUIDs.

~~~json
{"items":[{"id":"userId","fullName":"Nguyễn An","email":"an@example.test","role":"staff","cinemaClusterId":"clusterId","status":"pending","emailVerified":false,"invitation":{"status":"pending","expiresAt":"2026-12-25T10:00:00Z"}}],"page":1,"pageSize":20,"totalItems":1}
~~~

Detail returns the same object as an item from the list. Derive status with priority `locked`, then `active` for verified email, then `pending` for unverified email. For the invitation summary, use the current unused, unrevoked operational proof for an unlocked pending Staff/Manager. At `now >= expiresAt`, use `expired` if retained under the established proof cleanup policy. Return `null` if there is no such record. An Admin can resend for a pending account even if proof cleanup has removed an expired record. The summary conveys proof lifetime and has no SMTP delivery state.

**Writes and examples.** Invitation request `{"fullName":"Nguyễn An","email":"an@example.test","role":"staff","cinemaClusterId":"clusterId"}` returns the example list item with `201`. Resend `{}` returns that account with a fresh expiry and `202`. Role/cluster edit `{"role":"manager","cinemaClusterId":"clusterId"}` returns the committed Manager account with `200`. For each write send JSON and an `Idempotency-Key` under §2.1. Use `Location: /api/v1/admin/users/{userId}` on creation.

- Reuse #20 name and email validation, including a trimmed full name of 2–150 characters without control characters and normalized, valid email of up to 255 characters. Reject extra fields and empty PATCH bodies. Edit allowlist is full name, role, cluster and lock flag. Reject changes to email, credentials and verification flags.
- Validate the final role/cluster tuple after merging with the stored record. Staff and Manager require one cluster. Customer and Admin require explicit `null` to clear a previously assigned cluster when moving to either role. New operational role or cluster assignments require an active cluster. Existing assignments to an archived cluster retain their scope under BR-106. Reject an operational role for a verified account without a local password, consistent with database-design.md §2.2.
- Account edit guards. Existing activated accounts may change between the four approved roles when credential and cluster checks pass. Pending Staff/Managers may change between those two roles. Other pending accounts keep their current role and provisioning flow. Reject changing your own role, cluster or lock state and reject a security edit that would remove the last verified, unlocked Admin. A name-only edit, or a write that leaves security fields equal to their current values, does not revoke sessions. An effective role, cluster or lock toggle increments session version and revokes all refresh families.
- Pending-account transitions. For an unlocked pending Staff/Manager, a role or cluster change commits with a replacement under BR-101. The replacement uses the same issuance budget as invite and resend. If that budget is exhausted, return `429` before altering the assignment. A lock revokes unused operational proofs and suppresses pending unsent deliveries. Unlocking allows an explicit resend. Reject reassignment while locked or bundled with a lock toggle on a pending operational account. For a retained assignment in a cluster archived after issuance, resend and activation continue under BR-106.

| HTTP result | Trigger |
| --- | --- |
| `400 BAD_REQUEST` | Malformed JSON or incorrect content type under the common perimeter |
| `401`, `403` | Inherited #20 access-token/session errors or `AUTH_FORBIDDEN` |
| `404 RESOURCE_NOT_FOUND` | Valid target user ID with no record, on detail, resend or edit |
| `409 CONFLICT` | Duplicate normalized address, account ineligible for resend, invalid stored-state transition, self security edit, or attempted removal of the final eligible Admin |
| `409 OPERATION_PENDING`, `409 IDEMPOTENCY_CONFLICT` | Same scoped key still running, or same key with a different canonical input under §2.1 |
| `413` | Request exceeds the common perimeter body limit |
| `422 VALIDATION_ERROR` | Invalid param, field, query, key, role/cluster tuple, missing/inactive cluster for a new assignment or required local credential absent. Use safe field details. |
| `429 RATE_LIMIT_EXCEEDED` | Issuance cooldown, rolling budget or IP limit with `Retry-After` |
| `500` | Sanitized error. Client refetches or retries with the same key if outcome is uncertain. |

### 5.6 Operational booking management (#46)

Approved for implementation in the OpenSpec review for #46. This contract follows `FR-15`, `UC-20`, `BR-38–42/75/76/92/93` and `SCR-OPS-05/06`. Use §§2–2.1 for common transport, privacy and validation.

| ID | Core operation under `/api/v1` | Request | Success |
| --- | --- | --- | --- |
| `OPS-07` | `POST /operations/bookings/search` | Admin or Manager. Strict JSON `OpsBookingSearch`. Read-only search whose explicit body carries the optional booking code. | `200 Page<OpsBookingSummary>` |
| `OPS-08` | `GET /operations/bookings/{bookingId}` | Admin or Manager. UUID path, no body or filters. | `200 OpsBookingDetail` |
| `OPS-09` | `POST /operations/bookings/{bookingId}/cancel` | Admin. UUID path, §2.1 `Idempotency-Key`, strict JSON `{reason: string}`. | `200 BookingCancellation` after commit or authorized replay, with the shape from the #44 supplement |

```text
OpsBookingSearch = {page?: integer, pageSize?: integer, bookingCode?: string,
                    showtimeId?: Id, status?: BookingStatus, cinemaClusterId?: Id}
OpsBookingSummary = {bookingId: Id, bookingCode: string, status: BookingStatus,
                     showtime: OpsShowtime, totalVnd: VND,
                     maskedName: Nullable<string>, maskedEmail: Nullable<string>,
                     refundStatus: RefundStatus}
OpsBookingDetail = OpsBookingSummary + {
  seats: {seatLabels: string[], seatType: enum(regular, vip, couple), amountVnd: VND}[],
  concessions: {name: string, quantity: integer, unitPriceVnd: VND}[],
  tickets: {ticketId: Id, seatLabels: string[], seatType: enum(regular, vip, couple),
            status: enum(valid, checked_in, cancelled), checkedInAt: Nullable<Instant>}[],
  cancellation?: CancellationEligibility, cancelledAt: Nullable<Instant>
}
```

Use existing `OpsShowtime`, `BookingStatus`, `RefundStatus` and `CancellationEligibility` from API design §§5.4, 6.1 and the #44 supplement. Only Admin detail includes `cancellation`. Build seat, concession, admission and amount fields from the stored showtime and booking records, retaining locked snapshots for confirmed and cancelled bookings. Missing contact values return null. Ticket status records admission. For each authorized ticket in `OPS-08`, `checkedInAt` is the UTC instant stored in the matching `check_ins.checked_in_at` record, or null when no admission record exists (#97 R3, §5.7). Keep the cancellation actor and reason in the audit record. The operation DTOs include neither value and have no raw contact, QR, OTP, payment identifiers or provider data. The admission projection excludes the check-in operator identity.

- `OPS-07` matches the trimmed booking code exactly using the #44 1–32 ASCII letter, digit or hyphen validation. Apply the other optional filters conjunctively. `cinemaClusterId` is Admin-only. Scope the row query and total to the Manager's server-derived cluster and page in `created_at DESC, id DESC` order. Page defaults to 1 and size to 20, capped at 100. Unknown fields, unknown enum values and malformed filter values return `422`. A valid filter that matches no rows returns an empty page. A Manager supplying `cinemaClusterId` receives `403`, matching the existing showtime query guard.
- `OPS-08` resolves the booking inside the authorized scope through the booking's showtime. Missing and out-of-scope IDs return the same `404`. This endpoint uses a separate read model because `BKG-04` and `BKG-12` carry checkout or self-service grants and fields.
- `OPS-09` trims the reason to 1–255 characters and rejects missing, blank or overlong values and unknown fields with `422`. The UI confirmation submits this command. For blocked writes return `409 SHOWTIME_CLOSED` at the time/lifecycle boundary and `409 CONFLICT` for the ineligible booking, payment or admission state. An already-cancelled booking with a valid cancellation snapshot follows the existing #44 behavior and returns the current result without another effect. Return `422` for invalid UUIDs, `400 BAD_REQUEST` for malformed JSON or an invalid or missing command key, `401 AUTH_UNAUTHORIZED` for invalid credentials, `403 AUTH_FORBIDDEN` for disallowed roles, and `404 RESOURCE_NOT_FOUND` for a missing target. Honor common payload, rate and error conventions in §§2–2.1.
- Search has no side effects and requires no idempotency key. Carry the booking code only in the JSON body, redact it from logs and keep it out of URLs and analytics under `BR-103` and Architecture §6.3.

Use the existing whole-booking transaction from §6.6. Authorize the Admin on each request before resource access or replay. Scope the command key to Admin principal and booking, and compare the normalized reason. Reject a changed reason under the same key with `409 IDEMPOTENCY_CONFLICT`. Follow §2.1 for an in-flight replay. The first successful write records the actor, reason and time. Use `payment_compensation.required`, `S2S-03/04/05` and `payment_compensation_result` as in §§6.6 and 7. No new notification is sent.

### 5.7 Audience list and QR check-in (#45)

**Approved for implementation in the OpenSpec review for #45.** This contract follows `FR-17`, `UC-22`, `UC-05`, `BP-08`, `BR-43–50/68/71/92/101`, `DEC-07`, `G-08`, `TK-02`, and `SCR-OPS-04`. Use §§2–2.1 for common transport, privacy, rate-limiting, and validation rules.

| ID | Core operation under `/api/v1` | Request | Success |
| --- | --- | --- | --- |
| `OPS-10` | `GET /operations/showtimes/{showtimeId}/audience` | `Staff` or `Manager` (assigned cluster only). UUID path; query `page?`, `pageSize?`, `status?`, `q?`. | `200 Page<AudienceTicket>` |
| `OPS-11` | `POST /operations/showtimes/{showtimeId}/check-in` | `Staff` or `Manager` (assigned cluster only). UUID path, `Content-Type: application/json`, §2.1 `Idempotency-Key`, strict JSON `CheckInRequest`. | `200 CheckInResult` |

```text
TicketStatus = enum(valid, checked_in, cancelled)
CheckInActor = {id: Id, fullName: string}
AudienceTicket = {
  ticketId: Id,
  bookingId: Id,
  seatLabels: string[],
  seatType: enum(regular, vip, couple),
  status: TicketStatus,
  maskedName: Nullable<string>,
  maskedEmail: Nullable<string>,
  issuedAt: Instant,
  checkedInAt: Nullable<Instant>,
  checkedInBy: Nullable<CheckInActor>
}
CheckInRequest = {qrPayload: string}
CheckInResult = {
  ticketId: Id,
  bookingId: Id,
  showtimeId: Id,
  seatLabels: string[],
  seatType: enum(regular, vip, couple),
  status: "checked_in",
  checkedInAt: Instant,
  checkedInBy: CheckInActor,
  replayed: boolean
}
```

- **Authorization, cluster scope, and privacy (`BR-43–45/92/101`, `SEC-03/08`):** Both `OPS-10` and `OPS-11` permit only authenticated `Staff` and `Manager` callers and recheck live account role, session version, lock/verification status, and assigned cinema cluster on each request. `Admin` and `Customer` receive `403 AUTH_FORBIDDEN`. Missing showtimes and showtimes outside the caller's derived cluster return the identical `404 RESOURCE_NOT_FOUND`. Responses carry `Cache-Control: no-store`. Neither endpoint exposes `qrToken`/`qrPayload`, unmasked contact values, payment identifiers, or OTP data; application logs redact `qrPayload`, `qr_token`, and personal contact values (`SEC-09`).
- **`OPS-10` audience list rules (`UC-22`, `BP-08`, `DEC-07`):** Query accepts `page` (default `1`), `pageSize` (default `20`, max `100`), optional `status: TicketStatus`, and optional `q` (trimmed `1–100` characters matching seat label, masked contact, or ticket ID). Reject unknown query parameters or malformed values with `422 VALIDATION_ERROR`. Sort deterministically by `issuedAt ASC, ticketId ASC`. Each Couple pair is represented as one `AudienceTicket` row with two `seatLabels` under `DEC-07`. Reading the audience list succeeds regardless of showtime lifecycle (`draft`, `on_sale`, `started`, `completed`) or admission cutoff.
- **`OPS-11` atomic check-in & replay rules (`BR-46–50/68/71/80`, `G-08`, `TK-02`, `AD-02`):**
  - Require `Idempotency-Key` (`^[A-Za-z0-9_-]{16,128}$`) and `Content-Type: application/json` (`400 BAD_REQUEST` if missing/malformed or wrong content type). `qrPayload` trims to `1–128` characters in a strict JSON object (`422 VALIDATION_ERROR` for invalid `showtimeId` UUID, blank/overlong `qrPayload`, or unknown fields).
  - Rate-limit per authenticated user and per client IP (`429 RATE_LIMIT_EXCEEDED` + `Retry-After`).
  - Inside one Core transaction, lock `showtimes` (`FOR UPDATE`, verifying cluster ownership) → check `(showtimeId, principal, key)` replay store (matching digest replays `200` with `replayed: true`; differing `qrPayload` returns `409 IDEMPOTENCY_CONFLICT`) → resolve `tickets` by `qr_token` (`422 TICKET_INVALID` if unknown; `409 TICKET_WRONG_SHOWTIME` if `ticket.showtime_id !== showtimeId`, without locking foreign rows or disclosing foreign showtime/cluster data) → lock `bookings` (`FOR UPDATE`) → lock `tickets` (`FOR UPDATE`). This canonical `showtimes → bookings → tickets` order serializes cleanly with `BKG-13` and `OPS-09` cancellations.
  - Evaluate `showtimes.status === "on_sale"` and PostgreSQL `clock_timestamp() < showtimes.scheduled_start` under lock (`409 SHOWTIME_CLOSED` if false). Reject cancelled tickets or non-confirmed bookings with `409 TICKET_CANCELLED`. Reject already `checked_in` tickets (with a new `Idempotency-Key`) with `409 TICKET_ALREADY_CHECKED_IN` and safe `ErrorEnvelope.details` entries (`checkedInAt`, `checkedInBy`, `seatLabels`) when available; never return `200` for a duplicate scan with a fresh key.
  - On admission (`replayed: false`), update `tickets.status` to `checked_in`, insert one `check_ins` row (`ticket_id UNIQUE`, `showtime_id`, `checked_in_by`, `checked_in_at`), and persist the `200` response in `check_in_replays`. The parent booking stays `confirmed` and its seats stay `booked`. Check-in has no undo operation.

### 5.8 Business reports and statistics (#47)

Aligned with `FR-18`, `UC-23`, `BR-89`–`BR-90`, `BR-92`, `BR-94`–`BR-97`, `BR-106`, `DEC-08`, `SCR-OPS-07`, [System Architecture §6.5](system-architecture.md#65-operational-report-calculation), and [Database Design §5.3](database-design.md#53-performance-considerations-required-perf-01-perf-06-perf-07-ext-05). The reporting identifiers `OPS-12` and `OPS-13` are proposed for review under #47. Use §§2–2.1 for common error envelopes, UUIDs, `YYYY-MM-DD` dates, integer VND, bearer authorization, and `Cache-Control: no-store`.

```text
ReportGroupBy = enum(movie, cinema, date, cinema_movie)
ReportCinemaRef = {id: Id, name: string, status: CatalogStatus}
ReportMovieRef = {id: Id, title: string, status: CatalogStatus}
ReportScope = {role: enum(manager, admin), isSystemWide: boolean, cinema: Nullable<ReportCinemaRef>}
ReportFilters = {dateFrom: Date, dateTo: Date, timezone: "Asia/Ho_Chi_Minh",
                 movieId: Nullable<Id>, cinemaId: Nullable<Id>, groupBy: ReportGroupBy}
ReportMetrics = {showtimeCount: integer, grossRevenueVnd: integer, completedRefundsVnd: integer,
                 pendingRefundsVnd: integer, netRevenueVnd: integer, netTicketsSold: integer,
                 bookedPhysicalSeats: integer, sellablePhysicalSeats: integer,
                 occupancyPercent: Nullable<number>}
ReportBreakdownRow = ReportMetrics + {key: string, label: string, date: Nullable<Date>,
                                      movie: Nullable<ReportMovieRef>,
                                      cinema: Nullable<ReportCinemaRef>}
ReportResponse = {filters: ReportFilters, scope: ReportScope, totals: ReportMetrics,
                  breakdown: Page<ReportBreakdownRow>}
ReportFilterOptions = {scope: ReportScope, cinemas: Page<ReportCinemaRef>, movies: Page<ReportMovieRef>}
```

| ID | Operation | Access and request | Success response | Validation and notes |
| --- | --- | --- | --- | --- |
| `OPS-12` | `GET /operations/reports` | Manager or Admin. Query: required `dateFrom: Date`, `dateTo: Date`; optional `movieId: Id`, `cinemaId: Id`, `groupBy: ReportGroupBy` (default `movie`), `page: integer` (default `1`), `pageSize: integer` (default `20`, max `100`). | `200 ReportResponse` | Inclusive local showtime calendar range in `Asia/Ho_Chi_Minh` evaluated as half-open `[dateFrom 00:00+07, (dateTo + 1 day) 00:00+07)`. Includes `on_sale`, `started`, and `completed` showtimes (excluding `draft`). |
| `OPS-13` | `GET /operations/reports/options` | Manager or Admin. Query: optional `cinemaId: Id`, `q: string` (1–100 chars), `page: integer` (default `1`), `pageSize: integer` (default `20`, max `100`). | `200 ReportFilterOptions` | Returns the caller's authorized scope plus paginated selectable cinemas (`Page<ReportCinemaRef>`) and movies (`Page<ReportMovieRef>`) using `page`/`pageSize` with independent `totalItems` (`PERF-01`, including archived records with historical scope under `BR-106`). Manager receives only their assigned cluster (`totalItems: 1`, empty `items` on `page > 1`) and only movies that have at least one qualifying (`on_sale`, `started`, `completed`) showtime in that cluster; passing a foreign `cinemaId` returns `404 RESOURCE_NOT_FOUND`. Admin receives all clusters and all movies (or movies with qualifying showtimes in `cinemaId` when supplied). |

- **Authorization and cinema scoping (`BR-89`–`BR-90`, `BR-92`, `SEC-03`, `AVS-07`):** Guests receive `401`; Customers and Staff receive `403 AUTH_FORBIDDEN`. `cinemaId` identifies a `Cinema Cluster` via `screening_rooms.cinema_cluster_id`. For Manager, Core derives the cluster strictly from the live session record before reading or aggregating data. If a Manager explicitly passes a `cinemaId` other than their assigned cluster, Core returns `404 RESOURCE_NOT_FOUND` without disclosing the foreign cluster. Admin may query all clusters or filter by any valid `cinemaId`.
- **Consistent calculation (`BR-94`–`BR-97`, `DEC-08`):** Core runs `OPS-12` inside a single consistent `core_db` snapshot (`REPEATABLE READ READ ONLY`) and aggregates bookings/refunds, tickets, and physical seat rows independently per showtime before joining so totals are never multiplied.
  - `grossRevenueVnd`: sum of locked `bookings.total_amount_vnd` (tickets + concessions) for ever-confirmed bookings (`confirmed_at IS NOT NULL`) in scoped showtimes, retaining later cancellations.
  - `completedRefundsVnd` / `pendingRefundsVnd`: sum of `collected_amount_vnd` from the single confirming `booking_payments` attempt (`booking_payments.payment_id = bookings.confirming_payment_id`) for cancelled bookings with `refund_status = 'completed'` or `'required'`, respectively. Unused-payment reversals (`late_payment`, `duplicate_payment`, `amount_mismatch`) are excluded from gross revenue, refunds, and net revenue.
  - `netRevenueVnd`: `grossRevenueVnd - completedRefundsVnd` (pending refunds are displayed separately until verified completion).
  - `netTicketsSold`: count of `tickets` in `valid` or `checked_in` state (1 Couple `SeatSelection` = 1 Ticket; `cancelled` = 0).
  - `bookedPhysicalSeats` / `sellablePhysicalSeats` / `occupancyPercent`: count of `booked` versus all instantiated sellable `showtime_seats` rows (1 sold Couple pair = 2 physical seats; held seats count only toward capacity; cancelled sales leave the numerator once seats release). Sum seat counts across showtimes before dividing, then round to at most 2 decimal places. Return `null` when `sellablePhysicalSeats === 0` and `0` when `sellablePhysicalSeats > 0` and `bookedPhysicalSeats === 0`.
- **Grouping, pagination and validation:** `totals` always spans the entire matching authorized showtime cohort regardless of `page`/`pageSize`. `breakdown` is deterministically ordered (`date ASC` for `date`; `netRevenueVnd DESC, grossRevenueVnd DESC, label ASC, key ASC` for `movie`, `cinema`, and `cinema_movie`). Reject missing/malformed calendar dates, `dateTo < dateFrom`, invalid UUIDs, unsupported `groupBy`, `pageSize > 100`, or unknown query keys with `422 VALIDATION_ERROR`.

## 6. Core reservation, checkout and booking result

### 6.1 Data shapes

```text
BookingStatus = enum(pending, confirmed, expired, cancelled)
SeatStatus = enum(available, held, booked)
CheckoutMode = enum(simulated, vnpay_sandbox)
PaymentStatus = enum(pending, succeeded, failed)
CompensationStatus = enum(none, required, completed)
PublicSeatUnit = {unitId: Id, seatType: enum(regular, vip, couple),
                  slots: SeatSlot[], status: SeatStatus}
SeatPrices = {regularPriceVnd: integer, vipPriceVnd: integer, couplePriceVnd: integer}
SeatSnapshot = {showtime: ShowtimeCard, serverTime: Instant, seatVersion: string,
                screenSide: enum(top), units: PublicSeatUnit[],
                pricingStatus: enum(resolved, no_match, ambiguous), prices: Nullable<SeatPrices>}
HoldRequest = {unitIds: Id[], bookingId?: Id, expectedVersion?: string}
Hold = {bookingId: Id, bookingVersion: string, holdId: Id, showtimeId: Id, unitIds: Id[],
        expiresAt: Instant, serverTime: Instant, seatVersion: string}
ConcessionOption = {id: Id, name: string, description: Nullable<string>, unitPriceVnd: integer}
CheckoutContact = {fullName: string, email: string, phone: Nullable<string>}
ComboQuantity = {comboId: Id, quantity: integer}
CheckoutPatch = {expectedVersion: string, concessions?: ComboQuantity[], contact?: CheckoutContact}
SeatPrice = {unitId: Id, seatLabels: string[], unitPriceVnd: integer}
ComboPrice = {comboId: Id, name: string, quantity: integer, unitPriceVnd: integer}
Quote = {reviewVersion: string, seats: SeatPrice[], concessions: ComboPrice[],
         seatSubtotalVnd: integer, concessionSubtotalVnd: integer, totalVnd: integer}
ReviewStatus = enum(ready, contact_required, pricing_unavailable, pricing_conflict,
                    combo_unavailable, locked, ineligible)
TicketSummary = {available: boolean, count: integer,
                 emailStatus: enum(not_queued, queued, submitted, failed, unknown)}
AttemptSummary = {id: Id, mode: CheckoutMode, status: PaymentStatus, amountVnd: integer,
                  amountCollectedVnd: Nullable<integer>,
                  confirmation: enum(pending, accepted, unusable, not_applicable),
                  compensation: CompensationStatus}
Attempt = AttemptSummary + {bookingId: Id, expiresAt: Instant,
                            redirectUrl: Nullable<string>, canStartNewAttempt: boolean}
CompensationSummary = {attemptId: Id, kind: enum(refund, reversal), amountVnd: integer,
                       status: enum(required, completed), completedAt: Nullable<Instant>}
Booking = {id: Id, bookingVersion: string, status: BookingStatus, showtime: ShowtimeCard, serverTime: Instant,
           holdExpiresAt: Instant, heldUnitIds: Id[], seatLabels: string[],
           checkoutLocked: boolean, contact: Nullable<CheckoutContact>,
           concessions: ComboQuantity[], reviewStatus: ReviewStatus, quote: Nullable<Quote>,
           unavailableComboIds: Id[], allowedPaymentModes: CheckoutMode[],
           latestAttempt: Nullable<AttemptSummary>, canStartNewAttempt: boolean,
           compensations: CompensationSummary[], tickets: TicketSummary}
CheckoutBooking = Booking + {bookingCode?: string}
```

`BKG-01` includes indicative prices for one unit
of each type only when `pricingStatus=resolved`. Otherwise return `prices:null`
and show a configuration warning. The current quote determines checkout
eligibility. `ShowtimeCard.movieTitle` supports direct entry and reload.

On reload or Back with an authorized booking ID, read `BKG-04`,
verify that the showtime matches the current selection,
then overlay eligible `heldUnitIds` on the public snapshot. Never infer
ownership from a public `held` flag. Without context, show public availability
only and follow §9 for recovery. Losing access never creates a hold.

`bookingVersion` is an opaque concurrency token scoped to one booking.
Creation omits both `bookingId` and `expectedVersion`. Replacement requires
both. Require at least one unique unit and reject duplicates. `BKG-05`
requires `expectedVersion` and at least one editable field. `BKG-06` checks
both the booking version and the quote's `reviewVersion`.
The booking token advances on every accepted
change. Return `409 BOOKING_VERSION_CONFLICT` on a stale token without
changing the hold or contents. Reload `BKG-04` before a new user decision.
Never automatically overwrite the competing edit. Invalid combinations
give `422 VALIDATION_ERROR`. `seatVersion` tracks public availability
independently of these two tokens.

`seatVersion` is an unsigned decimal string. Compare it numerically and
avoid JSON number precision loss. `screenSide` defaults to the top of the
layout as presented in `SCR-BKG-01`. A quote contains Core-calculated prices.
Its opaque `reviewVersion` binds the selection, contact and priced inputs to
the reviewed booking. If a booking already has multiple attempts, the
latest summary points to the newest attempt. Always include
`compensations` for all attempts, including completed obligations, sorted
by attempt creation time then ID. Use the verified collected amount and
set `completedAt` only on verified completion. An empty array means no
obligations. A later success leaves prior reversals visible after reload. Each identified attempt remains
independently readable through `BKG-08`, including outstanding compensation
from an earlier attempt. `tickets.emailStatus=submitted` means the SMTP server
accepted the submission. Ticket validity follows the booking state.

### 6.2 Browser-facing operations

| ID | Operation | Access and request | Success response | Validation and example |
| --- | --- | --- | --- | --- |
| `BKG-01` | `GET /showtimes/{showtimeId}/seats` | Public snapshot. `checkout?: boolean` requests Guest browser bootstrap if the viewer is a Guest. | `200 SeatSnapshot` | The snapshot is advisory and never creates a hold. Example `?checkout=true` returns seats plus a Guest cookie if needed. |
| `BKG-02` | `POST /showtimes/{showtimeId}/holds` | Guest checkout session or Customer. `HoldRequest`, **Key** | `201 Hold` for creation, `200 Hold` for successful replacement | Example `{unitIds:["<unit-id>"]}` creates a booking/hold. Supplying the owned `bookingId` changes its requested final selection. Return `409` for conflict or expiry, `422` for invalid units, isolation or more than 8 physical seats, `429` at the active-hold quota. |
| `BKG-03` | `GET /bookings/{bookingId}/concession-options` | Customer owner or matching checkout grant. Page/search. | `200 Page<ConcessionOption>` | Return active combos sorted by name. Example `?pageSize=20` returns an empty page when concessions are unavailable. |
| `BKG-04` | `GET /bookings/{bookingId}` | Customer owner or matching live Guest checkout grant | `200 CheckoutBooking` | Read-only view of current eligibility, totals and result. The stored `bookingCode` is returned only for confirmed bookings. When a selected combo becomes inactive, include its ID in `unavailableComboIds` while the checkout is editable. A stale or foreign grant never reveals data. |
| `BKG-05` | `PATCH /bookings/{bookingId}/checkout` | Customer owner or matching checkout grant. `CheckoutPatch` | `200 Booking` | Example `{expectedVersion:"b2",concessions:[]}` removes all optional combos. When concessions are supplied, they replace the previous selection. Reprice on accepted edits. Reject an archived combo, expiry or a locked booking. |
| `BKG-06` | `POST /bookings/{bookingId}/checkout-confirmation` | Customer owner or matching checkout grant. `{expectedVersion: string, reviewVersion: string}`, **Key** | `200 Booking` with `checkoutLocked:true` | Example `{expectedVersion:"b3",reviewVersion:"<from-quote>"}`. Recheck eligibility, contact, active combos and prices in the lock transaction. A changed review requires the customer to refetch and confirm again. |
| `BKG-07` | `POST /bookings/{bookingId}/payment-attempts` | Customer owner or matching checkout grant. `{mode: CheckoutMode}`, **Key** | `202 Attempt` with a durable attempt ID | Example `{mode:"simulated"}` → pending attempt. A new key cannot start a second unresolved attempt. A VNPAY redirect can become available during status polling. |
| `BKG-08` | `GET /bookings/{bookingId}/payment-attempts/{attemptId}` | Customer owner or matching checkout grant. Both path IDs. | `200 Attempt` | Require attempt/booking association. Example returns a previously created attempt, its verified outcome and compensation status. Scope failure gives `404`. |

Invalid identifiers and malformed bodies follow §2. `BKG-05` accepts unique
combo IDs with nonnegative integer quantities and treats zero quantity as
removal. Core alone supplies price totals and verifies amounts. Changes to
price tables or combos leave already locked snapshots unchanged.
Guest contact requires name and email, with optional phone. Customer contact
is prefilled when available and reviewed before lock. An approved booking-specific
contact update affects the booking snapshot, with account email changes handled
by `ACC-04/05`. Use the shared contact rules in §4.2 and validate email before lock.
Tickets and notices use the stored checkout email. [UC-10–13](use-cases.md#uc-10--select-and-reserve-seats) ·
[State guards](state-models.md#2-shared-guards-and-invariants) ·
[Checkout data](database-design.md#25-table-specifications--bookings-holds-tickets-check-in--outboxinbox-core_db)

### 6.3 Guest session and hold rules

For Guests and Customers, a seat hold expires exactly **10 minutes**
after Core first accepts it. `BKG-02` returns this deadline as `expiresAt`
and `BKG-04` returns the same instant as `holdExpiresAt`. The hold is
valid only while Core server time is strictly earlier than the deadline.
Reloading, replacing seats and retrying payment never extend it.
Guest authorization may outlast the hold so the Guest can read the result.
It cannot renew the hold or override the showtime cutoff.
[BR-08–12 and BR-56](business-rules.md)

For a Guest without a live session, `BKG-01?checkout=true` sets the
host-only opaque `guest_checkout` cookie before the first hold so a lost
response can be replayed. Use `HttpOnly`, `Secure`, `SameSite=Strict` and
`Path=/api/v1`. Keep credentials out of payloads and URLs. The bootstrap session
expires after 10 minutes if unused. An accepted hold adds an authorization
for that booking until 30 minutes after hold creation. Other grants under the
cookie remain independently scoped. Set the cookie's remaining lifetime
to the latest live grant deadline after creation or replay, without
extending any grant. Never replace a live session during bootstrap.
A supplied bearer token takes precedence. Reject invalid credentials
or operational roles on checkout writes without falling back to Guest. A page reload on the same browser can
read checkout state. When the grant is lost, the Guest can retrieve the
allowlisted summary and then use the separate booking-code/OTP flow
(`BR-102/103`). That flow grants only its existing disclosure and
cancellation rights. [Guest reload and recovery](user-flows.md#14-cross-check-against-screen-specification-and-ui-states) ·
[OWASP browser session controls](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#cookies)

One booking holds at most **8 physical seats**, for Guests and Customers alike.
A Couple unit counts as two. Core counts seats from its own locked inventory
on creation and replacement and returns `422 INVALID_SEAT_SELECTION` above
the limit. This is separate from the active-hold quota, which counts holds.
[BR-112](business-rules.md)

To replace a hold, send its `bookingId`, `expectedVersion` and the full
final selection to `BKG-02`. Core rechecks ownership, availability, sale
eligibility, server time and the [BR-86 isolated-seat rule](business-rules.md#3-isolated-seat-restrictions), including the unavoidable edge exception. The change is atomic. A failed replacement
keeps the old hold while eligible. Neither success nor failure extends
the original deadline. At expiry the hold is invalid. On conflict, read
`BKG-04` and `BKG-01` for current ownership and availability.
[BR-05–17 and BR-85–88](business-rules.md) ·
[SR-04 and transaction guidance](database-design.md#52-transaction--concurrency-control-protocol-in-core_db-proposed--ad-02-43)

### 6.4 Checkout boundaries and payment handling

[Issue #97 R2](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/97#r2--booking-code-a-18)
defines the target `CheckoutBooking` contract for `BKG-04`. After verifying the
Customer owner or the matching live Guest checkout grant, Core returns the stored
`bookingCode` for `confirmed` bookings, with a maximum length of 32 characters
(BR-34, Database Design §2.5). Core omits the field for pending, expired and
cancelled bookings. The read uses `Cache-Control: no-store`, retains the
existing ticket and email status fields, and excludes QR payloads.
`BKG-05/06` use the shared `Booking` response, including confirmation replays.
Code-based lookup and QR access follow §6.6.

| Situation | Contract behavior |
| --- | --- |
| Concurrent seat claim, insufficient hold, expired hold or sale cutoff | Return `409` at the mutation. The client re-reads the seat snapshot and authorized booking. At equality with expiry or scheduled start, reject the operation. |
| Half a Couple, an isolated-seat violation under BR-86 or more than 8 physical seats | Return `422` with safe field details. Couple units hold two physical seats atomically and issue one QR when confirmed. |
| Missing or ambiguous price tables | Block the checkout confirmation with `409`. Return `pricing_unavailable` or `pricing_conflict` in the authorized booking view. |
| Combo archived before lock | Return `409` on the stale write or lock, identify the unavailable selection in `BKG-04`, and return the customer to concessions. Recalculate the quote and require confirmation. A completed lock keeps its original contents. |
| Quote changed since review | Return `409`. Fetch the new quote and confirm its new `reviewVersion`. |
| Payment attempt still unknown | Replay the same request key or inspect its identified attempt. Core verifies outcome and sets `canStartNewAttempt:false` until the uncertainty resolves. |
| Verified definitive failure or verified unusable success | Core can allow a new identified attempt if booking is pending and the original hold/showtime are still eligible. A separate reversal stays outstanding until verified. |
| Confirming success | Core atomically consumes the hold, books selected seats, confirms the booking, issues tickets once and queues ticket email. Show payment, booking and email status separately. |
| Unusable success | Preserve the current valid booking state. Create one compensation obligation for this attempt and reverse the verified amount. A late or wrong-amount capture issues zero additional tickets. |

See [§11.5](#115-seat-reservation-and-checkout) for creation and replacement examples.

### 6.5 Seat updates over WebSocket

Core exposes `/ws` for the scoped public seat feed and validates the Origin.
Client → Core message `{type:"subscribe",showtimeId:Id}` selects one
showtime. Core → Client sends `{type:"seatAvailabilityChanged",showtimeId:Id,
seatVersion:string,changes:{unitId:Id,status:SeatStatus}[]}` after a commit.
The client can send `{type:"unsubscribe",showtimeId:Id}` to leave that feed.
The channel contains availability and version data. Use `BKG-01` for
snapshot and server time. Buffer during initial sync and reconnect, drop
duplicate versions, resnapshot on gaps and use bounded non-overlapping REST
polling during outages. Acknowledge registration
with `{type:"subscribed",showtimeId:Id}` before the initial REST read.
Return `{type:"error",code:"INVALID_MESSAGE"}` for malformed messages,
`SHOWTIME_UNAVAILABLE` for private or missing targets and `RESYNC_REQUIRED`
on layout invalidation. On invalidation discard the old map and rejoin.
Target push within 1 second and fallback reads at most 5 seconds apart
while visible. Pause background polling. Refresh on focus and periodically
while visible to recover a missed final delta. Throttle feed connections and close subscriptions to
showtimes that leave public visibility. [AD-05 and §6.4](system-architecture.md#64-seat-synchronization-and-isolated-seat--couple-seat-concurrency)

### 6.6 Booking lookup, ticket detail and cancellation (#44)

**Team approved.** This supplement covers `T-044-01`,
`SCR-BKG-06/07/08` and `UC-14/15`. All paths use the Core `/api/v1` prefix.
`BKG-04` uses the checkout projection in §§6.1–6.4, including ticket count and
email status. This supplement defines lookup, QR access and cancellation.

| ID | Method and path | Authority and success |
| --- | --- | --- |
| `BKG-09` | `POST /booking-lookup` | Public code lookup. `200 BookingLookupSummary`. |
| `BKG-10` | `POST /booking-lookup/challenges` | Public booking code and send limits. `202 BookingOtpChallenge` after Core commits the challenge and email intent. |
| `BKG-11` | `POST /booking-lookup/challenges/verify` | Current challenge and OTP. `200 BookingAccessGrant` after atomic redemption. |
| `BKG-12` | `GET /bookings/{bookingId}/detail` | Customer owner, booking-scoped OTP proof, or a live `guest_checkout` grant for the same confirmed Guest booking. `200 AuthorizedBookingDetail`. |
| `BKG-13` | `POST /bookings/{bookingId}/cancel` | Customer owner or booking-scoped OTP proof, plus `Idempotency-Key` and explicit whole-booking confirmation. `200 BookingCancellation` after commit or authorized replay. |

```text
BookingCodeInput = {bookingCode: string}
BookingLookupSummary = {movieTitle: string, cinemaName: string, scheduledStart: Instant,
                        status: enum(pending, confirmed, expired, cancelled)}
BookingOtpChallenge = {challengeId: Id, expiresAt: Instant, resendAvailableAt: Instant}
BookingOtpVerification = {challengeId: Id, otp: string}
BookingAccessGrant = {bookingId: Id, bookingAccessToken: string, expiresAt: Instant}
RefundStatus = enum(none, required, completed)
CancellationEligibility = {eligible: boolean,
                           reason: Nullable<enum(BOOKING_NOT_CONFIRMED, SHOWTIME_CLOSED, TICKET_CHECKED_IN)>}
AuthorizedTicket = {ticketId: Id, seatLabels: string[], seatType: enum(regular, vip, couple),
                    status: enum(valid, checked_in, cancelled), qrPayload?: string}
AuthorizedBookingDetail = {bookingId: Id, bookingCode: string, status: BookingLookupSummary.status,
                           movieTitle: string, cinemaName: string, roomName: string,
                           scheduledStart: Instant, format: enum(2d, 3d, imax), durationMinutes: integer,
                           maskedName: Nullable<string>, maskedEmail: Nullable<string>,
                           seats: {seatLabels: string[], seatType: enum(regular, vip, couple), amountVnd: VND}[],
                           concessions: {name: string, quantity: integer, unitPriceVnd: VND}[],
                           totalVnd: VND, tickets: AuthorizedTicket[],
                           emailStatus: enum(not_queued, queued, submitted, failed, unknown),
                           cancellation: CancellationEligibility, refundStatus: RefundStatus}
BookingCancellation = {bookingId: Id, status: "cancelled", cancelledAt: Instant,
                       refundStatus: enum(required, completed)}
```

**Validation and privacy.** Use the common error envelope and set
`Cache-Control: no-store` on browser responses. Reject unknown request
fields. Trim the booking code and require 1–32 ASCII letters, digits or hyphens.
Compare with the stored code, including the existing hyphenless UUID format.
Amounts ending in `Vnd` are nonnegative safe integers in VND. Require UUID path and
challenge IDs and a six-digit OTP string, allowing leading zeroes.
`BKG-09` and `BKG-10` return `404 RESOURCE_NOT_FOUND` for an unknown code.
`BKG-11` uses the same `422 VALIDATION_ERROR` for unknown, invalid, expired, used
or replaced proof. Report a limit with `429 RATE_LIMIT_EXCEEDED` and
`Retry-After`. Apply the limits per BR-103 across challenge replacements,
including the five failed attempts per booking in ten minutes, the 60-second
resend cooldown and five sends per booking per hour. Apply the public lookup
and proof IP limits too. Treat equality with the database-clock deadline as
expiry. Keep booking codes, proofs and QR payloads out of URLs and logs.

**OTP delivery.** Send `NotificationEnvelope<BookingLookupOtp>` through
`S2S-06`, using `templateType: booking_lookup_otp` and
`data: {challengeId: Id, otp: string}`. The envelope recipient comes from the
stored booking email. Commit the challenge and encrypted Core outbox intent
together. A newly issued challenge gets a new `deliveryId`. Transport retries
reuse that ID, with `sendBefore` equal to the OTP expiry. Notification accepts
the existing service-authenticated envelope with `202`. Core consumes the OTP
once and returns a separate 10-minute grant for that booking. The SPA keeps
the grant in memory and sends `X-Booking-Access`.

**Protected reads.** Use separate credential paths for Customer ownership and
code-based Guest or Customer access. The SPA sends only the
credential for the selected path. A request with both explicit credentials
returns `400 BAD_REQUEST`; Core never falls back from a failed credential.
When neither explicit credential is supplied, `BKG-12` may use the checkout
cookie only for a matching, unexpired grant and a confirmed Guest booking.
Reading detail does not extend the existing grant. If the grant is unavailable,
send the Guest to booking lookup and OTP verification. The cookie does not
authorize cancellation, and a cancellation eligibility hint does not confer
that permission.
Use `404 RESOURCE_NOT_FOUND` for missing/outside-scope bookings; apply the
common `401` and `403` rules to account credentials and roles. Remove cached
private detail on lost authority. Return the booked showtime's `format` and
`durationMinutes` from its stored `scheduledEnd - scheduledStart` interval.
Each retained seat selection includes its `seatType` and price. Return only
masked recipient name and email, with `null` where the corresponding value is
unavailable. Omit `qrPayload` unless the booking is confirmed
and the ticket is valid. A Couple selection has one ticket and both seat labels.
The checkout and code paths follow FR-06/08/09, SEC-03/08, BR-29/102
and the authorized checkout entry in `SCR-BKG-07`. Access through a booking
code always requires current OTP proof before QR disclosure.

**Cancellation and refund.** Accept exactly `{ "confirm": true }`. Apply §2.1
key validation and scope the key to the verified actor path and booking.
Current authorization is required for replay. Identical replay and another
authorized request for an already cancelled booking return the current
cancellation and refund snapshot. Return `409 IDEMPOTENCY_CONFLICT` for a
different command under the same scoped key. A still-running identical
request can return `409 OPERATION_PENDING` with a retry delay. A UI eligibility
hint never replaces the transaction recheck.

Use the shared Core lock order `showtimes → bookings → showtime_seats → tickets`.
Under those locks, require a confirmed booking, `on_sale`, database time
strictly before scheduled start and zero checked-in tickets. Use
`409 SHOWTIME_CLOSED` for time or lifecycle closure, and `409 CONFLICT` for
ineligible booking or check-in state. The winning transaction invalidates all
tickets, releases seats, retains the booked pricing snapshot and records one
outbox refund obligation for the full verified confirming payment. Seat
updates are published only after commit. Reuse `payment_compensation.required`
with `kind: refund` and `reason: user_cancellation` through `S2S-03/04`.
An unresolved or retryable result stays `required`. Core applies verified
`payment_compensation_result` through `S2S-05` before the detail reads
`completed`. `SCR-BKG-08` is the confirmation dialog on the detail screen.
For this whole-booking cancellation, the verified confirming payment equals the
locked `totalVnd`. The UI uses that amount in the confirmation dialog and when
displaying a `required` or `completed` refund. The amount alone does not prove
completion.

References are BR-29/36–42/102–103, DEC-07/10, G-07,
[Architecture §6.3](system-architecture.md#63-lookup-cancellation-compensation-and-check-in)
and [Database Design §5.2](database-design.md#52-transaction--concurrency-control-protocol-in-core_db-proposed--ad-02-43).

## 7. Service-to-service and external contracts

Payment owns execution outcomes, Core owns booking state and Notification
owns delivery status. A failed lookup preserves the last verified outcome.
[Service ownership](system-architecture.md#41-service-database-ownership-and-permitted-references) ·
[SEC-07 and DEC-10](system-architecture.md#53-server-to-server-security-contract-sec-07)

### 7.1 Private HTTP inventory

Private calls carry `X-Request-Id`, `X-API-Key`, and a short-lived
`Authorization: Bearer <service JWT>` signed with Ed25519 for the receiving
service audience. The JWT is valid for at most 60 seconds and carries the
least-privilege scope listed below. Result events also carry `X-Event-Id`, `X-Timestamp` (Unix
seconds) and `X-Signature` over the canonical timestamp, event ID and body.
Reject invalid authentication or event timestamps outside the five-minute
window before deduplication. Use fresh transport credentials on retry and
preserve the original operation or event ID.

```text
CreateAttempt = {operationId: Id, bookingId: Id,
                 amountVnd: integer, mode: CheckoutMode, expiresAt: Instant}
PaymentExecution = {paymentId: Id, operationId: Id, bookingId: Id, mode: CheckoutMode,
                    amountCollectedVnd: Nullable<integer>,
                    status: PaymentStatus, amountVnd: integer, expiresAt: Instant,
                    redirectUrl: Nullable<string>, evidenceSource: Nullable<EvidenceSource>}
EvidenceSource = enum(simulated, verified_ipn, verified_reconciliation)
CompensationReason = enum(late_payment, amount_mismatch, duplicate_payment, user_cancellation)
CreateCompensation = {operationId: Id, paymentId: Id, bookingId: Id,
                      kind: enum(reversal, refund), reason: CompensationReason,
                      amountVnd: integer}
Compensation = CreateCompensation + {status: enum(required, completed),
                                     completedAt: Nullable<Instant>}
NotificationJob = {deliveryId: Id, status: enum(queued, processing, retrying, sent, failed_terminal),
                   sentAt: Nullable<Instant>}
```

| ID | Method and path | Caller → owner / scope | Request and success response | Validation and example |
| --- | --- | --- | --- | --- |
| `S2S-01` | `POST /internal/payment-attempts` | Core → Payment · `payment:write` | `CreateAttempt` → `202 PaymentExecution` | Example sends a locked 90000 VND amount and stable IDs. Repeated command returns the existing execution view. Conflicting digest gives `409`. |
| `S2S-02` | `GET /internal/payment-attempts/by-operation/{operationId}` | Core → Payment · `payment:read` | Initiation operation ID → `200 PaymentExecution` | Example recovers an attempt after a lost reply. Unknown ID gives `404`. |
| `S2S-03` | `POST /internal/payment-compensations` | Core → Payment · `payment:write` | `CreateCompensation` → `202 Compensation` | Example enqueues `reversal` of a verified unused capture. Payment checks the association and verified amount against its ledger. A repeated operation returns the same obligation. |
| `S2S-04` | `GET /internal/payment-compensations/{operationId}` | Core → Payment · `payment:read` | Path ID → `200 Compensation` | Example returns `required` until verified completion. An unknown operation gives `404`. |
| `S2S-05` | `POST /internal/payment-events` | Payment → Core · `payment-events:write` plus HMAC | `PaymentEvent` in §7.2 → `204` after durable handling | Example duplicate valid outcome returns `204` with the first result preserved. Invalid proof gives `401`, invalid schema `422` and differing digest under the same event ID `409`. |
| `S2S-06` | `POST /internal/notifications/jobs` | Core → Notification · `notification:write` | Existing #20 envelope, with added templates in §7.2 → `202 {deliveryId:Id,status:"queued"}` | Example queues the issued-tickets snapshot. A matching replay returns the existing acknowledgement. Conflicting digest gives `409`. |
| `S2S-07` | `GET /internal/notifications/jobs/{deliveryId}` | Core → Notification · `notification:read` | Path ID → `200 NotificationJob` | Example reports `sent` after SMTP acceptance. Return `404` outside the sender's job scope. Omit recipient, proof, QR and SMTP detail. |

Core exposes `attemptId` to the browser and sends a distinct `operationId`
to Payment. Payment returns a single `paymentId` per sender and operation.
Acknowledgements, lookups and events must agree on the booking, operation
and payment IDs, even when the event arrives first. After a lost response,
query `S2S-02` by operation ID. A `404` leaves the outcome unknown. Retry
the original command with the same ID within the delivery budget.

For a submitted simulated attempt awaiting a final result, Core also schedules
bounded `S2S-02` reads independently of `BKG-08` and `S2S-05` delivery. After
checkout cutoff, read reconciliation can still discover an unused charge and
apply the reversal rules. An outstanding unused-charge reversal is verified via
`S2S-04` or `payment_compensation_result`, with both paths applying the same
completion checks in Core.

`amountVnd` on an execution or browser attempt summary is the locked request. `amountCollectedVnd`
is required exactly on success and null otherwise. A success requires
a matching evidence source. Reconciliation via `S2S-02` follows
the same confirmation guards as the event path. A gateway inquiry alone
never authorizes confirmation. In `S2S-03/04` use a separate stable
compensation `operationId` and the original `paymentId`. Map Core's
`user_cancellation` to `refund` and the other three reasons to `reversal`.
Return the original reason on reads. Reject inconsistent pairs or
an amount different from the verified charge with `409 CONFLICT`.
A repeated command cannot create another obligation for the charge.

A queue acknowledgement confirms intake only. Retry with the same
`operationId` for Payment or `deliveryId` for Notification. Every delivery
requires valid credentials and payload. S2S failures use the common error
envelope. [DEC-10](system-architecture.md#54-delivery-guarantees) defines
timeouts, retry limits, retention and escalation for unresolved outcomes.

### 7.2 Events and notifications

```text
EventBase = {eventId: Id, occurredAt: Instant, bookingId: Id, paymentId: Id,
             operationId: Id}
AttemptResult = EventBase + {type: "payment_attempt_result", outcome: enum(succeeded, failed),
                            amountCollectedVnd: Nullable<integer>, evidenceSource: EvidenceSource}
CompensationResult = EventBase + {type: "payment_compensation_result",
                                 kind: enum(refund, reversal), status: enum(required, completed),
                                 completedAt: Nullable<Instant>}
PaymentEvent = one of AttemptResult or CompensationResult
NotificationEnvelope<T> = {deliveryId: Id, templateType: string, recipientEmail: string,
                           userId?: Nullable<Id>, sendBefore: Instant, data: T}
TicketEmail = {bookingId: Id, bookingCode: string, movieTitle: string,
               cinemaName: string, roomName: string, scheduledStart: Instant,
               tickets: {ticketId: Id, seatLabels: string[], qrPayload: string}[]}
EmailChangeConfirmation = {confirmationUrl: string, mailbox: enum(current, proposed)}
PasswordResetEmail = {fullName?: string, resetUrl: string, expiresInMinutes: integer}
CredentialChangeNotice = {change: enum(email_changed, password_changed, password_reset),
                          changedAt: Instant}
```

The #44 `booking_lookup_otp` template uses the same
`NotificationEnvelope` and is specified in §6.6.

| Message | Producer → consumer | Idempotency and effects |
| --- | --- | --- |
| `payment_attempt_result` | Payment → Core through `S2S-05` | Header event ID matches the payload. On success require a verified collected amount and check it against the locked total. Reconciliation evidence can trigger compensation for an unused charge. Only a simulated success or verified VNPAY IPN can enter the confirmation path. `succeeded` describes Payment execution, independent of booking confirmation. |
| `payment_compensation_result` | Payment → Core through `S2S-05` | Associate it with the original `operationId`. Only verified completion sets `completed`. A pending outcome preserves the outstanding refund or reversal; repetition preserves the verified completed result. |
| `ticket_e_tickets` | Core → Notification through `S2S-06` | Send `NotificationEnvelope<TicketEmail>` with `sendBefore` set to scheduled start. SMTP retry reuses `deliveryId`, Message-ID and ticket identities. |
| `email_change_confirmation` | Core → Notification through `S2S-06` | Create distinct deliveries for the current and proposed mailbox. Set `sendBefore` to proof expiry and validate the confirmation link's configured origin. |
| `password_reset` | Core → Notification through `S2S-06` | Send `NotificationEnvelope<PasswordResetEmail>` (event `password_reset.requested`) with `sendBefore` set to proof expiry (`+30m`). Validate `resetUrl` against configured `APP_ORIGIN`, exact path `/reset-password`, zero query string, and non-empty fragment token. Escape all HTML values and scrub `payload_ciphertext` immediately on terminal state (`sent` or `failed_terminal`). |
| `credential_change_notice` | Core → Notification through `S2S-06` | Send one notice to each relevant verified address after a committed email change (`email_changed`), password change (`password_changed`), or password reset (`password_reset`). The notice contains no credential proof, expires after 24 hours (`sendBefore`), and scrubs `payload_ciphertext` on terminal state. |

#### Operational invitation delivery

Use existing S2S-06 with the additive `operational_invitation` template and Core outbox event `operational_invitation.requested`. Existing §7.2 notification envelope and S2S authentication apply. The new variant requires a non-null `userId` and the following strict payload.

~~~text
OperationalInvitationData = {fullName: string, activationUrl: string, expiresInHours: 24}
OperationalInvitationJob = {deliveryId: Id, templateType: "operational_invitation",
                            recipientEmail: string, userId: Id, sendBefore: Instant,
                            data: OperationalInvitationData}
~~~

Allow only the configured origin, `/verify-email`, a nonempty `#token=` proof and no query string or URL user information. Match `sendBefore` to the Core proof expiry. Preserve existing validation, error envelope, `202 {deliveryId,status:"queued"}`, scopes and caller authentication. Apply Notification's existing malformed/invalid input responses, `401` invalid credentials, `403` scope mismatch and `409` conflicting payload digest under the same delivery ID. Intake deduplicates by sender service and delivery ID. Retry with original IDs and fresh transport credentials. SMTP retries reuse the same proof and delivery ID. Preserve expiry, retry and encrypted payload cleanup under Architecture §5.4 and DEC-10. S2S-07, where available, needs no invitation-specific response fields. Queue acceptance means the delivery was durably enqueued. A message already in transit may arrive after supersession, and its old proof remains unusable.

#### Result ordering, replay and signatures

For `S2S-05`, `operationId` identifies the initiation for an attempt
result and the compensation for a compensation result. Verify the
association even if the result arrives before the command acknowledgement.
Core applies each outcome atomically (`BR-32/35/65/78–80`, `AD-08`).

| Authenticated result | Durable action |
| --- | --- |
| Same sender and event ID, identical body | Return the recorded `204` without repeating effects. A changed body gives `409 CONFLICT`. |
| New event ID for an already applied payment success | Record receipt and acknowledge. Preserve the original confirmation or reversal even if the hold has since expired. |
| Different successful payment after confirmation | Keep the booking and tickets. Queue one reversal for the other payment. |
| Verified capture after cutoff or for a wrong amount | Recheck ownership, hold and time after locking. Expire ineligible pending bookings. Reverse only the verified unused charge once. |
| Stale pending acknowledgement or stale incomplete compensation | Preserve verified terminal state. Never regress a completed compensation. |
| Contradictory terminal evidence or mismatched association | Quarantine for reconciliation, return `409 CONFLICT` and prevent a new charge while unresolved. Investigate any newly evidenced capture under BR-78. |

Use HMAC-SHA256 for `X-Signature`. Sign the ASCII
Unix-seconds header, one LF, the lowercase canonical event UUID, one LF,
then the exact UTF-8 JSON body bytes without reserialization or an added
newline. Send `sha256=` followed by lowercase hex. Check the five-minute
window and header/body event ID match before deduplication. On retry keep
the same body bytes and event ID, updating the timestamp and signature.
The reproducible fixture in §11.6 uses a test-only key.

#### Notification compatibility

Keep the #20 `email_verification` variant and acknowledgement shape.
An SMTP timeout may cause a second copy of the email with the same tickets.
See [§11.6](#116-private-service-operations) for the signed event and
delivery examples. [Payment state model](state-models.md#6-payment-lifecycle) ·
[Architecture §6.2](system-architecture.md#62-reservation-payment-and-ticket-delivery)

### 7.3 VNPAY Sandbox boundary

| ID | Operation | Request | Response |
| --- | --- | --- | --- |
| `GATEWAY-01` | `GET /gateways/vnpay/ipn`, owned by Payment | VNPAY-signed query as defined by the provider. Validate `vnp_TmnCode` and `vnp_TxnRef` as merchant references, `vnp_Amount` as a decimal integer in provider units, `vnp_TransactionNo` as the provider transaction reference, `vnp_ResponseCode` and `vnp_TransactionStatus` as two-character codes, and `vnp_SecureHash` as the signature. Preserve applicable signed provider metadata for verification. The request has no body. | `200` provider acknowledgement `{RspCode:string,Message:string}`. An accepted update uses `RspCode:"00"`. See §11.7 for the separate acknowledgement codes. |

Core offers `vnpay_sandbox` in `allowedPaymentModes` only when configured
and the total is at least 5,000 VND. Enforce this on `BKG-07` with
`409 PAYMENT_MODE_UNAVAILABLE` and validate again at `S2S-01` (`422`
before execution). Payment generates a single stable `vnp_TxnRef` per
payment and saves the original `vnp_CreateDate` for inquiry and refund.
Compute `vnp_Amount` as integer VND × 100. Verify the inverse conversion
exactly. Core sets `CreateAttempt.expiresAt` to
`min(booking.holdExpiresAt, booking.showtime.scheduledStart)`.
Payment formats that instant in GMT+7 as `vnp_ExpireDate`. For example,
a hold expiring at 19:10 for a 19:05 show has a payment deadline of 19:05.
At or after that instant Core rejects initiation and confirmation.
Handle late captures under [§6.4](#64-checkout-boundaries-and-payment-handling).

Verify the signature, terminal, merchant reference and amount. Success
requires both provider result codes to equal `00`. Acknowledge only after
durable classification. Repeated verified provider fields return the
duplicate acknowledgement and reuse the original event. Distinct outcomes
receive new event IDs. For amount mismatch return `04`, retain
evidence for inquiry and reverse the verified unused charge. QueryDr may
establish compensation evidence only. For full refunds and reversals use
`vnp_TransactionType=02`. Acceptance and processing codes `05/06` leave
the obligation `required` until completion is verified.

Simulation is the default for local development and CI. The IPN endpoint
applies only to configured Sandbox environments. The browser redirect
returns to the Core-backed result screen and cannot confirm payment.
IPN uses provider acknowledgements. Browser endpoints use `ErrorEnvelope`.
[Architecture EXT-02](system-architecture.md#ext-02--vnpay-sandbox) ·
[VNPAY payment and IPN](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html) ·
[VNPAY QueryDr and refund](https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr%26refund.html)

## 8. Endpoint count

Count each method/path pair once even when several screens or roles reuse it.

| Interface | Count |
| --- | ---: |
| Core browser API — Discovery | 5 |
| Core browser API — Customer account | 5 |
| Core browser API — Password management (`CRD-01`–`CRD-03`) | 3 |
| Core browser API — Google OAuth and linking (`OAU-00`–`OAU-03`, #75) | 4 |
| Core browser API — Admin | 29 |
| Core browser API — Showtime operations | 6 |
| Core browser API — Business reports (#47) | 2 |
| Core browser API — Reservations, checkout and result | 8 |
| Core browser API — Booking lookup, detail and cancellation (#44) | 5 |
| Core browser API — Operational booking management (#46) | 3 |
| Core browser API — Audience list and QR check-in (#45) | 2 |
| **Core browser API subtotal** | **72** |
| Private HTTP — Payment (4), Core (1), Notification (2) | 7 |
| External HTTP inbound — Payment VNPAY IPN | 1 |
| **HTTP inventory total** | **80** |

The Core seat feed adds one WebSocket interface. The inherited Notification job
intake is counted once because this contract extends it. The six reused #20
authentication operations, health probes and outbound provider APIs are outside
the count.
The original #22 baseline covers 56 HTTP operations. The five #44 browser
operations in §6.6 reuse `S2S-03/04/05/06`, which are counted once.

## 9. Dependencies and failure coverage

| Dependency | Contract boundary |
| --- | --- |
| #20 authentication and authorization | Use the authenticated Customer or operational role from Core. Preserve protected routes, live cluster checks, the existing token contract and the common error envelope. |
| `SCR-BKG-06/07/08` and `UC-14/15` | History/result link to authorized booking detail. Use the separately scoped code/OTP route when the Guest checkout grant is unavailable. QR disclosure and cancellation keep their own grants and eligibility checks. |
| `SCR-OPS-05/06` and `UC-20` | Verify Manager cluster checks on rows and counts, Admin scope and idempotency, Staff denial, and verified refund reads through the shared #44 service. |
| `SCR-OPS-04` and `UC-22` | The Staff/Manager showtime list/detail (`OPS-01`/`OPS-03`) supplies a scoped showtime ID. `OPS-10` and `OPS-11` remain dedicated Staff/Manager endpoints (`Admin` excluded) and serialize with `BKG-13`/`OPS-09` cancellations. |
| Posters and email | Admin supplies a configured Cloudinary URL. Notification controls SMTP submission, while Core owns booking and ticket state. |
| Storefront assistant (`EXT-03`) | The discovery screens consume the public catalog contracts in §4.1. The assistant extension has its own conversation API and review scope. |
| `EXT-01`, `EXT-02` and #21 | The seat feed has REST fallback. Sandbox payment is optional. Compose and CI are verification dependencies and keep the approved isolation and coverage gates. |
| Google OAuth (`EXT-04`, #75) | Core embeds OIDC sign-in and explicit linking (`OAU-00`–`OAU-03`) and disables them cleanly when unconfigured (`QAS-23`). `OAU-02` and `OAU-03` share the `/api/v1/auth` cookie path with `refresh_token`. Local/CI and Compose E2E use OIDC stubs; dev demo exercises real Google OAuth. |

Review contract scenarios for malformed and oversize requests, cross-cluster
lookups, private booking disclosure, duplicate mutation keys, expired guest
authority, quote drift, and complete/partial Couple selections. For seat races,
verify exactly one winner and preserve the old valid hold on unsuccessful
replacement. For payment and email, cover unknown, duplicate, wrong-amount
and late outcomes, concurrent result delivery, and SMTP failure after ticket
creation. Review that each UI state can distinguish an unresolved payment from
a verified failure and a verified but unusable capture. [Architecture verification](system-architecture.md#12-verification-traceability-unresolved-findings-and-appendix) ·
[Process exceptions](business-processes.md#111-cross-process-exception-review)

## 10. Source alignment and verification

| Area | Contract and remaining checks |
| --- | --- |
| Seat revisions | §6.3 resolves `SR-04`. [State Models §4](state-models.md#4-showtime-seat-lifecycle) still lists the choice as open. |
| Seat transitions | Follow State Models. `SS-03` confirms seats and `SS-04` releases them. The Couple-seat paragraph in [Architecture §6.4](system-architecture.md#64-seat-synchronization-and-isolated-seat--couple-seat-concurrency) reverses those labels. |
| Pricing and Guest access | §5.3 uses `DB-REV-01` despite its pending label in [Database Design §7](database-design.md#7-open-database-decisions-for-joint-team-review-proposed--pending-team-review). The HTTP cookie is `guest_checkout`. Database Design §2.5 calls it `guest_checkout_token`. |
| #20 compatibility | Compare the merged OpenAPI against §2 error codes, §4.2 additive `Profile.googleAccount`, §4.4 additive `AuthSessionResponse.user.hasLocalPassword`, §4.5 `OAU-00`–`OAU-03`, and §7 notifications. The pinned PR #25 intake supports only `email_verification`. Six additional templates (`operational_invitation`, `ticket_e_tickets`, `booking_lookup_otp`, `email_change_confirmation`, `password_reset`, and `credential_change_notice` covering `email_changed`/`password_changed`/`password_reset`) and scoped job lookup are described in §7. |
| External checks | Verify VNPAY Sandbox callbacks and the role and responsive variants in [issue #22](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/22). The UI baseline here is the repository's screen specifications and prototype records. |


## 11. Endpoint request and response examples

Each example pairs an operation definition and schema in §§4–7 with its
request headers, a concrete success payload and applicable errors. The
definitions specify the purpose, service owner, roles, input types and
business rules. The matrix in §3 supplies the screen, use-case, feature and
business-rule references. For S2S operations, §7 identifies the callers and
receivers and their role in the workflow.

Examples use independent fixture states. Replace placeholder credentials and
signatures with test-fixture values. UUIDs are fixture IDs. Bodies are JSON
and read requests have no body. Header profiles apply as follows.

| Request header profile | Requirements and shared errors |
| --- | --- |
| Public | `Accept: application/json` is optional. Apply `400 BAD_REQUEST` for malformed input, `429 RATE_LIMIT_EXCEEDED` for global throttling and `500 INTERNAL_ERROR` for unexpected server failure. |
| Customer, Admin, Staff or Manager | Public profile plus the #20 bearer access token. Check the route's role and scope. Missing or invalid session gives `401`, role mismatch gives `403 AUTH_FORBIDDEN`, and a foreign individual resource uses the same `404` as a missing resource. |
| Customer or Guest | Send the bearer header for Customer or the host-only `guest_checkout` cookie for Guest. Verify ownership or the booking grant. Guest writes also send `Origin` and JSON. An untrusted Origin gives `403 AUTH_ORIGIN_FORBIDDEN`. |
| JSON write | Add `Content-Type: application/json`. Exceeding the body cap gives `413 PAYLOAD_TOO_LARGE`. |
| Key | Add `Idempotency-Key` to the route's profile. Missing or malformed keys give `400 BAD_REQUEST`. A different payload under the same scoped key gives `409 IDEMPOTENCY_CONFLICT`. An in-flight duplicate may return `409 OPERATION_PENDING` under §2.1. |
| Service | Send `X-API-Key`, service bearer JWT with the receiving audience and §7.1 operation scope, and `X-Request-Id`. Apply the receiving service's authentication contract to missing credentials and insufficient scope. Bodies use the JSON write profile. |
| Signed payment event | Service profile plus `X-Event-Id`, `X-Timestamp` and `X-Signature`. Signature or timestamp failure gives `401` before deduplication. |
| Provider-signed query | VNPAY IPN uses the signed query and acknowledgement in §7.3. |

### 11.1 Discovery

#### PUB-01 — `GET /movies`

**Headers** Public. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/movies?q=River&format=2d HTTP/1.1
Host: cinema.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{"items":[{"id":"00000000-0000-4000-8000-000000000001","title":"River","posterUrl":null,"genres":[{"id":"00000000-0000-4000-8000-000000000003","name":"Drama"}],"upcomingShowtimes":[{"id":"00000000-0000-4000-8000-000000000005","movieId":"00000000-0000-4000-8000-000000000001","cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"roomName":"Room 1","scheduledStart":"2026-12-20T12:00:00Z","format":"2d","bookable":true,"movieTitle":"River"}]}],"page":1,"pageSize":20,"totalItems":1}
```

#### PUB-02 — `GET /movies/suggestions`

**Headers** Public. **Applicable errors** `422 VALIDATION_ERROR` for a query shorter than 2 characters or a limit outside 1–10. `429 RATE_LIMIT_EXCEEDED` at the autocomplete limit.

```http
GET /api/v1/movies/suggestions?q=River&limit=5 HTTP/1.1
Host: cinema.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{"items":[{"kind":"movie","id":"00000000-0000-4000-8000-000000000001","movieId":"00000000-0000-4000-8000-000000000001","label":"River","showtime":null}]}
```

#### PUB-03 — `GET /cinema-clusters`

**Headers** Public. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/cinema-clusters?q=Riverside HTTP/1.1
Host: cinema.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{"items":[{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"}],"page":1,"pageSize":20,"totalItems":1}
```

#### PUB-04 — `GET /movies/{movieId}`

**Headers** Public. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing, archived or otherwise unpublished movie.

```http
GET /api/v1/movies/00000000-0000-4000-8000-000000000001 HTTP/1.1
Host: cinema.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{"id":"00000000-0000-4000-8000-000000000001","title":"River","posterUrl":null,"genres":[{"id":"00000000-0000-4000-8000-000000000003","name":"Drama"}],"description":"A return to the river","durationMinutes":105}
```

#### PUB-05 — `GET /showtimes`

**Headers** Public. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/showtimes?movieId=00000000-0000-4000-8000-000000000001&date=2026-12-20 HTTP/1.1
Host: cinema.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{"items":[{"id":"00000000-0000-4000-8000-000000000005","movieId":"00000000-0000-4000-8000-000000000001","cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"roomName":"Room 1","scheduledStart":"2026-12-20T12:00:00Z","format":"2d","bookable":true,"movieTitle":"River"}],"page":1,"pageSize":20,"totalItems":1}
```

### 11.2 Customer account

#### ACC-01 — `GET /account/profile`

**Headers** Customer. **Applicable errors** `401` when the Customer session expires or is revoked. `403 AUTH_FORBIDDEN` for another role.

```http
GET /api/v1/account/profile HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <customer access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"fullName":"An Nguyen","email":"an@example.test","emailVerified":true,"phone":null,"canChangeEmail":true,"pendingEmailChange":null,"googleAccount":{"linked":false,"linkedAt":null,"canLink":true}}
```

#### ACC-02 — `PATCH /account/profile`

**Headers** Customer. **Applicable errors** `422 VALIDATION_ERROR` for invalid or missing fields.

```http
PATCH /api/v1/account/profile HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <customer access token>

{"phone":null}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"fullName":"An Nguyen","email":"an@example.test","emailVerified":true,"phone":null,"canChangeEmail":true,"pendingEmailChange":null,"googleAccount":{"linked":false,"linkedAt":null,"canLink":true}}
```

#### ACC-03 — `GET /account/bookings`

**Headers** Customer. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/account/bookings?status=confirmed HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <customer access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000006","movieTitle":"River","cinemaName":"Riverside","scheduledStart":"2026-12-20T12:00:00Z","seatLabels":["A5"],"totalVnd":90000,"status":"confirmed"}],"page":1,"pageSize":20,"totalItems":1}
```

#### ACC-04 — `POST /account/email-changes`

**Headers** Customer. **Applicable errors** `422 VALIDATION_ERROR` for an invalid address or invalid current-password proof. `403 AUTH_FORBIDDEN` when the account cannot use local password reauthentication. `409 CONFLICT` when the address is unavailable. `429 RATE_LIMIT_EXCEEDED` for the replacement cooldown or hourly budget.

```http
POST /api/v1/account/email-changes HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <customer access token>

{"newEmail":"new@example.test","currentPassword":"<current password>"}

HTTP/1.1 202 Accepted
Content-Type: application/json
Cache-Control: no-store

{"status":"pending","expiresAt":"2026-12-20T11:30:00Z","confirmed":{"current":false,"proposed":false}}
```

#### ACC-05 — `POST /account/email-changes/confirm`

**Headers** Customer. **Applicable errors** `422 AUTH_VERIFICATION_INVALID` for an expired, used, replaced or mismatched proof. `409 CONFLICT` if the proposed address became unavailable before final commit. `429 RATE_LIMIT_EXCEEDED` on proof submissions.

```http
POST /api/v1/account/email-changes/confirm HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <customer access token>

{"proof":"<one-time email proof>"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"status":"completed","expiresAt":"2026-12-20T11:30:00Z","confirmed":{"current":true,"proposed":true}}
```

### 11.2A Password management

#### CRD-01 — `POST /auth/change-password`

**Headers** Customer, Staff, Manager or Admin (JSON write). **Applicable errors** `401 AUTH_INVALID_CREDENTIALS` for wrong `currentPassword`. `401 AUTH_TOKEN_EXPIRED` or `401 AUTH_SESSION_REVOKED` for expired/stale bearer token. `403 AUTH_FORBIDDEN` for a Google-only account without a local password. `422 VALIDATION_ERROR` for policy violations or `newPassword === currentPassword`. `429 RATE_LIMIT_EXCEEDED` on IP or `userId` throttling.

```http
POST /api/v1/auth/change-password HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <access token>

{"currentPassword":"<current password>","newPassword":"<new strong password>"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: refresh_token=; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=0

{"message":"Đổi mật khẩu thành công. Vui lòng đăng nhập lại."}
```

#### CRD-02 — `POST /auth/forgot-password`

**Headers** Public (JSON write). **Applicable errors** `422 VALIDATION_ERROR` for malformed email or unknown fields. `429 RATE_LIMIT_EXCEEDED` with `Retry-After` when rolling 60-second, 5/hour email, or 20/hour IP limits are exceeded.

```http
POST /api/v1/auth/forgot-password HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json

{"email":"an@example.test"}

HTTP/1.1 202 Accepted
Content-Type: application/json
Cache-Control: no-store

{"message":"Nếu địa chỉ email hợp lệ và đủ điều kiện, chúng tôi đã gửi liên kết đặt lại mật khẩu. Vui lòng kiểm tra hộp thư."}
```

#### CRD-03 — `POST /auth/reset-password`

**Headers** Public (JSON write). **Applicable errors** `400 AUTH_VERIFICATION_INVALID` for invalid, expired, used, replaced, or stale-binding proof. `422 VALIDATION_ERROR` for password policy violations (preserving a valid proof unconsumed). `429 RATE_LIMIT_EXCEEDED` on IP throttling.

```http
POST /api/v1/auth/reset-password HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json

{"token":"<one-time reset proof>","newPassword":"<new strong password>"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: refresh_token=; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=0

{"message":"Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới."}
```

### 11.2B Google OAuth sign-in and account linking (`EXT-04`)

#### OAU-00 — `GET /auth/google/config`

**Headers** Public. **Applicable errors** `429 RATE_LIMIT_EXCEEDED`.

```http
GET /api/v1/auth/google/config HTTP/1.1
Host: cinema.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"enabled":true}
```

#### OAU-01 — `POST /auth/google/start`

**Headers** Public (JSON write, trusted `Origin`). **Applicable errors** `403 AUTH_ORIGIN_FORBIDDEN` for untrusted `Origin`. `422 VALIDATION_ERROR` for unknown fields. `429 RATE_LIMIT_EXCEEDED` on per-IP throttling. `503 AUTH_OAUTH_UNAVAILABLE` when Google OAuth is unconfigured or discovery fails.

```http
POST /api/v1/auth/google/start HTTP/1.1
Host: cinema.example.test
Origin: https://cinema.example.test
Accept: application/json
Content-Type: application/json

{}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: google_oauth_flow=<opaque binding>; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=600

{"authorizationUrl":"https://accounts.google.com/o/oauth2/v2/auth?client_id=...&redirect_uri=...&response_type=code&scope=openid+email+profile&state=...&nonce=...&code_challenge=...&code_challenge_method=S256&prompt=select_account"}
```

#### OAU-02 — `POST /auth/google/link/start`

**Headers** Customer Bearer + trusted `Origin` + active `refresh_token` cookie (JSON write). **Applicable errors** `401 AUTH_INVALID_CREDENTIALS` for wrong `currentPassword` (preserves active session). `401 AUTH_SESSION_REVOKED` for expired/revoked/mismatched session or cookie. `403 AUTH_FORBIDDEN` for Google-only or operational roles. `403 AUTH_ORIGIN_FORBIDDEN` for untrusted `Origin`. `409 AUTH_OAUTH_LINK_CONFLICT` when Customer already has a linked Google identity. `429 RATE_LIMIT_EXCEEDED` on failed reauthentication throttling. `503 AUTH_OAUTH_UNAVAILABLE` when Google OAuth is disabled.

```http
POST /api/v1/auth/google/link/start HTTP/1.1
Host: cinema.example.test
Origin: https://cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <customer access token>
Cookie: refresh_token=<active refresh token>

{"currentPassword":"<current password>"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: google_oauth_flow=<opaque binding>; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=600

{"authorizationUrl":"https://accounts.google.com/o/oauth2/v2/auth?client_id=...&redirect_uri=...&response_type=code&scope=openid+email+profile&state=...&nonce=...&code_challenge=...&code_challenge_method=S256&prompt=select_account"}
```

#### OAU-03 — `POST /auth/google/callback`

**Headers** Trusted `Origin` + `google_oauth_flow` cookie (+ `refresh_token` cookie when completing `link`; JSON write). **Applicable errors** `400 AUTH_OAUTH_CANCELLED` for `{state, error: "access_denied"}`. `401 AUTH_OAUTH_INVALID` for unknown/expired/replayed/mismatched state or invalid ID token / unverified email. `401 AUTH_SESSION_REVOKED` when the bound linking session, version, or Customer role changed during consent. `403 AUTH_OAUTH_INELIGIBLE` for local email collision, non-authoritative email, or locked/unverified/non-Customer account on `sign_in`. `403 AUTH_ORIGIN_FORBIDDEN` for untrusted `Origin`. `409 AUTH_OAUTH_LINK_CONFLICT` for mismatched verified email or duplicate `(google, sub)` / `(user_id, 'google')` on `link`. `429 RATE_LIMIT_EXCEEDED`. `503 AUTH_OAUTH_UNAVAILABLE`.

```http
POST /api/v1/auth/google/callback HTTP/1.1
Host: cinema.example.test
Origin: https://cinema.example.test
Accept: application/json
Content-Type: application/json
Cookie: google_oauth_flow=<opaque binding>

{"state":"<one-time state>","code":"<google auth code>","iss":"https://accounts.google.com"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: google_oauth_flow=; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=0
Set-Cookie: refresh_token=<new refresh token>; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=604800

{"purpose":"sign_in","session":{"accessToken":"<15m jwt>","expiresInSeconds":900,"user":{"id":"00000000-0000-4000-8000-000000000011","email":"customer@gmail.com","fullName":"An Nguyen","role":"customer","cinemaClusterId":null,"hasLocalPassword":false}}}
```

```http
POST /api/v1/auth/google/callback HTTP/1.1
Host: cinema.example.test
Origin: https://cinema.example.test
Accept: application/json
Content-Type: application/json
Cookie: google_oauth_flow=<opaque binding>; refresh_token=<active refresh token>

{"state":"<one-time state>","code":"<google auth code>","iss":"https://accounts.google.com"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: google_oauth_flow=; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Strict; Max-Age=0

{"purpose":"link","linked":true,"provider":"google","linkedAt":"2026-12-26T12:00:00Z"}
```

### 11.3 Admin configuration

#### ADM-01 — `GET /admin/cinema-clusters`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/admin/cinema-clusters?status=archived HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside","location":"District 7","status":"archived"}],"page":1,"pageSize":20,"totalItems":1}
```

#### ADM-02 — `POST /admin/cinema-clusters`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for invalid or missing fields.

```http
POST /api/v1/admin/cinema-clusters HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"name":"Riverside","location":"District 7"}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside","location":"District 7","status":"active"}
```

#### ADM-03 — `GET /admin/cinema-clusters/{clusterId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record.

```http
GET /api/v1/admin/cinema-clusters/00000000-0000-4000-8000-000000000002 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside","location":"District 7","status":"active"}
```

#### ADM-04 — `PATCH /admin/cinema-clusters/{clusterId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record. `422 VALIDATION_ERROR` for invalid or missing fields. `409 CATALOG_IN_USE` when archiving would affect an `on_sale` or `started` showtime.

```http
PATCH /api/v1/admin/cinema-clusters/00000000-0000-4000-8000-000000000002 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"status":"archived"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside","location":"District 7","status":"archived"}
```

#### ADM-05 — `GET /admin/cinema-clusters/{clusterId}/rooms`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record. `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/admin/cinema-clusters/00000000-0000-4000-8000-000000000002/rooms?status=active HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000004","cinemaClusterId":"00000000-0000-4000-8000-000000000002","name":"Room 1","status":"active","currentLayoutVersion":2,"schedulable":true}],"page":1,"pageSize":20,"totalItems":1}
```

#### ADM-06 — `POST /admin/cinema-clusters/{clusterId}/rooms`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record. `422 VALIDATION_ERROR` for invalid or missing fields. `409 CONFLICT` for a duplicate room name in the same cluster.

```http
POST /api/v1/admin/cinema-clusters/00000000-0000-4000-8000-000000000002/rooms HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"name":"Room 1"}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000004","cinemaClusterId":"00000000-0000-4000-8000-000000000002","name":"Room 1","status":"active","currentLayoutVersion":null,"schedulable":false}
```

#### ADM-07 — `GET /admin/rooms/{roomId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record.

```http
GET /api/v1/admin/rooms/00000000-0000-4000-8000-000000000004 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000004","cinemaClusterId":"00000000-0000-4000-8000-000000000002","name":"Room 1","status":"active","currentLayoutVersion":2,"schedulable":true}
```

#### ADM-08 — `PATCH /admin/rooms/{roomId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record. `422 VALIDATION_ERROR` for invalid attributes or an attempted parent change. `409 CONFLICT` for a duplicate room name. `409 CATALOG_IN_USE` when archiving would affect an `on_sale` or `started` showtime.

```http
PATCH /api/v1/admin/rooms/00000000-0000-4000-8000-000000000004 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"status":"active"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000004","cinemaClusterId":"00000000-0000-4000-8000-000000000002","name":"Room 1","status":"active","currentLayoutVersion":2,"schedulable":true}
```

#### ADM-09 — `GET /admin/rooms/{roomId}/seat-map`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing room. A room without a layout returns `200` with a null version.

```http
GET /api/v1/admin/rooms/00000000-0000-4000-8000-000000000004/seat-map HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"roomId":"00000000-0000-4000-8000-000000000004","currentVersion":2,"seats":[{"rowLabel":"A","seatNumber":5,"label":"A5","segmentIndex":0,"segmentOrder":0,"gridX":0,"gridY":0,"seatType":"regular","coupleGroup":null}]}
```

#### ADM-10 — `POST /admin/rooms/{roomId}/seat-map/versions`

**Headers** Admin + key. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing room. `422 VALIDATION_ERROR` for invalid position, segment or Couple pairing. `409 LAYOUT_VERSION_CONFLICT` for a stale expected version. `409 IDEMPOTENCY_CONFLICT` for a changed replay.

```http
POST /api/v1/admin/rooms/00000000-0000-4000-8000-000000000004/seat-map/versions HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>
Idempotency-Key: demo-intent-adm-10-1

{"expectedVersion":2,"seats":[{"rowLabel":"A","seatNumber":5,"label":"A5","segmentIndex":0,"segmentOrder":0,"gridX":0,"gridY":0,"seatType":"regular","coupleGroup":null}]}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"roomId":"00000000-0000-4000-8000-000000000004","currentVersion":3,"seats":[{"rowLabel":"A","seatNumber":5,"label":"A5","segmentIndex":0,"segmentOrder":0,"gridX":0,"gridY":0,"seatType":"regular","coupleGroup":null}]}
```

#### ADM-11 — `GET /admin/genres`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/admin/genres?q=Drama HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000003","name":"Drama"}],"page":1,"pageSize":20,"totalItems":1}
```

#### ADM-12 — `POST /admin/genres`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for invalid or missing fields. `409 CONFLICT` for a case-insensitive duplicate genre name.

```http
POST /api/v1/admin/genres HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"name":"Drama"}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000003","name":"Drama"}
```

#### ADM-12B — `PATCH /admin/genres/{genreId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing genre. `422 VALIDATION_ERROR` for invalid or missing `name` or invalid `genreId`. `409 CONFLICT` for a case-insensitive duplicate genre name.

```http
PATCH /api/v1/admin/genres/00000000-0000-4000-8000-000000000003 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"name":"  chính   kịch "}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000003","name":"Chính kịch"}
```

#### ADM-13 — `GET /admin/movies`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/admin/movies?genreId=00000000-0000-4000-8000-000000000003&status=archived HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000001","title":"River","posterUrl":null,"genres":[{"id":"00000000-0000-4000-8000-000000000003","name":"Drama"}],"description":"A return to the river","durationMinutes":105,"status":"archived"}],"page":1,"pageSize":20,"totalItems":1}
```

#### ADM-14 — `POST /admin/movies`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for an invalid title, empty description, duration, poster URL or nonexistent genre reference.

```http
POST /api/v1/admin/movies HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"title":"River","description":"A return to the river","durationMinutes":105,"genreIds":["00000000-0000-4000-8000-000000000003"]}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000001","title":"River","posterUrl":null,"genres":[{"id":"00000000-0000-4000-8000-000000000003","name":"Drama"}],"description":"A return to the river","durationMinutes":105,"status":"active"}
```

#### ADM-15 — `GET /admin/movies/{movieId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record.

```http
GET /api/v1/admin/movies/00000000-0000-4000-8000-000000000001 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{
  "id": "00000000-0000-4000-8000-000000000001",
  "title": "River",
  "posterUrl": null,
  "genres": [
    {
      "id": "00000000-0000-4000-8000-000000000003",
      "name": "Drama"
    }
  ],
  "description": "A return to the river",
  "durationMinutes": 105,
  "status": "active"
}
```

#### ADM-16 — `PATCH /admin/movies/{movieId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record. `422 VALIDATION_ERROR` for invalid fields or genre references. `409 CATALOG_IN_USE` when archiving from `active` would affect an `on_sale` or `started` showtime (repeating the current status is idempotent `200 OK`).

```http
PATCH /api/v1/admin/movies/00000000-0000-4000-8000-000000000001 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"status":"archived"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000001","title":"River","posterUrl":null,"genres":[{"id":"00000000-0000-4000-8000-000000000003","name":"Drama"}],"description":"A return to the river","durationMinutes":105,"status":"archived"}
```

#### ADM-17 — `GET /admin/price-tables`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit. `404 RESOURCE_NOT_FOUND` for a missing preview showtime.

```http
GET /api/v1/admin/price-tables?active=true&dayType=weekend&previewShowtimeId=00000000-0000-4000-8000-000000000005 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"name":"Weekend evenings","criteria":{"cinemaClusterId":null,"format":null,"dayType":"weekend","timeSlot":"evening","validFrom":null,"validTo":null},"priority":10,"regularPriceVnd":90000,"vipPriceVnd":120000,"couplePriceVnd":170000,"active":true,"id":"00000000-0000-4000-8000-000000000010","conflictingTableIds":[]}],"page":1,"pageSize":20,"totalItems":1,"resolution":{"status":"resolved","tableIds":["00000000-0000-4000-8000-000000000010"]}}
```

#### ADM-18 — `POST /admin/price-tables`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for invalid criteria, cluster references, priority or VND amounts. Equal-priority overlap warnings are included in `201`.

```http
POST /api/v1/admin/price-tables HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"name":"Weekend evenings","criteria":{"cinemaClusterId":null,"format":null,"dayType":"weekend","timeSlot":"evening","validFrom":null,"validTo":null},"priority":10,"regularPriceVnd":90000,"vipPriceVnd":120000,"couplePriceVnd":170000,"active":true}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"name":"Weekend evenings","criteria":{"cinemaClusterId":null,"format":null,"dayType":"weekend","timeSlot":"evening","validFrom":null,"validTo":null},"priority":10,"regularPriceVnd":90000,"vipPriceVnd":120000,"couplePriceVnd":170000,"active":true,"id":"00000000-0000-4000-8000-000000000010","conflictingTableIds":[]}
```

#### ADM-19 — `GET /admin/price-tables/{priceTableId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record.

```http
GET /api/v1/admin/price-tables/00000000-0000-4000-8000-000000000010 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"name":"Weekend evenings","criteria":{"cinemaClusterId":null,"format":null,"dayType":"weekend","timeSlot":"evening","validFrom":null,"validTo":null},"priority":10,"regularPriceVnd":90000,"vipPriceVnd":120000,"couplePriceVnd":170000,"active":true,"id":"00000000-0000-4000-8000-000000000010","conflictingTableIds":[]}
```

#### ADM-20 — `PATCH /admin/price-tables/{priceTableId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record. `422 VALIDATION_ERROR` for invalid criteria or amounts. Equal-priority overlap warnings are included in `200`.

```http
PATCH /api/v1/admin/price-tables/00000000-0000-4000-8000-000000000010 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"priority":20}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"name":"Weekend evenings","criteria":{"cinemaClusterId":null,"format":null,"dayType":"weekend","timeSlot":"evening","validFrom":null,"validTo":null},"priority":20,"regularPriceVnd":90000,"vipPriceVnd":120000,"couplePriceVnd":170000,"active":true,"id":"00000000-0000-4000-8000-000000000010","conflictingTableIds":[]}
```

#### ADM-21 — `GET /admin/concession-combos`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for an unsupported filter, sort value or page limit.

```http
GET /api/v1/admin/concession-combos?status=archived HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000009","name":"Popcorn","description":null,"unitPriceVnd":50000,"status":"archived"}],"page":1,"pageSize":20,"totalItems":1}
```

#### ADM-22 — `POST /admin/concession-combos`

**Headers** Admin. **Applicable errors** `422 VALIDATION_ERROR` for invalid or missing fields.

```http
POST /api/v1/admin/concession-combos HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"name":"Popcorn","unitPriceVnd":50000}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000009","name":"Popcorn","description":null,"unitPriceVnd":50000,"status":"active"}
```

#### ADM-23 — `GET /admin/concession-combos/{comboId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record.

```http
GET /api/v1/admin/concession-combos/00000000-0000-4000-8000-000000000009 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <admin access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000009","name":"Popcorn","description":null,"unitPriceVnd":50000,"status":"active"}
```

#### ADM-24 — `PATCH /admin/concession-combos/{comboId}`

**Headers** Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing record. `422 VALIDATION_ERROR` for invalid or missing fields.

```http
PATCH /api/v1/admin/concession-combos/00000000-0000-4000-8000-000000000009 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <admin access token>

{"status":"archived"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000009","name":"Popcorn","description":null,"unitPriceVnd":50000,"status":"archived"}
```

#### ADM-25–29 — User accounts

Examples use the Admin bearer token and the fixture UUIDs from §5.5. Write
requests include `Content-Type: application/json` and a fresh
`Idempotency-Key` for each intent. Retry the same key after an uncertain result.

| ID | Example request | Example response |
| --- | --- | --- |
| ADM-25 | `GET /admin/users?q=nguy%E1%BB%85n&role=staff&status=pending` | `200 Page<AdminUser>` with filtered counts and match order from §5.5. |
| ADM-26 | `GET /admin/users/{userId}` | `200 AdminUser` with the account and any pending invitation metadata. |
| ADM-27 | `POST /admin/users/invitations` with `{"fullName":"Nguyễn An","email":"an@example.test","role":"staff","cinemaClusterId":"clusterId"}` | `201 AdminUser` with `Location` pointing to ADM-26. |
| ADM-28 | `POST /admin/users/{userId}/invitations/resend` with `{}` | `202 AdminUser` with the new invitation deadline, or `429` and `Retry-After` during the cooldown. |
| ADM-29 | `PATCH /admin/users/{userId}` with `{"role":"manager","cinemaClusterId":"clusterId"}` | `200 AdminUser` with the new role and replacement deadline if the user has a pending invitation. |

### 11.4 Showtime operations

#### OPS-01 — `GET /operations/showtimes`

**Headers** Staff, Manager or Admin. **Applicable errors** `422 VALIDATION_ERROR` for invalid filter values or an invalid date range. `403 AUTH_FORBIDDEN` if Staff/Manager supply an Admin-only cluster filter.

```http
GET /api/v1/operations/showtimes?dateFrom=2026-12-20&status=on_sale HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <manager access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000005","movie":{"id":"00000000-0000-4000-8000-000000000001","title":"River"},"cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"room":{"id":"00000000-0000-4000-8000-000000000004","name":"Room 1"},"scheduledStart":"2026-12-20T12:00:00Z","scheduledEnd":"2026-12-20T13:45:00Z","format":"2d","status":"on_sale"}],"page":1,"pageSize":20,"totalItems":1}
```

#### OPS-02 — `POST /operations/showtimes`

**Headers** Manager or Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `422 VALIDATION_ERROR` for invalid or missing fields. `409 SHOWTIME_OVERLAP` for a competing room interval. `409 CONFLICT` for archived references or an unusable layout.

```http
POST /api/v1/operations/showtimes HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <manager access token>

{"movieId":"00000000-0000-4000-8000-000000000001","roomId":"00000000-0000-4000-8000-000000000004","scheduledStart":"2026-12-20T12:00:00Z","format":"2d"}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000005","movie":{"id":"00000000-0000-4000-8000-000000000001","title":"River"},"cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"room":{"id":"00000000-0000-4000-8000-000000000004","name":"Room 1"},"scheduledStart":"2026-12-20T12:00:00Z","scheduledEnd":"2026-12-20T13:45:00Z","format":"2d","status":"draft","canEdit":true,"allowedActions":["open_sales"],"editableFields":["movieId","roomId","scheduledStart","format"],"blocks":[]}
```

#### OPS-03 — `GET /operations/showtimes/{showtimeId}`

**Headers** Staff, Manager or Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope.

```http
GET /api/v1/operations/showtimes/00000000-0000-4000-8000-000000000005 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <staff access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000005","movie":{"id":"00000000-0000-4000-8000-000000000001","title":"River"},"cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"room":{"id":"00000000-0000-4000-8000-000000000004","name":"Room 1"},"scheduledStart":"2026-12-20T12:00:00Z","scheduledEnd":"2026-12-20T13:45:00Z","format":"2d","status":"on_sale","canEdit":false,"allowedActions":[]}
```

#### OPS-04 — `PATCH /operations/showtimes/{showtimeId}`

**Headers** Manager or Admin. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `422 VALIDATION_ERROR` for invalid or missing fields. `409 SHOWTIME_OVERLAP` for an overlapping interval. `409 CONFLICT` for a protected or ineligible change. `409 SHOWTIME_SEAT_HISTORY` when a room change would invalidate seat history.

```http
PATCH /api/v1/operations/showtimes/00000000-0000-4000-8000-000000000005 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <manager access token>

{"scheduledStart":"2026-12-20T13:00:00Z"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000005","movie":{"id":"00000000-0000-4000-8000-000000000001","title":"River"},"cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"room":{"id":"00000000-0000-4000-8000-000000000004","name":"Room 1"},"scheduledStart":"2026-12-20T13:00:00Z","scheduledEnd":"2026-12-20T14:45:00Z","format":"2d","status":"draft","canEdit":true,"allowedActions":["open_sales"],"editableFields":["movieId","roomId","scheduledStart","format"],"blocks":[]}
```

#### OPS-05 — `GET /operations/showtime-options`

**Headers** Manager or Admin. **Applicable errors** `422 VALIDATION_ERROR` for invalid filter values or an invalid date range. `403 AUTH_FORBIDDEN` if a Manager supplies an Admin-only cluster filter.

```http
GET /api/v1/operations/showtime-options?type=room HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <manager access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000004","label":"Room 1","cinemaClusterId":"00000000-0000-4000-8000-000000000002"}],"page":1,"pageSize":20,"totalItems":1}
```

#### OPS-06 — `POST /operations/showtimes/{showtimeId}/transitions`

**Headers** Manager or Admin + key. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `422 VALIDATION_ERROR` for an unknown action. `409 INVALID_SHOWTIME_TRANSITION` for an invalid current state, configuration or time. `409 IDEMPOTENCY_CONFLICT` for a changed replay.

```http
POST /api/v1/operations/showtimes/00000000-0000-4000-8000-000000000005/transitions HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <manager access token>
Idempotency-Key: demo-intent-ops-06-1

{"action":"open_sales"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000005","movie":{"id":"00000000-0000-4000-8000-000000000001","title":"River"},"cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"room":{"id":"00000000-0000-4000-8000-000000000004","name":"Room 1"},"scheduledStart":"2026-12-20T12:00:00Z","scheduledEnd":"2026-12-20T13:45:00Z","format":"2d","status":"on_sale","canEdit":true,"allowedActions":[],"editableFields":["movieId","roomId","scheduledStart","format"],"blocks":[{"target":"start","reason":"too_early"}]}
```

### 11.5 Seat reservation and checkout

#### BKG-01 — `GET /showtimes/{showtimeId}/seats`

**Headers** Public. **Applicable errors** `404 RESOURCE_NOT_FOUND` when the showtime is missing or unavailable to public discovery. `422 VALIDATION_ERROR` for an invalid checkout flag.

```http
GET /api/v1/showtimes/00000000-0000-4000-8000-000000000005/seats?checkout=true HTTP/1.1
Host: cinema.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: guest_checkout=<opaque guest session>; Max-Age=600; Path=/api/v1; Secure; HttpOnly; SameSite=Strict

{"showtime":{"id":"00000000-0000-4000-8000-000000000005","movieId":"00000000-0000-4000-8000-000000000001","cinema":{"id":"00000000-0000-4000-8000-000000000002","name":"Riverside"},"roomName":"Room 1","scheduledStart":"2026-12-20T12:00:00Z","format":"2d","bookable":true,"movieTitle":"River"},"serverTime":"2026-12-20T11:00:00Z","seatVersion":"14","screenSide":"top","units":[{"unitId":"00000000-0000-4000-8000-000000000008","seatType":"regular","slots":[{"rowLabel":"A","seatNumber":5,"label":"A5","segmentIndex":0,"segmentOrder":0,"gridX":0,"gridY":0,"seatType":"regular","coupleGroup":null}],"status":"available"}],"pricingStatus":"resolved","prices":{"regularPriceVnd":90000,"vipPriceVnd":120000,"couplePriceVnd":170000}}
```

#### BKG-02 — `POST /showtimes/{showtimeId}/holds`

**Headers** Customer or Guest + key. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `409 HOLD_EXPIRED` or `SHOWTIME_CLOSED` when checkout is no longer eligible. `409 SEAT_UNAVAILABLE` for a lost seat claim. `409 CHECKOUT_LOCKED` on post-lock replacement. `422 INVALID_SEAT_SELECTION` for invalid units, incomplete pairs, isolation or more than 8 physical seats. `429 RATE_LIMIT_EXCEEDED` for hold quotas. `409 IDEMPOTENCY_CONFLICT` for a changed replay. `422 VALIDATION_ERROR` for missing replacement fields, empty or duplicate units. `409 BOOKING_VERSION_CONFLICT` for a stale booking version.

```http
POST /api/v1/showtimes/00000000-0000-4000-8000-000000000005/holds HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Cookie: guest_checkout=<opaque guest session>
Origin: https://cinema.example.test
Idempotency-Key: demo-intent-bkg-02-1

{"unitIds":["00000000-0000-4000-8000-000000000008"]}

HTTP/1.1 201 Created
Content-Type: application/json
Cache-Control: no-store
Set-Cookie: guest_checkout=<opaque guest session>; Max-Age=1800; Path=/api/v1; Secure; HttpOnly; SameSite=Strict

{"bookingId":"00000000-0000-4000-8000-000000000006","holdId":"00000000-0000-4000-8000-000000000007","showtimeId":"00000000-0000-4000-8000-000000000005","unitIds":["00000000-0000-4000-8000-000000000008"],"expiresAt":"2026-12-20T11:10:00Z","serverTime":"2026-12-20T11:00:00Z","seatVersion":"15","bookingVersion":"b1"}
```

For a successful replacement, send the existing booking ID with a new intent key.
The response uses `200 OK` and preserves the original expiry. On an unsuccessful
replacement, re-read the booking to find the existing eligible hold.

```http
POST /api/v1/showtimes/00000000-0000-4000-8000-000000000005/holds HTTP/1.1
Host: cinema.example.test
Content-Type: application/json
Origin: https://cinema.example.test
Cookie: guest_checkout=<opaque guest session>
Idempotency-Key: demo-hold-replacement-1

{"bookingId":"00000000-0000-4000-8000-000000000006","unitIds":["00000000-0000-4000-8000-000000000018"],"expectedVersion":"b1"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"bookingId":"00000000-0000-4000-8000-000000000006","holdId":"00000000-0000-4000-8000-000000000019","showtimeId":"00000000-0000-4000-8000-000000000005","unitIds":["00000000-0000-4000-8000-000000000018"],"expiresAt":"2026-12-20T11:10:00Z","serverTime":"2026-12-20T11:05:00Z","seatVersion":"16","bookingVersion":"b2"}
```

#### BKG-03 — `GET /bookings/{bookingId}/concession-options`

**Headers** Customer or Guest. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `422 VALIDATION_ERROR` for invalid filter values or an invalid date range. `401 AUTH_UNAUTHORIZED` when access to the checkout session has expired.

```http
GET /api/v1/bookings/00000000-0000-4000-8000-000000000006/concession-options?pageSize=20 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Cookie: guest_checkout=<opaque guest session>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"items":[{"id":"00000000-0000-4000-8000-000000000009","name":"Popcorn","description":null,"unitPriceVnd":50000}],"page":1,"pageSize":20,"totalItems":1}
```

#### BKG-04 — `GET /bookings/{bookingId}`

**Headers** Customer or Guest. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `401 AUTH_UNAUTHORIZED` when the session or checkout credential is missing or expired. Pending, expired and cancelled bookings return `200` while read authorization is still valid and omit `bookingCode`.

Confirmed checkout response under #97 R2.

```http
GET /api/v1/bookings/00000000-0000-4000-8000-000000000006 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Cookie: guest_checkout=<opaque guest session>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{
  "id": "00000000-0000-4000-8000-000000000006",
  "status": "confirmed",
  "bookingCode": "CBS-8F4K2M",
  "showtime": {
    "id": "00000000-0000-4000-8000-000000000005",
    "movieId": "00000000-0000-4000-8000-000000000001",
    "cinema": {
      "id": "00000000-0000-4000-8000-000000000002",
      "name": "Riverside"
    },
    "roomName": "Room 1",
    "scheduledStart": "2026-12-20T12:00:00Z",
    "format": "2d",
    "bookable": true,
    "movieTitle": "River"
  },
  "serverTime": "2026-12-20T11:06:00Z",
  "holdExpiresAt": "2026-12-20T11:10:00Z",
  "heldUnitIds": [],
  "seatLabels": [
    "A5"
  ],
  "checkoutLocked": true,
  "contact": {
    "fullName": "An Nguyen",
    "email": "an@example.test",
    "phone": null
  },
  "concessions": [],
  "reviewStatus": "locked",
  "quote": {
    "reviewVersion": "review-3",
    "seats": [
      {
        "unitId": "00000000-0000-4000-8000-000000000008",
        "seatLabels": [
          "A5"
        ],
        "unitPriceVnd": 90000
      }
    ],
    "concessions": [],
    "seatSubtotalVnd": 90000,
    "concessionSubtotalVnd": 0,
    "totalVnd": 90000
  },
  "unavailableComboIds": [],
  "allowedPaymentModes": [
    "simulated"
  ],
  "latestAttempt": {
    "id": "00000000-0000-4000-8000-000000000011",
    "mode": "simulated",
    "status": "succeeded",
    "amountVnd": 90000,
    "amountCollectedVnd": 90000,
    "confirmation": "accepted",
    "compensation": "none"
  },
  "canStartNewAttempt": false,
  "tickets": {
    "available": true,
    "count": 1,
    "emailStatus": "queued"
  },
  "bookingVersion": "b6",
  "compensations": [
    {
      "attemptId": "00000000-0000-4000-8000-000000000021",
      "kind": "reversal",
      "amountVnd": 100000,
      "status": "required",
      "completedAt": null
    }
  ]
}
```

#### BKG-05 — `PATCH /bookings/{bookingId}/checkout`

**Headers** Customer or Guest. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `422 VALIDATION_ERROR` for invalid or missing fields. `409 HOLD_EXPIRED` or `SHOWTIME_CLOSED` when checkout is no longer eligible. `409 CHECKOUT_LOCKED` or `COMBO_UNAVAILABLE` for a locked checkout or archived selection. `409 BOOKING_VERSION_CONFLICT` for a stale booking version.

```http
PATCH /api/v1/bookings/00000000-0000-4000-8000-000000000006/checkout HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Cookie: guest_checkout=<opaque guest session>
Origin: https://cinema.example.test

{"concessions":[],"contact":{"fullName":"An Nguyen","email":"an@example.test","phone":null},"expectedVersion":"b2"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{
  "id": "00000000-0000-4000-8000-000000000006",
  "status": "pending",
  "showtime": {
    "id": "00000000-0000-4000-8000-000000000005",
    "movieId": "00000000-0000-4000-8000-000000000001",
    "cinema": {
      "id": "00000000-0000-4000-8000-000000000002",
      "name": "Riverside"
    },
    "roomName": "Room 1",
    "scheduledStart": "2026-12-20T12:00:00Z",
    "format": "2d",
    "bookable": true,
    "movieTitle": "River"
  },
  "serverTime": "2026-12-20T11:05:00Z",
  "holdExpiresAt": "2026-12-20T11:10:00Z",
  "heldUnitIds": [
    "00000000-0000-4000-8000-000000000008"
  ],
  "seatLabels": [
    "A5"
  ],
  "checkoutLocked": false,
  "contact": {
    "fullName": "An Nguyen",
    "email": "an@example.test",
    "phone": null
  },
  "concessions": [],
  "reviewStatus": "ready",
  "quote": {
    "reviewVersion": "review-3",
    "seats": [
      {
        "unitId": "00000000-0000-4000-8000-000000000008",
        "seatLabels": [
          "A5"
        ],
        "unitPriceVnd": 90000
      }
    ],
    "concessions": [],
    "seatSubtotalVnd": 90000,
    "concessionSubtotalVnd": 0,
    "totalVnd": 90000
  },
  "unavailableComboIds": [],
  "allowedPaymentModes": [
    "simulated"
  ],
  "latestAttempt": null,
  "canStartNewAttempt": false,
  "tickets": {
    "available": false,
    "count": 0,
    "emailStatus": "not_queued"
  },
  "bookingVersion": "b3",
  "compensations": []
}
```

#### BKG-06 — `POST /bookings/{bookingId}/checkout-confirmation`

**Headers** Customer or Guest + key. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `409 HOLD_EXPIRED` or `SHOWTIME_CLOSED` when checkout is no longer eligible. `422 VALIDATION_ERROR` for invalid or incomplete contact. `409 QUOTE_CHANGED`, `PRICE_TABLE_UNAVAILABLE`, `PRICE_TABLE_CONFLICT` or `COMBO_UNAVAILABLE` when the quote cannot be locked. `409 IDEMPOTENCY_CONFLICT` for a changed replay. `409 BOOKING_VERSION_CONFLICT` for a stale booking version.

```http
POST /api/v1/bookings/00000000-0000-4000-8000-000000000006/checkout-confirmation HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Cookie: guest_checkout=<opaque guest session>
Origin: https://cinema.example.test
Idempotency-Key: demo-intent-bkg-06-1

{"reviewVersion":"review-3","expectedVersion":"b3"}

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{
  "id": "00000000-0000-4000-8000-000000000006",
  "status": "pending",
  "showtime": {
    "id": "00000000-0000-4000-8000-000000000005",
    "movieId": "00000000-0000-4000-8000-000000000001",
    "cinema": {
      "id": "00000000-0000-4000-8000-000000000002",
      "name": "Riverside"
    },
    "roomName": "Room 1",
    "scheduledStart": "2026-12-20T12:00:00Z",
    "format": "2d",
    "bookable": true,
    "movieTitle": "River"
  },
  "serverTime": "2026-12-20T11:05:00Z",
  "holdExpiresAt": "2026-12-20T11:10:00Z",
  "heldUnitIds": [
    "00000000-0000-4000-8000-000000000008"
  ],
  "seatLabels": [
    "A5"
  ],
  "checkoutLocked": true,
  "contact": {
    "fullName": "An Nguyen",
    "email": "an@example.test",
    "phone": null
  },
  "concessions": [],
  "reviewStatus": "locked",
  "quote": {
    "reviewVersion": "review-3",
    "seats": [
      {
        "unitId": "00000000-0000-4000-8000-000000000008",
        "seatLabels": [
          "A5"
        ],
        "unitPriceVnd": 90000
      }
    ],
    "concessions": [],
    "seatSubtotalVnd": 90000,
    "concessionSubtotalVnd": 0,
    "totalVnd": 90000
  },
  "unavailableComboIds": [],
  "allowedPaymentModes": [
    "simulated"
  ],
  "latestAttempt": null,
  "canStartNewAttempt": true,
  "tickets": {
    "available": false,
    "count": 0,
    "emailStatus": "not_queued"
  },
  "bookingVersion": "b4",
  "compensations": []
}
```

#### BKG-07 — `POST /bookings/{bookingId}/payment-attempts`

**Headers** Customer or Guest + key. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `409 HOLD_EXPIRED` or `SHOWTIME_CLOSED` when checkout is no longer eligible. `422 VALIDATION_ERROR` for an invalid mode. `409 CONFLICT` for an unlocked booking. `409 PAYMENT_IN_PROGRESS` or `PAYMENT_MODE_UNAVAILABLE` when another attempt is unresolved or the selected mode is unavailable. `429 RATE_LIMIT_EXCEEDED` for attempt requests. `409 IDEMPOTENCY_CONFLICT` for a changed replay.

```http
POST /api/v1/bookings/00000000-0000-4000-8000-000000000006/payment-attempts HTTP/1.1
Host: cinema.example.test
Accept: application/json
Content-Type: application/json
Cookie: guest_checkout=<opaque guest session>
Origin: https://cinema.example.test
Idempotency-Key: demo-intent-bkg-07-1

{"mode":"simulated"}

HTTP/1.1 202 Accepted
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000011","mode":"simulated","status":"pending","amountVnd":90000,"amountCollectedVnd":null,"confirmation":"pending","compensation":"none","bookingId":"00000000-0000-4000-8000-000000000006","expiresAt":"2026-12-20T11:10:00Z","redirectUrl":null,"canStartNewAttempt":false}
```

#### BKG-08 — `GET /bookings/{bookingId}/payment-attempts/{attemptId}`

**Headers** Customer or Guest. **Applicable errors** `404 RESOURCE_NOT_FOUND` when a record is missing or outside the authorized scope. `401 AUTH_UNAUTHORIZED` when the session or checkout grant has expired. Retryable upstream uncertainty returns the last verified state rather than authorizing a new attempt.

```http
GET /api/v1/bookings/00000000-0000-4000-8000-000000000006/payment-attempts/00000000-0000-4000-8000-000000000011 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Cookie: guest_checkout=<opaque guest session>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"id":"00000000-0000-4000-8000-000000000011","mode":"simulated","status":"succeeded","amountVnd":90000,"amountCollectedVnd":90000,"confirmation":"accepted","compensation":"none","bookingId":"00000000-0000-4000-8000-000000000006","expiresAt":"2026-12-20T11:10:00Z","redirectUrl":null,"canStartNewAttempt":false}
```

### 11.6 Private service operations

#### S2S-01 — `POST /internal/payment-attempts`

**Headers** Service. **Applicable errors** `422 VALIDATION_ERROR` for invalid or missing fields. `409 CONFLICT` when an operation ID is already bound to a different payload or attempt association.

```http
POST /api/v1/internal/payment-attempts HTTP/1.1
Host: payment.internal.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <signed service JWT>
X-API-Key: <service API key>
X-Request-Id: demo-s2s-01

{"operationId":"00000000-0000-4000-8000-000000000012","bookingId":"00000000-0000-4000-8000-000000000006","amountVnd":90000,"mode":"simulated","expiresAt":"2026-12-20T11:10:00Z"}

HTTP/1.1 202 Accepted
Content-Type: application/json
Cache-Control: no-store

{"bookingId":"00000000-0000-4000-8000-000000000006","mode":"simulated","status":"pending","amountVnd":90000,"expiresAt":"2026-12-20T11:10:00Z","redirectUrl":null,"evidenceSource":null,"paymentId":"00000000-0000-4000-8000-000000000020","operationId":"00000000-0000-4000-8000-000000000012","amountCollectedVnd":null}
```

#### S2S-02 — `GET /internal/payment-attempts/by-operation/{operationId}`

**Headers** Service. **Applicable errors** `404 RESOURCE_NOT_FOUND` for an unknown or inaccessible attempt.

```http
GET /api/v1/internal/payment-attempts/by-operation/00000000-0000-4000-8000-000000000012 HTTP/1.1
Host: payment.internal.example.test
Accept: application/json
Authorization: Bearer <signed service JWT>
X-API-Key: <service API key>
X-Request-Id: demo-s2s-02

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"bookingId":"00000000-0000-4000-8000-000000000006","mode":"simulated","status":"pending","amountVnd":90000,"expiresAt":"2026-12-20T11:10:00Z","redirectUrl":null,"evidenceSource":null,"paymentId":"00000000-0000-4000-8000-000000000020","operationId":"00000000-0000-4000-8000-000000000012","amountCollectedVnd":null}
```

#### S2S-03 — `POST /internal/payment-compensations`

**Headers** Service. **Applicable errors** `404 RESOURCE_NOT_FOUND` for a missing charge. `422 VALIDATION_ERROR` for invalid parameters. `409 CONFLICT` for inconsistent verified evidence, an invalid association or a changed operation payload.

```http
POST /api/v1/internal/payment-compensations HTTP/1.1
Host: payment.internal.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <signed service JWT>
X-API-Key: <service API key>
X-Request-Id: demo-s2s-03

{"operationId":"00000000-0000-4000-8000-000000000013","bookingId":"00000000-0000-4000-8000-000000000006","kind":"reversal","reason":"late_payment","amountVnd":90000,"paymentId":"00000000-0000-4000-8000-000000000020"}

HTTP/1.1 202 Accepted
Content-Type: application/json
Cache-Control: no-store

{"operationId":"00000000-0000-4000-8000-000000000013","bookingId":"00000000-0000-4000-8000-000000000006","kind":"reversal","reason":"late_payment","amountVnd":90000,"status":"required","completedAt":null,"paymentId":"00000000-0000-4000-8000-000000000020"}
```

#### S2S-04 — `GET /internal/payment-compensations/{operationId}`

**Headers** Service. **Applicable errors** `404 RESOURCE_NOT_FOUND` for an unknown or inaccessible compensation operation.

```http
GET /api/v1/internal/payment-compensations/00000000-0000-4000-8000-000000000013 HTTP/1.1
Host: payment.internal.example.test
Accept: application/json
Authorization: Bearer <signed service JWT>
X-API-Key: <service API key>
X-Request-Id: demo-s2s-04

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"operationId":"00000000-0000-4000-8000-000000000013","bookingId":"00000000-0000-4000-8000-000000000006","kind":"reversal","reason":"late_payment","amountVnd":90000,"status":"completed","completedAt":"2026-12-20T13:00:00Z","paymentId":"00000000-0000-4000-8000-000000000020"}
```

#### S2S-05 — `POST /internal/payment-events`

**Headers** Signed payment event. **Applicable errors** `401 AUTH_UNAUTHORIZED` for invalid credentials, timestamp or HMAC. `422 VALIDATION_ERROR` for invalid event fields. `409 CONFLICT` for a changed digest under an existing event ID. `409 CONFLICT` for inconsistent association or contradictory evidence.

For the exact UTF-8 request body below use the ASCII test key `cinema-fixture-only` and the displayed timestamp as the test clock. The resulting signature is shown in the header.

```http
POST /api/v1/internal/payment-events HTTP/1.1
Host: core.internal.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <signed service JWT>
X-API-Key: <service API key>
X-Request-Id: demo-s2s-05
X-Event-Id: 00000000-0000-4000-8000-000000000014
X-Timestamp: 1797764700
X-Signature: sha256=229e7e0652cdfa7c77216e681b01c20b3a7acd861262a6703e936b675f9ad4ef

{"type":"payment_attempt_result","eventId":"00000000-0000-4000-8000-000000000014","occurredAt":"2026-12-20T11:05:00Z","bookingId":"00000000-0000-4000-8000-000000000006","outcome":"succeeded","amountCollectedVnd":90000,"evidenceSource":"simulated","paymentId":"00000000-0000-4000-8000-000000000020","operationId":"00000000-0000-4000-8000-000000000012"}

HTTP/1.1 204 No Content
Cache-Control: no-store
```

#### S2S-06 — `POST /internal/notifications/jobs`

**Headers** Service. **Applicable errors** `422 VALIDATION_ERROR` for schema, proof URL or send-deadline validation. `409 CONFLICT` for a delivery ID already bound to a different digest.

```http
POST /api/v1/internal/notifications/jobs HTTP/1.1
Host: notification.internal.example.test
Accept: application/json
Content-Type: application/json
Authorization: Bearer <signed service JWT>
X-API-Key: <service API key>
X-Request-Id: demo-s2s-06

{"deliveryId":"00000000-0000-4000-8000-000000000015","templateType":"ticket_e_tickets","recipientEmail":"an@example.test","sendBefore":"2026-12-20T12:00:00Z","data":{"bookingId":"00000000-0000-4000-8000-000000000006","bookingCode":"DEMO-MAIL-CODE","movieTitle":"River","cinemaName":"Riverside","roomName":"Room 1","scheduledStart":"2026-12-20T12:00:00Z","tickets":[{"ticketId":"00000000-0000-4000-8000-000000000016","seatLabels":["A5"],"qrPayload":"<issued ticket QR>"}]}}

HTTP/1.1 202 Accepted
Content-Type: application/json
Cache-Control: no-store

{
  "deliveryId": "00000000-0000-4000-8000-000000000015",
  "status": "queued"
}
```

Example `password_reset` and `credential_change_notice` (`password_changed` / `password_reset`) payloads use the same `S2S-06` headers and `202` acknowledgement:

```json
{"deliveryId":"00000000-0000-4000-8000-000000000021","templateType":"password_reset","recipientEmail":"an@example.test","userId":"00000000-0000-4000-8000-000000000001","sendBefore":"2026-12-20T11:30:00Z","data":{"fullName":"An Nguyen","resetUrl":"https://cinema.example.test/reset-password#token=<one-time-proof>","expiresInMinutes":30}}
```

```json
{"deliveryId":"00000000-0000-4000-8000-000000000022","templateType":"credential_change_notice","recipientEmail":"an@example.test","userId":"00000000-0000-4000-8000-000000000001","sendBefore":"2026-12-21T11:00:00Z","data":{"change":"password_changed","changedAt":"2026-12-20T11:00:00Z"}}
```

#### S2S-07 — `GET /internal/notifications/jobs/{deliveryId}`

**Headers** Service. **Applicable errors** `404 RESOURCE_NOT_FOUND` for an unknown delivery or one outside the caller's job scope.

```http
GET /api/v1/internal/notifications/jobs/00000000-0000-4000-8000-000000000015 HTTP/1.1
Host: notification.internal.example.test
Accept: application/json
Authorization: Bearer <signed service JWT>
X-API-Key: <service API key>
X-Request-Id: demo-s2s-07

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"deliveryId":"00000000-0000-4000-8000-000000000015","status":"sent","sentAt":"2026-12-20T11:06:00Z"}
```

### 11.7 VNPAY IPN

#### GATEWAY-01 — `GET /gateways/vnpay/ipn`

**Headers** Provider-signed query. **Applicable errors** Provider acknowledgement codes are `01` for unknown order, `02` for an already processed transaction, `04` for amount mismatch, `97` for invalid checksum and `99` for recoverable processing failure. The result code in the merchant acknowledgement is independent of the gateway's payment outcome.

```http
GET /api/v1/gateways/vnpay/ipn?vnp_Amount=9000000&vnp_ResponseCode=00&vnp_TmnCode=DEMO0000&vnp_TransactionNo=12345678&vnp_TransactionStatus=00&vnp_TxnRef=DEMOATTEMPT001&vnp_SecureHash=<fixture-signature> HTTP/1.1
Host: payment.example.test
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json

{"RspCode":"00","Message":"Confirm Success"}
```

Compute the signature placeholder with configured Sandbox test credentials.
See the provider's [IPN acknowledgement examples](https://sandbox.vnpayment.vn/apis/docs/chuyen-doi-thuat-toan/changeTypeHash.html).

### 11.8 Public seat WebSocket

Connect to `wss://core.example.test/ws` from the configured SPA Origin. This
feed belongs to Core (`SCR-BKG-01`, `UC-10`, `FR-04`, `BR-02`, `AD-05`).
Reject an untrusted Origin during the upgrade with `403`. Reject invalid
messages or subscriptions to a private or missing showtime without returning
its layout or state. On disconnect, stale connection or a sequence gap, the
SPA fetches `BKG-01` and resumes from the returned version.

Client subscribes after opening the connection.

```json
{"type":"subscribe","showtimeId":"00000000-0000-4000-8000-000000000005"}
```

Core acknowledges before the SPA reads version 14 and applies buffered changes.

```json
{"type":"subscribed","showtimeId":"00000000-0000-4000-8000-000000000005"}
```

After version 15 commits, Core emits the availability change.

```json
{"type":"seatAvailabilityChanged","showtimeId":"00000000-0000-4000-8000-000000000005","seatVersion":"15","changes":[{"unitId":"00000000-0000-4000-8000-000000000008","status":"held"}]}
```

### 11.9 Booking lookup, ticket detail and cancellation examples (#44)

These examples follow the approved contracts in §6.6. JSON proof, grant and QR strings
are illustrative test values.

#### BKG-09 — `POST /booking-lookup`

```json
{"bookingCode":"18dfb28ec45e4be091e19e649b871bb1"}
```

`200` returns the public projection.

```json
{"movieTitle":"River","cinemaName":"Riverside","scheduledStart":"2026-12-26T12:00:00Z","status":"confirmed"}
```

An unknown code returns `404 RESOURCE_NOT_FOUND`. A malformed code returns
`422 VALIDATION_ERROR`.

#### BKG-10 — `POST /booking-lookup/challenges`

Send the same `BookingCodeInput` as `BKG-09`. `202` after durable acceptance.

```json
{"challengeId":"00000000-0000-4000-8000-000000000021","expiresAt":"2026-12-26T10:10:00Z","resendAvailableAt":"2026-12-26T10:01:00Z"}
```

Example internal `S2S-06` envelope for that issuance.

```json
{"deliveryId":"00000000-0000-4000-8000-000000000022","templateType":"booking_lookup_otp","recipientEmail":"an@example.test","sendBefore":"2026-12-26T10:10:00Z","data":{"challengeId":"00000000-0000-4000-8000-000000000021","otp":"012345"}}
```

A resend during cooldown returns `429 RATE_LIMIT_EXCEEDED` with
`Retry-After`. A replacement accepted after cooldown revokes the unused OTP.

#### BKG-11 — `POST /booking-lookup/challenges/verify`

```json
{"challengeId":"00000000-0000-4000-8000-000000000021","otp":"012345"}
```

`200` after successful single-use verification at 10:02 UTC.

```json
{"bookingId":"00000000-0000-4000-8000-000000000006","bookingAccessToken":"<booking access grant>","expiresAt":"2026-12-26T10:12:00Z"}
```

Invalid, expired, replaced and reused proof share the safe
`422 VALIDATION_ERROR` response. An exhausted attempt budget returns
`429 RATE_LIMIT_EXCEEDED`.

#### BKG-12 — `GET /bookings/{bookingId}/detail`

Use the owner bearer, `X-Booking-Access`, or a live checkout grant matching
the confirmed Guest path booking. `200` example for a confirmed Couple booking.

```json
{"bookingId":"00000000-0000-4000-8000-000000000006","bookingCode":"18dfb28ec45e4be091e19e649b871bb1","status":"confirmed","movieTitle":"River","cinemaName":"Riverside","roomName":"Room 1","scheduledStart":"2026-12-26T12:00:00Z","format":"2d","durationMinutes":131,"maskedName":"N*** V***","maskedEmail":"a***@example.test","seats":[{"seatLabels":["C5","C6"],"seatType":"couple","amountVnd":200000}],"concessions":[{"name":"Popcorn combo","quantity":1,"unitPriceVnd":65000}],"totalVnd":265000,"tickets":[{"ticketId":"00000000-0000-4000-8000-000000000016","seatLabels":["C5","C6"],"seatType":"couple","status":"valid","qrPayload":"<issued ticket QR>"}],"emailStatus":"submitted","cancellation":{"eligible":true,"reason":null},"refundStatus":"none"}
```

Wrong-booking or expired proof returns `404 RESOURCE_NOT_FOUND`. A
cancelled booking can still return authorized detail, with cancelled tickets
and no `qrPayload`. The same booking after whole cancellation, while the
265000 VND refund is outstanding:

```json
{"bookingId":"00000000-0000-4000-8000-000000000006","bookingCode":"18dfb28ec45e4be091e19e649b871bb1","status":"cancelled","movieTitle":"River","cinemaName":"Riverside","roomName":"Room 1","scheduledStart":"2026-12-26T12:00:00Z","format":"2d","durationMinutes":131,"maskedName":"N*** V***","maskedEmail":"a***@example.test","seats":[{"seatLabels":["C5","C6"],"seatType":"couple","amountVnd":200000}],"concessions":[{"name":"Popcorn combo","quantity":1,"unitPriceVnd":65000}],"totalVnd":265000,"tickets":[{"ticketId":"00000000-0000-4000-8000-000000000016","seatLabels":["C5","C6"],"seatType":"couple","status":"cancelled"}],"emailStatus":"submitted","cancellation":{"eligible":false,"reason":"BOOKING_NOT_CONFIRMED"},"refundStatus":"required"}
```

#### BKG-13 — `POST /bookings/{bookingId}/cancel`

Use the owner bearer or `X-Booking-Access` and `Idempotency-Key`.

```json
{"confirm":true}
```

`200` when cancellation commits.

```json
{"bookingId":"00000000-0000-4000-8000-000000000006","status":"cancelled","cancelledAt":"2026-12-26T10:04:00Z","refundStatus":"required"}
```

An authorized replay after verified refund returns the same booking and
cancellation time with `refundStatus: completed`. A changed request under
the same key returns `409 IDEMPOTENCY_CONFLICT`. If check-in wins the race,
return `409 CONFLICT` and leave the booking, seats and refund unchanged.
If the time reaches the scheduled start or sales close, return
`409 SHOWTIME_CLOSED`.

### 11.10 Operational booking management examples (#46)

#### OPS-07 — Search bookings

```http
POST /api/v1/operations/bookings/search HTTP/1.1
Authorization: Bearer <access-token>
Content-Type: application/json

{"status":"confirmed","page":1,"pageSize":20}
```

`200 OK` with `Cache-Control: no-store` and
`{"items":[],"page":1,"pageSize":20,"totalItems":0}` if no authorized rows match.
A Manager sending `cinemaClusterId` receives `403 AUTH_FORBIDDEN`.
A noninteger page or an unknown field gives `422 VALIDATION_ERROR`.

#### OPS-08 — Read booking detail

```http
GET /api/v1/operations/bookings/00000000-0000-4000-8000-000000000006 HTTP/1.1
Authorization: Bearer <access-token>
```

`200 OK` with `Cache-Control: no-store` and an `OpsBookingDetail`. For an eligible Admin its `cancellation` is `{"eligible":true,"reason":null}`. A Manager receives the detail without `cancellation` or receives `404 RESOURCE_NOT_FOUND` if outside the assigned cluster.

#### OPS-09 — Cancel an operational booking

```http
POST /api/v1/operations/bookings/00000000-0000-4000-8000-000000000006/cancel HTTP/1.1
Authorization: Bearer <access-token>
Content-Type: application/json
Idempotency-Key: 00000000-0000-4000-8000-000000000032

{"reason":"Khách yêu cầu hủy"}
```

`200 OK` with `Cache-Control: no-store` after the cancellation commits.

```json
{"bookingId":"00000000-0000-4000-8000-000000000006","status":"cancelled","cancelledAt":"2026-12-20T11:30:00Z","refundStatus":"required"}
```

An authorized replay returns `completed` once Core has verified completion. A blank reason gives `422 VALIDATION_ERROR`. A showtime at its start gives `409 SHOWTIME_CLOSED`. A checked-in ticket gives `409 CONFLICT`.

### 11.11 Audience list and QR check-in examples (#45)

#### OPS-10 — List showtime audience tickets

```http
GET /api/v1/operations/showtimes/00000000-0000-4000-8000-000000000021/audience?page=1&pageSize=20&status=valid HTTP/1.1
Authorization: Bearer <access-token>
```

`200 OK` with `Cache-Control: no-store`:

```json
{
  "items": [
    {
      "ticketId": "00000000-0000-4000-8000-000000000051",
      "bookingId": "00000000-0000-4000-8000-000000000006",
      "seatLabels": ["E05", "E06"],
      "seatType": "couple",
      "status": "valid",
      "maskedName": "N*** A***",
      "maskedEmail": "n***@example.com",
      "issuedAt": "2026-12-20T09:00:00Z",
      "checkedInAt": null,
      "checkedInBy": null
    }
  ],
  "page": 1,
  "pageSize": 20,
  "totalItems": 1
}
```

An `Admin` or `Customer` caller receives `403 AUTH_FORBIDDEN`. A showtime outside the caller's assigned cluster returns `404 RESOURCE_NOT_FOUND`. Unsupported filter values return `422 VALIDATION_ERROR`.

#### OPS-11 — Admit a ticket by QR payload

```http
POST /api/v1/operations/showtimes/00000000-0000-4000-8000-000000000021/check-in HTTP/1.1
Authorization: Bearer <access-token>
Content-Type: application/json
Idempotency-Key: 00000000-0000-4000-8000-000000000041

{"qrPayload":"tkt_demoOpaqueToken123"}
```

`200 OK` with `Cache-Control: no-store`:

```json
{
  "ticketId": "00000000-0000-4000-8000-000000000051",
  "bookingId": "00000000-0000-4000-8000-000000000006",
  "showtimeId": "00000000-0000-4000-8000-000000000021",
  "seatLabels": ["E05", "E06"],
  "seatType": "couple",
  "status": "checked_in",
  "checkedInAt": "2026-12-20T11:45:00Z",
  "checkedInBy": {
    "id": "00000000-0000-4000-8000-000000000012",
    "fullName": "Nhân viên Quầy 1"
  },
  "replayed": false
}
```

Replaying the same `Idempotency-Key` and `qrPayload` after an uncertain response returns `200 OK` with `"replayed": true`. Reusing that key with a different `qrPayload` returns `409 IDEMPOTENCY_CONFLICT`. Scanning an already-admitted ticket with a new key returns `409 TICKET_ALREADY_CHECKED_IN` with `ErrorEnvelope.details` (`checkedInAt`, `checkedInBy`, `seatLabels`). An unknown QR returns `422 TICKET_INVALID`; a ticket from another showtime returns `409 TICKET_WRONG_SHOWTIME`; a cancelled ticket returns `409 TICKET_CANCELLED`; a closed or past-cutoff showtime returns `409 SHOWTIME_CLOSED`.

### 11.12 Business reports and statistics examples (#47)

#### OPS-12 — `GET /operations/reports`

**Headers** Manager or Admin (`Authorization: Bearer <access-token>`). **Applicable errors** `401` on invalid/revoked session, `403 AUTH_FORBIDDEN` for Customer or Staff, `404 RESOURCE_NOT_FOUND` when a Manager requests a `cinemaId` outside their assigned cluster, `422 VALIDATION_ERROR` for missing/malformed dates, `dateTo < dateFrom`, unknown query keys, or `pageSize > 100`.

```http
GET /api/v1/operations/reports?dateFrom=2026-12-01&dateTo=2026-12-20&groupBy=movie&page=1&pageSize=20 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <manager access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"filters":{"dateFrom":"2026-12-01","dateTo":"2026-12-20","timezone":"Asia/Ho_Chi_Minh","movieId":null,"cinemaId":"11111111-1111-4111-8111-111111111111","groupBy":"movie"},"scope":{"role":"manager","isSystemWide":false,"cinema":{"id":"11111111-1111-4111-8111-111111111111","name":"Cinema Quận 1","status":"active"}},"totals":{"showtimeCount":2,"grossRevenueVnd":300000,"completedRefundsVnd":100000,"pendingRefundsVnd":0,"netRevenueVnd":200000,"netTicketsSold":1,"bookedPhysicalSeats":2,"sellablePhysicalSeats":30,"occupancyPercent":6.67},"breakdown":{"items":[{"key":"cccc1111-1111-4111-8111-111111111111","label":"Dòng Sông Ký Ức","date":null,"movie":{"id":"cccc1111-1111-4111-8111-111111111111","title":"Dòng Sông Ký Ức","status":"active"},"cinema":null,"showtimeCount":2,"grossRevenueVnd":300000,"completedRefundsVnd":100000,"pendingRefundsVnd":0,"netRevenueVnd":200000,"netTicketsSold":1,"bookedPhysicalSeats":2,"sellablePhysicalSeats":30,"occupancyPercent":6.67}],"page":1,"pageSize":20,"totalItems":1}}
```

When no qualifying showtimes match (`sellablePhysicalSeats: 0`), `totals.occupancyPercent` is `null` and `breakdown.items` is `[]`.

#### OPS-13 — `GET /operations/reports/options`

**Headers** Manager or Admin (`Authorization: Bearer <access-token>`). **Scope & Pagination (`PERF-01`)** Both `cinemas` and `movies` are paginated with `page` (default `1`) and `pageSize` (default `20`, max `100`) and separate `totalItems`. Manager receives only their assigned cinema cluster in `cinemas` (`totalItems: 1`, empty on `page > 1`) and only movies with at least one qualifying (`on_sale`, `started`, `completed`) showtime in that cluster (retaining archived historical records per `BR-106`); Admin receives all clusters and all catalog movies (or cluster-scoped movies when `cinemaId` is supplied). **Applicable errors** `401`, `403 AUTH_FORBIDDEN` for Customer or Staff, `404 RESOURCE_NOT_FOUND` for Manager requesting a foreign `cinemaId` or Admin requesting a nonexistent `cinemaId`, `422 VALIDATION_ERROR` for invalid query parameters or pagination bounds.

```http
GET /api/v1/operations/reports/options?page=1&pageSize=20 HTTP/1.1
Host: cinema.example.test
Accept: application/json
Authorization: Bearer <manager access token>

HTTP/1.1 200 OK
Content-Type: application/json
Cache-Control: no-store

{"scope":{"role":"manager","isSystemWide":false,"cinema":{"id":"11111111-1111-4111-8111-111111111111","name":"Cinema Quận 1","status":"active"}},"cinemas":{"items":[{"id":"11111111-1111-4111-8111-111111111111","name":"Cinema Quận 1","status":"active"}],"page":1,"pageSize":20,"totalItems":1},"movies":{"items":[{"id":"cccc1111-1111-4111-8111-111111111111","title":"Dòng Sông Ký Ức","status":"active"}],"page":1,"pageSize":20,"totalItems":1}}
```
