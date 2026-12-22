## Context

T-032-04 implements the first two steps of doc/use-cases.md UC-16 (BP-01, UF-08). Follow doc/actor-analysis.md Admin permissions, doc/domain-model.md Cinema Cluster and Screening Room, doc/sitemap.md and doc/screen-specification.md SCR-ADM-01–04. The four supplied 1280 px images establish the desktop layout. doc/ui-prototype.md Batch 5, doc/wireframes.md §3.5 and doc/ui-traceability.md FR-11 identify the tablet variants and DEC-06 visual updates.

## Goals / Non-Goals

**Goals** — Admin can find and maintain venues, understand scheduling restrictions and reach a saved room's layout. Preserve navigation context and recover safely from rejected or uncertain writes.

**Non-goals** — Seat editing and publication, schedule changes, permanent deletion, new count endpoints and changes to Core persistence or authorization.

## Decisions

### Routes and ownership

Keep the lazy /admin branch in apps/web/src/routes/router.jsx, RequireAuth with ROLES.ADMIN, OpsAdminShell and the existing Cụm rạp entry (#20, doc/system-architecture.md §§1.1, 7.3, QAS-09). Replace AdminCinemasRoute's placeholder. Load data inside the protected subtree after session resolution. Use authorizedRequest from features/auth/auth-context.jsx for Core requests, including existing token renewal. Clear stale data on session change. Core enforces permissions on every call.

Paths below are relative to `/admin/cinemas`. Map cinemaId to clusterId. Use doc/api-design.md §§2, 5.1, 11.3 and the shared schemas in packages/shared/src/schemas/index.js.

| Screen | Path | Reads | Writes and exits |
| --- | --- | --- | --- |
| SCR-ADM-01 | index | ADM-01 | Tạo cụm rạp or Sửa → 02, Phòng chiếu → 03 |
| SCR-ADM-02 | new, :cinemaId/edit | ADM-03 on edit | ADM-02 create, ADM-04 update. Save/cancel → 01. Saved cluster → 03 |
| SCR-ADM-03 | :cinemaId/rooms | ADM-03 parent and ADM-05 page | Tạo phòng or Sửa → 04, Sơ đồ ghế → 05, back → 01 |
| SCR-ADM-04 | :cinemaId/rooms/new, :cinemaId/rooms/:roomId/edit | ADM-03 parent and ADM-07 on edit | ADM-06 create, ADM-08 update. Save/cancel → 03. Saved room → 05 |

Reject malformed IDs before requests. Compare stored cinemaClusterId to the route before showing room data or enabling actions. On mismatch or missing record, show a safe return link. Build SCR-ADM-05 links as `/admin/rooms/:roomId/seat-map` from verified records. T-032-05 owns the destination.

### Presentation and list state

- At 1280 px follow the images' 240 px sidebar, 32 px content inset, full-width list cards and 680 px maximum form card. Use shared typography, red primary actions, outlined secondary actions, breadcrumb and labelled pagination. At 768 px use collapsible navigation, wrapping actions, fluid forms and locally scrollable labelled tables. Preserve visible focus, AA contrast, text with icons, dialog focus return and announced feedback (doc/design-system.md §9, UI-03).
- SCR-ADM-01 shows name, location, status and actions. SCR-ADM-03 shows parent, room name, status, layout and scheduling information. The images show room and seat totals absent from Cluster and Room. Omit those counts and avoid per-row requests. Retain pagination totals. Add room search, status filters and editor lifecycle actions per screen specifications and DEC-06.
- Keep applied q, status and page in the list URL. Store separate internal return contexts for cluster and room lists in router state. Rebuild safe defaults on direct entry. Trim q, omit blank values, reject over 100 characters, omit status for both states and reset to page 1 on filter changes. Use server ordering, default pageSize 20 and returned totalItems. Ignore stale responses. If a mutation empties the last page, reload the last valid page.
- Distinguish loading, first-use creation, no matches with reset, and failed reads with retry. Keep search and paging usable by keyboard (doc/ui-states.md OPERATIONS-01–04).

### Editors and recovery

- Use shared schemas. Trim and require cluster name (150 max), location (255) and room name (100). POST only the applicable fields. PATCH only changed fields. Suppress empty patches and repeated submits. Derive room parent from the URL on creation and display it read-only. Keep links to dependent resources off unsaved records.
- Confirm dirty exits including cancel, breadcrumbs, sidebar, browser back and layout links (COMMON-09). Stay retains edits. Discard follows the intended destination. Warn on document exit while dirty. Clear dirty state after confirmed save, return with feedback and reload the relevant page.
- Offer Lưu trữ or Khôi phục on saved records with a named confirmation and consequences. Resolve dirty edits before a separate status-only PATCH. Refresh detail and affected lists on success. A cluster archive blocks scheduling across its rooms and preserves each room status (BR-106, doc/state-models.md SH-02). Use currentLayoutVersion for publication and schedulable for effective eligibility. Explain an archived parent even when the room is active.
- For 422 map known errors to fields, focus the first invalid field and surface unmapped errors in the form. For 409 CONFLICT retain the room name for correction. For 409 CATALOG_IN_USE explain on-sale or started showtimes and re-read authoritative status while retaining edits. Route 401 through session handling and show forbidden on 403. Keep 404 distinct from an empty collection.
- For a lost write response retain the attempt and show an unknown result (COMMON-13). Re-read detail for PATCH or the relevant list for POST before permitting another attempt. A matching name alone cannot prove creation. Avoid automatic resubmission or success claims where identity remains uncertain.

## Risks / Trade-offs

#36 supplies the showtime schema used by archive checks. A missing schema can produce 500. Show a recoverable error and leave real archive checks open until verified. Use controlled responses for deterministic UI coverage. Confirm the seat-map link independently of editor availability.

## Verification

Follow doc/requirement.md §§5–7 and doc/system-architecture.md §§7.1, 9.4, 10.3. Use Vitest for query, validation and state transitions, RTL with isolated Core responses for all screen and error scenarios, and Playwright on isolated Compose for the Admin journey, denied links, keyboard and responsive checks. Reuse Core's Vitest/Supertest suites against its isolated test DB for contract regression. T-032-01/02 own endpoint behavior. Verify lazy loading and PERF-03 after build. Record phase evidence in tasks.md.
