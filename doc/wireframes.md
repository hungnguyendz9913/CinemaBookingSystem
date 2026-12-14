# Low-Fidelity Wireframe Design — Cinema Ticket Booking System

Deliverable for [UI-02 — Low-Fidelity Wireframe Design](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/13).

## 1. Sources, scope, and low-fidelity conventions

**Sources:** [Design System](design-system.md) (`UI-01`),
[Screen Specification](screen-specification.md) (`UX-02`),
[UI State Analysis](ui-states.md) (`UX-03`),
[User Flow Design](user-flows.md) (`UX-04`), and
[Requirements Traceability Matrix](ui-traceability.md) (`UX-05`).

This document defines low-fidelity wireframes, information hierarchy, interaction
regions, responsive layout variations, and exceptional UI state representations for all
**37 unique screens (`SCR-*`)**. All wireframe arrangements are **Proposed UX**
decisions; upstream `[Required]`, `[Proposed]`, `Proposed here`, and `Escalated`
items retain their status from [Requirements Traceability Matrix](ui-traceability.md).

- **Intentional grayscale low-fidelity palette:** Wireframes in `doc/wireframes/*.svg`
  use monochrome/grayscale contrast (`#0F172A`, `#1E293B`, `#475569`, `#F8FAFC`, `#FFFFFF`)
  to focus review on layout, hierarchy, and interactions without premature visual polish.
  High-fidelity Figma designs must apply the semantic and `#B91C1C` primary tokens
  defined in [Design System](design-system.md#3-color-system).
- **Language & formatting (`ARC-07`, `UI-05`):** Sample UI labels inside the SVGs use
  Vietnamese with diacritics, VND currency (`95.000 ₫`), `DD/MM/YYYY` dates, and
  24-hour times in `Asia/Ho_Chi_Minh`.
- **Responsive baselines (`UI-03`, `screen-specification.md §3`):**
  - Customer-facing screens (`SCR-PUB-*`, `SCR-AUTH-*`, `SCR-ACC-*`, `SCR-BKG-*`, `SCR-SYS-01`):
    verified across **`1280 px`**, **`768 px`**, and **`360 px`**.
  - Operational and Admin screens (`SCR-OPS-*`, `SCR-ADM-*`): verified across **`1280 px`**
    and **`768 px`**.
- **Accessibility & non-color cues (`UI-04`):** Fixed `2:3` poster placeholders, visible
  form labels with adjacent error slots, keyboard-operable controls, QR quiet area, and
  non-color seat markers (`[ ]` available, `[*]` selected/held, `[T]` held by another,
  `[X]` booked).

### 1.1 Issue dependencies and their application

| Dependency specified in issue #13 | Source sections | Application in this document |
| --- | --- | --- |
| #8 - UX-02: Screen Inventory | [Layout profiles](screen-specification.md#3-responsive-accessibility-and-state-profiles), [Screens](screen-specification.md#4-public-screens) | Every `SCR-*` screen has a wireframe matching its profile, fields, and actions |
| #9 - UX-03: UI State Analysis | [State families](ui-states.md#4-common-shared-states), [Per-screen matrix](ui-states.md#14-per-screen-state-applicability) | Important loading, empty, error, conflict, expiry, and unknown states are drawn |
| #10 - UX-04: User Flow Design | [Composite workflows](user-flows.md#2-five-mandatory-composite-business-workflows), [User flows](user-flows.md#3-user-flow-catalog) | Navigation CTAs and recovery links match `UF-01`–`UF-11` |
| #11 - UX-05: Traceability Matrix | [FR matrix](ui-traceability.md#2-functional-requirements-fr-01--fr-18-traceability-matrix), [Resolution register](ui-traceability.md#6-missing-coverage-inconsistencies-and-resolution-register) | `Accommodated` items support multiple policy options; `Escalated` actions are omitted |
| #12 - UI-01: Design System | [Spacing & icons](design-system.md#5-spacing-surfaces-and-icons), [Seat map](design-system.md#81-seat-map), [Accessibility](design-system.md#9-feedback-accessibility-and-motion) | Enforces `2:3` posters, `44×44 px` touch targets, `2 px` focus cues, and hierarchy |

## 2. Master wireframe index (37 screens across 19 SVG files)

| Area | Screen ID(s) | SVG wireframe file | Viewports shown | Key UI states represented |
| --- | --- | --- | --- | --- |
| Public Storefront | `SCR-PUB-01` | [pub-01-discovery.svg](wireframes/pub-01-discovery.svg) | `1280`, `768`, `360` | `COMMON-01/04/05`, autocomplete, filter sheet, operational-role boundary |
| Public Storefront | `SCR-PUB-02` | [pub-02-movie-details.svg](wireframes/pub-02-movie-details.svg) | `1280`, `768`, `360` | `COMMON-01/12`, `CHECKOUT-07` |
| Auth & Account | `SCR-AUTH-01`, `SCR-AUTH-02`, `SCR-AUTH-03` | [auth-01-02-03-flows.svg](wireframes/auth-01-02-03-flows.svg) | `1280`, `768`, `360` | `COMMON-06/11`, `AUTH-01/02/03/04/05/06` |
| Auth & Account | `SCR-ACC-01`, `SCR-ACC-02` | [acc-01-02-customer.svg](wireframes/acc-01-02-customer.svg) | `1280`, `768`, `360` | `COMMON-01/04/08/09`, card list on `360` |
| Booking & Payment | `SCR-BKG-01` | [bkg-01-seat-map.svg](wireframes/bkg-01-seat-map.svg) | `1280`, `768`, `360` | `SEAT-01..10`, isolated-seat error, `CHECKOUT-06` |
| Booking & Payment | `SCR-BKG-02`, `SCR-BKG-03` | [bkg-02-03-concessions-review.svg](wireframes/bkg-02-03-concessions-review.svg) | `1280`, `768`, `360` | `CHECKOUT-01..05/09`, Guest vs Customer prefill |
| Booking & Payment | `SCR-BKG-04`, `SCR-BKG-05` | [bkg-04-05-payment-result.svg](wireframes/bkg-04-05-payment-result.svg) | `1280`, `768`, `360` | `PAYMENT-01..04/07/08`, `BOOKING-04/05` |
| Booking & Payment | `SCR-BKG-06`, `SCR-BKG-07`, `SCR-BKG-08` | [bkg-06-07-08-lookup-ticket-cancel.svg](wireframes/bkg-06-07-08-lookup-ticket-cancel.svg) | `1280`, `768`, `360` | `BOOKING-01/02/06/08/09/11`, `PAYMENT-09..11`, `COMMON-11/12` |
| Operations | `SCR-OPS-01`, `SCR-OPS-02`, `SCR-OPS-03` | [ops-01-02-03-showtimes.svg](wireframes/ops-01-02-03-showtimes.svg) | `1280`, `768` | `OPERATIONS-01..06`, Staff vs Manager/Admin |
| Operations | `SCR-OPS-04` | [ops-04-check-in.svg](wireframes/ops-04-check-in.svg) | `1280`, `768` | `ADMISSION-01/02/04..11` |
| Operations | `SCR-OPS-05`, `SCR-OPS-06` | [ops-05-06-bookings.svg](wireframes/ops-05-06-bookings.svg) | `1280`, `768` | `OPERATIONS-01`, `COMMON-12`, Manager read-only |
| Operations | `SCR-OPS-07` | [ops-07-reports.svg](wireframes/ops-07-reports.svg) | `1280`, `768` | `REPORT-01..04`, chart + accessible data table |
| Admin Config | `SCR-ADM-01`, `SCR-ADM-02`, `SCR-ADM-03`, `SCR-ADM-04` | [adm-01-02-03-04-venues.svg](wireframes/adm-01-02-03-04-venues.svg) | `1280`, `768` | `OPERATIONS-01/02/04`, breadcrumbs |
| Admin Config | `SCR-ADM-05` | [adm-05-seat-map-editor.svg](wireframes/adm-05-seat-map-editor.svg) | `1280`, `768` | `OPERATIONS-02/03/04`, segments & Couple pairing |
| Admin Config | `SCR-ADM-06` | [adm-06-genres.svg](wireframes/adm-06-genres.svg) | `1280`, `768` | `OPERATIONS-01/02/04`, entry-only scope |
| Admin Config | `SCR-ADM-07`, `SCR-ADM-08` | [adm-07-08-movies.svg](wireframes/adm-07-08-movies.svg) | `1280`, `768` | `OPERATIONS-01/02/04`, genre multi-select |
| Admin Config | `SCR-ADM-09`, `SCR-ADM-10`, `SCR-ADM-11`, `SCR-ADM-12` | [adm-09-10-11-12-pricing-combos.svg](wireframes/adm-09-10-11-12-pricing-combos.svg) | `1280`, `768` | `OPERATIONS-01/02/03/04`, pricing conflict |
| Admin Config | `SCR-ADM-13`, `SCR-ADM-14` | [adm-13-14-users.svg](wireframes/adm-13-14-users.svg) | `1280`, `768` | `OPERATIONS-01/02/04/07`, `AUTH-08` |
| System & Shells | `SCR-SYS-01` + Shells | [sys-01-and-responsive-shells.svg](wireframes/sys-01-and-responsive-shells.svg) | `1280`, `768`, `360` | `COMMON-05/12`, `AUTH-07/08/09/10` |

## 3. Wireframe specifications by area

### 3.1 Public storefront (`SCR-PUB-01`, `SCR-PUB-02`)
- **`SCR-PUB-01` ([pub-01-discovery.svg](wireframes/pub-01-discovery.svg)):** Top navigation bar, keyboard-accessible autocomplete search bar, inline filter bar on `1280`/`768 px` collapsing into a labelled **Filter Sheet** button on `360 px`, and responsive 3/2/1-column movie cards with `2:3` poster slots. Dedicated panels represent `COMMON-04` (empty filter results with clear-filters CTA), `COMMON-05` (load error with retry), and operational-role read-only browsing.
- **`SCR-PUB-02` ([pub-02-movie-details.svg](wireframes/pub-02-movie-details.svg)):** Back link preserving discovery state, poster + escaped movie metadata + genres, cinema/date/format/time filters, and grouped showtime buttons (`on_sale` eligible vs disabled past-cutoff `CHECKOUT-07`).

### 3.2 Authentication and Customer account (`SCR-AUTH-01`–`03`, `SCR-ACC-01`–`02`)
- **`SCR-AUTH-01`–`03` ([auth-01-02-03-flows.svg](wireframes/auth-01-02-03-flows.svg)).** The existing frames show registration and verification. Visual updates for `BR-98`–`BR-100` move password setup to link redemption and add safe resend/expiry states.
- **`SCR-ACC-01`–`02` ([acc-01-02-customer.svg](wireframes/acc-01-02-customer.svg)):** Profile editor shows the current email, verified status and unsaved-edit guard (`COMMON-09`). Booking history uses a paginated table at `1280`/`768 px` and cards at `360 px`.

The credential mockups still need reset request and redemption, a shell password
change form, and the two email confirmations defined by `DEC-09`.

### 3.3 Booking, payment, and tickets (`SCR-BKG-01`–`08`)
- **`SCR-BKG-01` ([bkg-01-seat-map.svg](wireframes/bkg-01-seat-map.svg)):** Screen orientation bar, segment/aisle-separated Regular/VIP/Couple units with non-color markers, legend, and adjacent summary + authoritative server countdown on `1280 px` (stacked scrollable viewport + sticky non-overlapping summary on `768`/`360 px`). Includes `SEAT-07` isolated-seat error, `SEAT-09` stale sync banner, `SEAT-10`, and `CHECKOUT-06` expiry.
- **`SCR-BKG-02`–`03` ([bkg-02-03-concessions-review.svg](wireframes/bkg-02-03-concessions-review.svg)):** Optional combo quantity steppers (`CHECKOUT-03` empty-catalog safe continuation), Guest required contact inputs vs Customer prefilled review, pre-payment lock notice (`BR-84`), `CHECKOUT-04` pricing-conflict block, `CHECKOUT-05` read-only locked Back view, and `CHECKOUT-09` missing-context redirect.
- **`SCR-BKG-04`–`05` ([bkg-04-05-payment-result.svg](wireframes/bkg-04-05-payment-result.svg)):** Simulated payment notice (no real card fields) and authoritative result panels distinguishing `PAYMENT-03` (unknown/recheck), `PAYMENT-04` (definitive failure retry with same lock & deadline), `PAYMENT-07` (confirmed), `PAYMENT-08` (unused success with separate reversal + conditional retry), and `BOOKING-05` (email delivery issue preserving valid tickets).
- **`SCR-BKG-06`–`08` ([bkg-06-07-08-lookup-ticket-cancel.svg](wireframes/bkg-06-07-08-lookup-ticket-cancel.svg)).** The current SVG shows code entry, masked booking details, QR and cancellation. The pending visual update adds the limited summary, OTP form and expiry feedback required by `BR-102`–`BR-103`.

### 3.4 Manager and Staff operations (`SCR-OPS-01`–`07`)
- **`SCR-OPS-01`–`03` ([ops-01-02-03-showtimes.svg](wireframes/ops-01-02-03-showtimes.svg)):** Operational sidebar (persistent `1280 px`, collapsible drawer `768 px`), scoped showtime table, editor with `BR-57`/`BR-59` conflict banners, and lifecycle actions (`draft` → `on_sale` → `started` → `completed`) with confirmation dialogs. Staff sees only scoped list/summary and check-in entry; Admin sees no check-in button.
- **`SCR-OPS-04` ([ops-04-check-in.svg](wireframes/ops-04-check-in.svg)):** Prominent showtime header, QR scan/input panel + next-scan readiness, paginated audience list, and explicit labelled feedback cards for `ADMISSION-04..11` (never flash-only).
- **`SCR-OPS-05`–`06` ([ops-05-06-bookings.svg](wireframes/ops-05-06-bookings.svg)).** The existing SVG shows scoped inspection. The approved screen specification adds Admin-only full cancellation with a reason and separate refund feedback (`BR-93`). The SVG dialog is a pending visual update.
- **`SCR-OPS-07` ([ops-07-reports.svg](wireframes/ops-07-reports.svg)).** The existing SVG shows the chart, data table and metric area. Updating the placeholders and labels to the approved local showtime period, gross/net revenue, pending refunds, net tickets and physical-seat occupancy is a pending visual update (`BR-94`–`BR-97`).

### 3.5 Admin configuration (`SCR-ADM-01`–`14`)
- **`SCR-ADM-01`–`04` ([adm-01-02-03-04-venues.svg](wireframes/adm-01-02-03-04-venues.svg)):** Cluster & room lists/editors with parent-child breadcrumbs and no unapproved Delete buttons.
- **`SCR-ADM-05` ([adm-05-seat-map-editor.svg](wireframes/adm-05-seat-map-editor.svg)):** Keyboard-operable seat grid with segments/aisles, inspector panel for Regular/VIP/Couple pairing (`OPERATIONS-02` on incomplete pair), and publication notice for new showtimes (`BR-107`).
- **`SCR-ADM-06` ([adm-06-genres.svg](wireframes/adm-06-genres.svg)):** Contextual genre entry form and paginated list under `BR-105`.
- **`SCR-ADM-07`–`08` ([adm-07-08-movies.svg](wireframes/adm-07-08-movies.svg)):** Movie table with `2:3` poster slots and form with title, description, and existing-genre multi-select.
- **`SCR-ADM-09`–`12` ([adm-09-10-11-12-pricing-combos.svg](wireframes/adm-09-10-11-12-pricing-combos.svg)):** Price tables with `OPERATIONS-03` conflict warnings (`BR-83`), VND combo list/editor, and snapshot-preservation notice (`BR-24/84`).

The cluster, room, movie and combo mockups still need the archive status,
archive/restore controls and conflict feedback in the [screen specification](screen-specification.md#8-admin-configuration-screens).
- **`SCR-ADM-13`–`14` ([adm-13-14-users.svg](wireframes/adm-13-14-users.svg)).** Current user list and role editor. Pending visual updates add invitation/resend controls and role/cluster session-revocation feedback under `BR-100`–`BR-101`.

### 3.6 Shared shells and system feedback (`SCR-SYS-01`)
- **[sys-01-and-responsive-shells.svg](wireframes/sys-01-and-responsive-shells.svg):** Customer (`360/768/1280 px`) and Operational (`768/1280 px`) navigation shells, skip link, and `SCR-SYS-01` variants (`401`, `403`, `404` indistinguishable for private resources, and `500`/route error boundary).

## 4. Responsive layout & exceptional state verification

- **Responsive adaptation summary:**
  - `1280 px`: Multi-column discovery grid, side-by-side seat map/checkout summary, persistent operational sidebar.
  - `768 px`: 2-column discovery grid, stacked summary below seat map, collapsible operational sidebar drawer with horizontal scroll containers for wide tables/maps.
  - `360 px`: Compact mobile header + Filter Sheet, single-column forms/cards, full-width primary CTAs (`>= 44 px` height), internal scrollable seat map with non-overlapping sticky summary.
- **Exceptional state coverage:** All critical states from `ui-states.md` (`COMMON-04/05/06/09/11/12/13`, `AUTH-01..10`, `SEAT-07..10`, `CHECKOUT-02..09`, `PAYMENT-02..05/08/09/11`, `BOOKING-02/05/08/09/11`, `ADMISSION-02/05..11`, `OPERATIONS-02/03`, `REPORT-03/04`) are visibly represented across the 19 SVGs.

## 5. Cross-review against User Flows (`#10`) and Traceability (`#11`)

- All five mandatory E2E workflows (`UC-01`–`UC-05`) and all eleven granular user flows (`UF-01`–`UF-11`) in [User Flow Design](user-flows.md) traverse cleanly across the wireframes with matching `SCR-*` links and recovery paths.
- Every UI-facing requirement in [Requirements Traceability Matrix](ui-traceability.md) (`FR-01`–`FR-18` within specified scope, `UI-01`–`UI-06`, `ARC-07`, `PERF-04`, and UI-surface `SEC-03/04/08`) is accounted for, while `Accommodated` and `Escalated` items avoid premature policy lock-in.

## 6. Review sign-off (before high-fidelity Figma design)

| Review gate | Reviewer(s) | Status | Notes |
| --- | --- | --- | --- |
| Low-fidelity wireframe & flow walkthrough | Owner (`23120183`) | **Approved** (2026-12-04) | Approved for layout, responsive frames, and flow coverage; resolve `DEC-01`–`DEC-08` in [ui-traceability.md §7](ui-traceability.md#7-team-decisions-needed-in-repo-sign-off) before Figma high-fidelity design |

## 7. Extension wireframe delta pending update (`EXT-01`–`EXT-04`)

The 19 SVG files listed in section 2 represent the **37 baseline screens** created on 2026-12-04. Following the team decision to implement `EXT-01`–`EXT-05`, the following UI deltas are queued for wireframe updates (preserving existing baseline screens):

| Extension | Target SVG / Screen | Planned Wireframe Addition |
| --- | --- | --- |
| `EXT-01` | `bkg-01-seat-map.svg` (`SCR-BKG-01`) | Add WebSocket live-sync / fallback status indicator (`EXT-SEAT-01/02`) |
| `EXT-02` | `bkg-04-05-payment-result.svg` (`SCR-BKG-04/05`) | Add simulation/VNPAY Sandbox selection where enabled, redirect cue and pending-IPN result. |
| `EXT-03` | Storefront discovery and shell | Add the Gemini-backed assistant drawer and a fallback to regular discovery filters. |
| `EXT-04` | Auth and Customer profile (`SCR-AUTH-01/02`, `SCR-ACC-01`) | Add `Tiếp tục với Google` and explicit `Liên kết Google`, with password confirmation and safe conflict handling. |
