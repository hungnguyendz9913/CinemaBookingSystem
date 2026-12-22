## Context

Use doc/api-design.md §§2, 4.2 and 6, doc/database-design.md §2.5 and doc/state-models.md G-02/03/05. Core owns the booking and concessions under doc/system-architecture.md §§1.1 and 11. The React Data Router uses `CheckoutShell` composed over `PublicShell`, with route `loader`, `action`, and `shouldRevalidate` hooks per §7.3 and doc/sitemap.md.

## Goals / Non-Goals

Implement the UC-11 review and confirmation boundary. Do not extend holds, write Customer profiles or start payments.

## Decisions

- Authorize the Customer or Guest grant before reading any replay. Scope each successful confirmation to one immutable booking. Retain the locked response, limit key replay to 24 hours and refresh eligibility for ordinary reads.
- Use PostgreSQL repeatable-read transactions for views. Serialize edits with the same showtime row used by #40. During writes take shared locks on the three configuration tables so an inserted higher-priority price cannot race the #34 resolver.
- Hash the booking version, normalized review inputs and server-calculated quote. Check both versions before locking. Persist seats, concession lines, totals and replay in one transaction. Guard the last booking update using database time.
- Keep protected queries short lived. Refresh after uncertain delivery. Require an explicit review after contact changes.

## Risks / Trade-offs

Configuration edits can wait for active checkout writes. The confirmation table contains private booking data and is Core-only. Its result supplies the immutable quote. Payment attempts and ticket summaries require follow-up integration with the corresponding owners.

## Migration Plan

Apply 202612210001 after the hold and pricing migrations. Reuse the pricing seed. Roll back checkout before either parent. A populated checkout blocks destructive rollback.

## Verification

Follow §9.4 and §10.3. Use Vitest for validation and #34 price calculations, PostgreSQL and Supertest for authorization, collisions and rollback, RTL for routing and Playwright for Guest checkout through reload. Compare both frames independently when Figma is accessible.

## Review recovery and contract interpretation

`CheckoutShell` composes `PublicShell`, enforces the Guest/Customer role guard (`AUTH-09`/`AUTH-10`), renders the four-step checkout progress indicator across Desktop (1280px), Tablet (768px), and Mobile (360px), and mounts the actor-scoped `BookingProvider` (`Context` + `useReducer`). A narrow router bridge connects React Router Data Router `checkoutLoader` and `checkoutAction` hooks to the live `AuthSessionProvider` and `QueryClient` without leaking private state across actors. `checkoutShouldRevalidate` disables blind automatic GET revalidation after fetcher mutations so `429` cooldowns and explicit `COMMON-13` reconciliation remain controlled.

Seats, concession quantities and unsaved contact are drafts tracked independently of server snapshots (`serverCounts`, `serverContact`, `dirtyCounts`, `dirtyContact`, `conflict`). When another tab or session advances `bookingVersion` while local edits are dirty, `SYNC_SERVER` updates server state, flags `conflict`, and preserves the user's unsaved inputs until they save, explicitly discard (`DISCARD_DRAFT`), or the booking locks (`checkoutLocked: true` makes the draft read-only).

Offline reads fail fast into an explicit `COMMON-05` offline state rather than pausing indefinitely on a loading indicator. Background refresh failures retain the previously loaded booking summary marked stale while disabling writes until revalidated, whereas `401`/`404` clears private state and routes to `/booking-lookup`, and `403` (`AUTH-09`/`AUTH-10`) clears private state and renders `SystemFeedbackPage` consistently across GET, PATCH, and POST. Offline writes are rejected synchronously in both the UI and `checkoutAction` without queuing background mutations that could execute after navigation or reconnect.

Multi-page concession catalog fetches (`loadConcessionOptions`) detect pagination drift, perform a bounded retry, deduplicate options by `id`, and preserve unseen stored combos while flagging an incomplete catalog; `previewConcessions` also deduplicates by `id` and returns `null` if duplicate IDs report conflicting prices. Core owns all payable amounts.

A previously accepted selection can become unpriceable after an administrative price change. BKG-04 returns the authorized selection and bookingVersion with pricing_unavailable and a null quote so the owner can remove it after reload. BKG-05 and BKG-06 reject overflowing amounts with 422. This interpretation of api-design.md §2 and CHECKOUT-04 needs contract review because the general overflow rule does not distinguish reads from writes.

On uncertain confirmation, read current state before another decision and retain the key for the same pending intent. Replay can return the original response per API §2.1. The payment owner must recheck eligibility at attempt creation. Payment projections, tickets and compensation remain outside this change.
