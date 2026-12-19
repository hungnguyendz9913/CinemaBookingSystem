## Context

Issue #32/T-032-05 completes the venue setup path in doc/user-flows.md UF-08, doc/use-cases.md UC-16 and doc/ui-traceability.md FR-11. T-032-04 already links saved rooms from venue-list.jsx and venue-editor.jsx. Core serves ADM-09/10 and packages/shared/src/schemas/seat-map.js defines the physical slot and publication rules. No database migration or service event is needed.

## Goals / Non-Goals

Deliver a lazy-loaded Admin editor for first publication and later revisions, usable by keyboard at 768 and 1280 px. The canvas describes physical seats. Customer holds, single-seat booking restrictions, ticket prices and showtime transitions belong to their own workflows.

## Decisions

### Entry, layout and navigation

Mount rooms/:roomId/seat-map under the existing /admin guard and OpsAdminShell. Keep Cụm rạp active on this room route. Validate the UUID before requests. Load ADM-07 and ADM-09 in parallel through authorizedRequest; use the returned cinemaClusterId for ADM-03. Scope pending reads and the draft to the authenticated user and room. Ignore results after route or identity changes. For SCR-ADM-03 return use the stored parent and preserve room list filters when supplied by an internal source link. Direct entry falls back to that parent’s room list.

Use the supplied 1280 × 1024 image for the published-layout, selected-pair state. Retain the 240 px sidebar, 32 px content inset, breadcrumb and back link above the title, keyboard hint and full-width information banner. Below it, use a roughly 618 px map card and 333 px inspector with a 24 px gap at this width. Place MÀN HÌNH, row labels at both sides, segment headings, aisle gaps and the type legend in the map. The inspector shows selected labels, type radios, pair/split and aisle tools, followed by Lưu sơ đồ ghế and Hủy thay đổi. A three-row A/B/C layout is a test fixture, never initial room data. At tablet width use the existing drawer, stack cards and scroll the grid locally. Keep touch targets at least 44 px, visible focus distinct from selection, and text or icons for each type (doc/design-system.md §§8.1, 9 and doc/wireframes.md §3.5).

### Local editing and physical identity

Keep the loaded Layout, editable slot list, transient selection/focus and an outstanding publication attempt separate. Use local stable slot identities during edits so changing a label or coordinate preserves focus and error targeting. Strip those identities before submission. Derive dirty state from slot changes. For an empty room, offer a labelled add-row control with row name and number of seats, generating editable Regular slots. On existing rows expose add/remove and position controls in the inspector so all placement actions work without dragging. Initialize new slots with available labels and numbers. Never infer adjacency from label text or seatNumber.

| Action | Draft effect |
| --- | --- |
| Inspect or relabel | Arrow keys move focus spatially, skipping gaps. Enter/Space selects a unit. Move across a pair as one control. Tab exits the grid to the inspector. For a pair show both labels and edit the two physical labels separately. |
| Regular / VIP | Set the chosen type on a single slot. For a pair, split explicitly before changing an individual member. |
| Couple / Ghép cặp | Start pairing from an unpaired slot, choose a valid neighbour by pointer or keyboard, then confirm pairing. Offer cancel and explain when no neighbour is eligible. Assign one group ID valid under the shared 30-character limit. Show both physical labels in the grouped control. |
| Tách cặp | Clear the group on both slots, default both to Regular and keep positions and labels. Announce the result and focus a surviving slot. |
| Thêm / Bớt lối đi | Split a selected row boundary, introduce a physical gap and shift subsequent positions. Removing that boundary closes the gap and merges adjacent segments. Recompute zero-based segmentOrder left to right within each affected segment. Reject collisions and cuts through a pair without changing the draft. |
| Move / remove | Preserve other rows and labels. Require splitting before moving or removing one member of a pair. Offer a clear focus destination after removal. |

Use publishSeatMapSchema from the shared schema entry point before confirmation. It validates at least one slot, nonblank bounded labels, integer ranges, distinct labels, coordinates and row/gridX positions. Each row segment has consecutive gridX and matching zero-based segmentOrder. Each Couple group has exactly two adjacent slots in the same row, gridY and segment. Preserve valid server seatNumber values independently of grid coordinates. Present local failures beside the selected property or in a keyboard-reachable structure summary. Validate before committing a structural command that would break an existing pair.

### Publication and recovery

Use doc/api-design.md §§2.1, 5.1 and 11.3 as the wire contract. The header and body must survive auth refresh. Extend requestJson with an optional idempotencyKey. Synchronize the in-memory bearer used by authorized requests before a newly authenticated route can start its reads, and clear it with the rest of the private session. Test existing auth callers and a direct editor reload. Scope the active attempt to Admin + room, freeze the ordered payload on confirmation and generate a UUID once. Keep it in memory across retries. After a full page reload, fetch server state before offering a new intent.

| Outcome | Editor response |
| --- | --- |
| Confirm | Explain that a new version is used for new showtimes and all existing showtimes retain their version, including drafts. POST to /admin/rooms/{roomId}/seat-map/versions with expectedVersion and seats. Suppress double activation and freeze edits while pending. |
| 201 | Accept the returned version and slots. Refresh ADM-09 and invalidate relevant room detail/list readiness so an older replay result cannot overwrite a newer revision. Distinguish a successful write from a subsequent read failure. |
| Timeout / uncertain 5xx / OPERATION_PENDING | Keep one frozen attempt and suppress a second publish. Refetch and/or replay the same key and ordered body. Respect Retry-After. A matching map alone does not prove which Admin published it. At the 24-hour replay boundary, reload and review before a fresh intent. |
| 409 LAYOUT_VERSION_CONFLICT | Retain draft and display the conflict. Offer explicit reload with a discard warning. Cancel preserves the draft; accepting reload establishes the latest baseline. Never silently rebase. |
| 409 IDEMPOTENCY_CONFLICT | Stop replaying the mismatched intent, retain edits and reconcile via ADM-09. Require a newly reviewed publication before sending different input. |
| 400 / 422 / 404 / 401 / 403 | Report a malformed publication request; map 422 details using frozen array indices; show missing-room recovery for 404. Reuse shared sign-in/forbidden handling. Clear private state on loss of identity. |

Guard cancel, breadcrumb, room return, sidebar, browser back and document exit for dirty or pending changes. Reuse established venue dialog focus behavior and announce busy, saved, unknown and invalid states (doc/ui-states.md COMMON-09/13, OPERATIONS-02/03/04).

## Risks / Trade-offs

The screenshot implies an active-showtime editing restriction. BR-107 and ADM-10 permit new immutable versions. Keep the banner but use the approved version-impact copy. Do not query live showtimes or disable publication based on schedulable. The screenshot omits first-layout controls; expose those contextually in empty state and in the inspector. The real showtime pinning checks belong to #36/T-032-03 and do not gate the editor’s publish/readback journey.

## Verification

Vitest covers pure slot transformations, focus traversal, validation and attempt identity. RTL drives the real route with isolated Core responses, including competing versions and ambiguous writes. Playwright on Compose creates a real room via the venue screens, publishes a first layout, reloads, revises and checks room readiness. Use two Admin contexts against the same room to exercise a stale draft. Compare the selected-pair desktop state with the supplied image and test tablet/keyboard navigation. Reuse Core’s isolated Supertest suite for ADM-09/10 regressions. Apply QA-01–04, PERF-03 and doc/system-architecture.md §§7.3, 9.4, 10.3.
