## Context

Core has the authentication and cinema-scope middleware from #20, and the SPA has the operational shell and guards. #36 adds the showtime routes defined in `doc/api-design.md` §5.4. The catalog tables and booking handlers are integration points with #32, #33 and #30.

## Goals / Non-Goals

**Goals:** Ship OPS-01 through OPS-06 and SCR-OPS-01 through SCR-OPS-03. Protect schedule, layout and lifecycle consistency under concurrent requests. Keep relevant contracts, OpenAPI descriptions and tests in sync.

**Non-goals:** Public discovery, checkout, audience lists and QR check-in, and operational reports.

## Decisions

- Use the Express route/controller/service/repository structure and shared authorization, validation and error handling from Core (`system-architecture.md` §§7.1, 9.4, AD-07). Apply role checks before writes and scope queries and mutations to the server-assigned cluster for Staff and Managers. A room move checks both the current and destination rooms. Keep the browser on Core endpoints (AD-01).
- Use Core-owned PostgreSQL transactions and the catalog/showtime lock ordering in `system-architecture.md` §4.3 (AD-02/03). Under `database-design.md` DB-REV-02, the showtime stores the pinned seat-map version and the database enforces room overlap using a half-open range exclusion constraint. Convert an exclusion violation to `SHOWTIME_OVERLAP`. Preserve existing stored intervals when a catalog duration is edited. Coordinate catalog migration ordering and test fixture ownership with #32 and #33.
- Make schedule details and mutations share the same eligibility logic. Status, active references, live holds, confirmed bookings and seat history inform allowed edits and actions. Recheck those guards inside the transaction after locking. Evaluate time with the Core database clock. Store idempotency results as defined in API design §2.1 and OPS-06. Coordinate atomic start/booking expiry and seat invalidation with #30 under BR-72/80 and AD-05. Use the published seat-availability contract for snapshot refresh and preserve historical records.
- Use the existing React operations shell, shared query/auth patterns and reusable components. Implement the routes from `sitemap.md` §4 with layouts and states from SCR-OPS-01–03, UF-08/09, `ui-states.md` §11 and the three Figma nodes referenced in #36. Keep local dates consistent with the API contract and preserve list filters and safe form input. Render actions from Core detail responses and refetch on stale state.

## Verification

Follow `requirement.md` §§5–7 and `system-architecture.md` §10.3. Use Vitest for interval, layout and lifecycle boundaries with at least eight unit cases per module. Exercise all six endpoints with Vitest, Supertest and isolated Core PostgreSQL, including concurrent overlaps, invalid input, scoped permissions, protected history and idempotent transitions. Stub peers where relevant. Use React Testing Library for list, form, detail and failure states. Use Compose Playwright for Manager scheduling/lifecycle and Staff read-only journeys. Verify generated OpenAPI and the required CI checks.

## Risks / Trade-offs

- API Design §5.4 governs the command timing and interval duration. State Models §8 and Business Processes §7 document the same decision.
- #36 supplies the shared booking, seat reservation, showtime seat and seat selection tables for #30 to reuse. The pricing migration adds the price-table foreign key after the pricing table exists. Verify the combined migrations before completion.
