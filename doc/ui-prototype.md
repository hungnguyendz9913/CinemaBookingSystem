# High-Fidelity UI & Interactive Prototype — Cinema Ticket Booking System

Deliverable documenting the high-fidelity **Google Stitch → Figma** UI design and interactive prototype realization across all **37 screens (`SCR-*`)**, **5 mandatory composite workflows (`UC-01`–`UC-05`)**, and **11 granular user flows (`UF-01`–`UF-11`)**.

## 1. Purpose, sources, and prototype scope

**Sources:**
- **Requirements & Architecture:**
  - [Software Requirements](requirement.md) (`FR-01`–`FR-18`, [§5.2 `ARC-07`](requirement.md#52-ràng-buộc-kiến-trúc-và-api), [§9 `UI-01`–`UI-06`](requirement.md#9-giao-diện-và-khả-năng-sử-dụng))
  - [System Architecture](system-architecture.md) (`AD-01`–`AD-09`, [§6 Frontend structure](system-architecture.md#6-internal-application-and-frontend-structure))
  - [Project Documentation Consistency Rules](../AGENTS.md)
- **Business & System Analysis (`BA-01`–`SA-03`):**
  - [Actor Analysis](actor-analysis.md) (`BA-01`), [Business Rules](business-rules.md) (`BA-02`), [Domain Model](domain-model.md) (`BA-03`)
  - [Use Case Analysis](use-cases.md) (`SA-01`), [State Analysis](state-models.md) (`SA-02`), [Business Process Analysis](business-processes.md) (`SA-03`)
- **UX & UI Specifications (`UX-01`–`UI-02`):**
  - [Information Architecture & Sitemap](sitemap.md) (`UX-01`), [Screen Specification](screen-specification.md) (`UX-02`), [UI State Analysis](ui-states.md) (`UX-03`), [User Flow Design](user-flows.md) (`UX-04`), [Requirements Traceability Matrix](ui-traceability.md) (`UX-05`)
  - [Design System](design-system.md) (`UI-01`), [Low-Fidelity Wireframes](wireframes.md) (`UI-02`)

This document connects the approved [Low-Fidelity Wireframes](wireframes.md#6-review-sign-off) (approved 2026-12-04) to the high-fidelity Figma design system, responsive frames, interactive prototype flows, acceptance checklist, and Frontend handoff baseline.

- **Visual baseline ([Design System §2–5](design-system.md#2-brand-direction-and-visual-hierarchy)):** Strictly Light Mode (`#F8FAFC` page canvas, `#FFFFFF` cards/dialogs, `#0F172A` primary text, `#475569` supporting text, `#B91C1C` primary & destructive CTA, `#64748B` essential control borders, `#1D4ED8` focus ring), aligned with `Tailwind CSS 4` and `shadcn/ui` conventions.
- **Language & locale ([`ARC-07`](requirement.md#52-ràng-buộc-kiến-trúc-và-api), [`UI-05`](requirement.md#9-giao-diện-và-khả-năng-sử-dụng), [Design System §10](design-system.md#10-vietnamese-content-and-formatting)):** All user-facing UI labels and realistic sample data inside Figma frames use Vietnamese with full diacritics, VND currency (`95.000 ₫`), `DD/MM/YYYY` dates, and 24-hour times in `Asia/Ho_Chi_Minh`. Technical identifiers and documentation follow project conventions.
- **Pre-Design Gate policy.** Pending policies in [UI Traceability §7](ui-traceability.md#7-team-decisions-needed-in-repo-sign-off) are deferred. Approved changes and any visual updates they require are listed in [§7](#7-unresolved-decisions-and-safe-prototype-treatment).

## 2. Design and interactive prototype links

Live Figma and Google Stitch links below are configured for team review and Frontend handoff (`Anyone with the link — can view`).

### 2.1 Figma master file and pages

| Artifact | Purpose / Contents | Access Scope | Link |
| --- | --- | --- | --- |
| **Master Figma Design File** | Contains all Tokens, Master Components, Desktop/Tablet/Mobile frames, and Prototype flows | View / Dev inspect | [Figma Master File — CinemaBookingSystem-UI](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?m=auto&t=H5h9M3pzQEyiRhqN-6) |
| `Page 00`: Design Tokens & Master Components | Color Styles, Text Styles, and reusable UI Kit components (`Button`, `Input`, `Badge`, `Alert`, `MovieCard`, `SeatUnit`, `BookingSummary`, `DataTable`) | Reference for Dev | [Open Page 00 in Figma](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=0-1&t=joISNEl8qEEYpH1K-1) |
| `Page 01`: Desktop `1280 px` — All Flows | All `37` `SCR-*` screens (+ Admin-scoped `SCR-OPS` views & key `ui-states.md` variants) organized into 6 Batch Sections (`Shift + S`) + `_Master Navigation` | Prototype & Desktop specs | [Open Page 01 in Figma](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-14075&t=joISNEl8qEEYpH1K-1) |
| `Page 02`: Mobile `360 px` & Tablet `768 px` | `16` customer-facing Mobile `360 px` screens (+ Mobile Filter Sheet / Drawer overlays) and `37` Tablet `768 px` screens (+ Tablet Topbar & Drawers) | Responsive verification (`UI-03`) | [Open Page 02 in Figma](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=39-3173&t=joISNEl8qEEYpH1K-1) |

### 2.2 Figma interactive prototype flow links (`UC-01`–`UC-05`)

Because Figma allows one `Flow Starting Point` per frame, customer-facing workflows (`UC-02`, `UC-03`, `UC-04`) share the `SCR-PUB-01` entry screen, resulting in **3 primary desktop Flow Starting Points**:

| Flow Starting Point | Covered Workflows / Flows | Entry Screen & Branching | Interactive Prototype Link |
| --- | --- | --- | --- |
| **Flow 1 — System Setup & Admin (`UC-01`)** | `UC-01`, `UF-08` (9-item Admin sidebar across config & system-wide ops) | `SCR-ADM-01` | [Run Flow 1 — Admin Setup (UC-01)](https://www.figma.com/proto/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-20589&t=MvkKwL8bDwQYMThj-1&scaling=min-zoom&content-scaling=fixed&page-id=10%3A14075&starting-point-node-id=10%3A20589&show-proto-sidebar=1) |
| **Flow 2 — Customer & Guest Storefront (`UC-02`, `UC-03`, `UC-04`)** | `UC-02` (`UF-01`, `UF-02`), `UC-03` (`UF-04`), `UC-04` (`UF-05`–`UF-07`), `UF-03` | `SCR-PUB-01` *(Shared entry: `Đăng nhập` → `UC-02`; Movie card → `UC-03`/`UC-04`; `Tra cứu vé` → `UF-07`)* | [Run Flow 2 — Customer & Guest Storefront (UC-02–04)](https://www.figma.com/proto/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-14306&t=V12Ue5ZuCtUh5F61-1&scaling=min-zoom&content-scaling=fixed&page-id=10%3A14075&starting-point-node-id=10%3A14306&show-proto-sidebar=1) |
| **Flow 3 — Showtime Ops & Check-in (`UC-05`)** | `UC-05`, `UF-09`, `UF-10` (Manager showtimes, Staff/Manager QR check-in, cluster bookings & reports) | `SCR-OPS-01` | [Run Flow 3 — Showtime Ops & Check-in (UC-05)](https://www.figma.com/proto/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-18394&t=V12Ue5ZuCtUh5F61-1&scaling=min-zoom&content-scaling=fixed&page-id=10%3A14075&starting-point-node-id=10%3A18394&show-proto-sidebar=1) |

> **Scope note for `UF-11` (`SCR-SYS-01`) and Mobile `360 px` / Tablet `768 px`:**
> - `UF-11` (`SCR-SYS-01` variants `401`, `403`, `404`, `500`) represents exceptional route-error states rather than a standalone user journey; its frames and recovery wires (`Về trang chủ`, `Đăng nhập`, `Back`) are located in Batch 6 on [Page 01](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-14075&t=joISNEl8qEEYpH1K-1) without a separate Flow Starting Point.
> - Mobile (`360 px`) and Tablet (`768 px`) layouts are maintained as responsive specification frames on [Page 02](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=39-3173&t=joISNEl8qEEYpH1K-1) without a separate interactive prototype flow.

### 2.3 Google Stitch source project (reference archive)

| Stitch Project | Viewports Covered | Purpose | Link |
| --- | --- | --- | --- |
| **Stitch Unified Project — Cinema Booking System** | Desktop `1280 px`, Tablet `768 px` (Topbar & Drawer variants), and Mobile `360 px` | Source high-fidelity generation from cropped `doc/wireframes/*.svg` anchors and Batch 1–6 screens (customer & operational/admin) | [Open Google Stitch Project](https://stitch.google.com/projects/10265888379800752569) |

## 3. Design system realization and component inventory

### 3.1 Color and typography tokens

Based on [Design System §3 (Color system)](design-system.md#3-color-system), [Design System §4 (Typography)](design-system.md#4-typography), and [Design System §11 (Tailwind and shadcn/ui conventions)](design-system.md#11-tailwind-and-shadcnui-conventions), all foundation and semantic pairs are defined as reusable Figma Color Styles and Text Styles on [Page 00](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=0-1&t=joISNEl8qEEYpH1K-1) for direct mapping to `Tailwind CSS 4` / `shadcn/ui` CSS variables:

- **Surface & Text Styles:**
  - `surface/background`: `#F8FAFC`
  - `surface/card`: `#FFFFFF`
  - `surface/muted`: `#F1F5F9`
  - `surface/secondary`: `#E2E8F0`
  - `text/foreground`: `#0F172A`
  - `text/muted-foreground`: `#475569`
  - `text/primary-foreground`: `#FFFFFF`
- **Action & Border Styles:**
  - `brand/primary`: `#B91C1C`
  - `brand/primary-hover`: `#991B1B`
  - `brand/destructive`: `#B91C1C`
  - `border/input`: `#64748B`
  - `border/subtle`: `#E2E8F0`
  - `border/ring`: `#1D4ED8` (`2 px` focus outline)
- **Semantic Feedback Styles** *(always paired with icon + readable text per [Design System §3.2](design-system.md#32-semantic-feedback-tokens))*:
  - `semantic/success-bg` (`#DCFCE7`) & `semantic/success-fg` (`#166534`)
  - `semantic/warning-bg` (`#FEF3C7`) & `semantic/warning-fg` (`#92400E`)
  - `semantic/error-bg` (`#FEE2E2`) & `semantic/error-fg` (`#991B1B`)
  - `semantic/info-bg` (`#DBEAFE`) & `semantic/info-fg` (`#1E40AF`)
- **Typography Scale & Substitution** *(see [Design System §4](design-system.md#4-typography))*:
  - Font substitution: Raw Stitch exports occasionally default to Linux system fallback `Nimbus Sans`; all Figma Text Styles substitute `Nimbus Sans` with **`Inter`** / **`Roboto`** to preserve Vietnamese diacritics cleanly.
  - `Title/Desktop`: `32 px` Bold (`700`), line-height `1.25`
  - `Title/Mobile`: `28 px` Bold (`700`), line-height `1.25`
  - `Heading/Section`: `24 px` SemiBold (`600`), line-height `1.3`
  - `Heading/Card`: `20 px` SemiBold (`600`), line-height `1.4`
  - `Body/Regular`: `16 px` Regular (`400`), line-height `1.5`
  - `Label/SemiBold`: `14 px–16 px` SemiBold (`600`), line-height `1.5`
  - `Helper/Regular`: `14 px` Regular (`400`), line-height `1.5`

### 3.2 Reusable Figma master components

Aligned with [Design System §7 (Reusable component inventory)](design-system.md#7-reusable-component-inventory), [Design System §8 (Cinema and booking presentation)](design-system.md#8-cinema-and-booking-presentation), and [Sitemap §2 (Navigation rules)](sitemap.md#2-sections-and-navigation-rules):

- **Navigation Shells** *(placed in `_Master Navigation` on [Page 01](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-14075&t=joISNEl8qEEYpH1K-1) for single-source prototype wiring, with Mobile/Tablet variants on [Page 00](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=0-1&t=joISNEl8qEEYpH1K-1) & [Page 02](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=39-3173&t=joISNEl8qEEYpH1K-1))*:
  - `Shell / Header - Guest`: `Active = Phim`, `Tra cứu vé`, `Đăng nhập`, `None`
  - `Shell / Header - Customer`: `Active = Phim`, `Hồ sơ`, `Lịch sử vé`, *(or `None`)*
  - `Shell / Header - Mobile` & `Mobile Drawer`: `360 px` header + `280 px` slide-out drawer
  - `Shell / Sidebar - Staff`, `Manager`, `Admin`: Role-scoped menus (`Staff`: `Suất chiếu` only; `Manager`: `Suất chiếu`, `Đặt chỗ`, `Báo cáo`; `Admin`: 9 configuration/operational entries, no check-in)
  - `Shell / Tablet Topbar` & `Tablet Drawers`: `768 px` topbar (`[≡ Menu]` + role badge) + `280 px` Manager/Admin drawers
- **Checkout Progress** *([Page 00](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=0-1&t=joISNEl8qEEYpH1K-1) / [Page 01](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=10-14075&t=joISNEl8qEEYpH1K-1))*:
  - `Booking / Stepper`: `Step 1` (Seats), `Step 2` (Concessions), `Step 3` (Review), `Step 4` (Payment)
- **Core UI (`shadcn/ui`)** *([Page 00](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=0-1&t=joISNEl8qEEYpH1K-1), per [Design System §7.1](design-system.md#71-variants-and-states))*:
  - `Button`: `Primary`, `Outline`, `Disabled`, `Loading` (`COMMON-07`), `Focus` (`2 px #1D4ED8`)
  - `Input Field`: `Default`, `Focus`, `Error` (`#991B1B` border + inline slot), `Read-only`
  - `Badge` & `Alert`: 5 semantic states (`Success`, `Warning`, `Error`, `Info`, `Neutral`)
  - `DataTable`: Standardized header, data rows, and pagination controls
- **Cinema Domain** *([Page 00](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=0-1&t=joISNEl8qEEYpH1K-1), per [Design System §8.1](design-system.md#81-seat-map) & [§8.2](design-system.md#82-summary-timer-and-results))*:
  - `MovieCard (2:3)`: Fixed `2:3` poster ratio, format badges, showtime chips (`>= 44 px`), primary CTA
  - `SeatUnit`: `Regular`, `VIP`, `Couple` × `Available`, `Own Hold`, `Other Held`, `Booked` (with non-color markers)
  - `BookingSummary`: Desktop side card (with server countdown) & Mobile Sticky Bottom Bar

## 4. Screen and responsive viewport coverage

### 4.1 Viewport coverage summary ([`UI-03`](requirement.md#9-giao-diện-và-khả-năng-sử-dụng), [Screen Specification §3](screen-specification.md#3-responsive-accessibility-and-state-profiles))

| Viewport | Target Scope | Covered Count | Adaptation Notes |
| --- | --- | --- | --- |
| **Desktop (`1280 px`)** | All `37` unique screens + Admin-scoped `SCR-OPS` views + key state variants | `37 / 37` | `max-width: 1200 px` centered storefront; 2-column seat map + side summary; persistent `240 px` operational/admin sidebar |
| **Tablet (`768 px`)** | All `37` unique screens | `37 / 37` | `2`-column discovery grid; stacked booking summary below content; collapsible `Tablet Topbar` + `Drawer` + `Clip content` horizontal scroll containers for `OPS`/`ADM` |
| **Mobile (`360 px`)** | Customer-facing screens (`PUB`, `AUTH`, `ACC`, `BKG`, `SYS-01`) | `16 / 16` | Compact header + Filter Sheet; `SCR-ACC-02` stacked cards; scrollable SeatMap + non-overlapping sticky bottom summary; full-width `>= 44 px` CTAs (`21` `OPS`/`ADM` screens begin acceptance at `768 px`) |

### 4.2 Master screen and state matrix (6 Batches)

Every functional requirement (`FR-01`–`FR-18`) in [Requirements Traceability Matrix §2](ui-traceability.md#2-functional-requirements-fr-01--fr-18-traceability-matrix) maps to the high-fidelity screens below. Policy decisions and visual updates are documented in [§7](#7-unresolved-decisions-and-safe-prototype-treatment).

| Batch / Section | Screen ID | Route ([Sitemap §4](sitemap.md#4-route-and-access-matrix)) | Requirements ([`FR-*`](requirement.md#3-yêu-cầu-chức-năng-bắt-buộc)) | Role(s) | Viewports (`1280 / 768 / 360`) | Key UI States Represented ([UI States](ui-states.md#14-per-screen-state-applicability)) |
| --- | --- | --- | --- | --- | --- | --- |
| **Batch 1:** Discovery & Account | `SCR-PUB-01` | `/` | `FR-01`, `FR-02` | All (Public) | `1280 / 768 / 360` | `COMMON-01/04/05`, autocomplete, Mobile Filter Sheet |
| Batch 1 | `SCR-PUB-02` | `/movies/:movieId` | `FR-01`, `FR-02` | All (Public) | `1280 / 768 / 360` | `COMMON-01/12`, `CHECKOUT-07` (disabled past-cutoff slot) |
| Batch 1 | `SCR-AUTH-01` | `/sign-in` | `FR-10` | Public entry | `1280 / 768 / 360` | `COMMON-01/06`, `AUTH-06` (safe credential/verification error) |
| Batch 1 | `SCR-AUTH-02` | `/register` | `FR-10` | Guest | `1280 / 768 / 360` | Name/email form, generic check-email feedback and resend under `BR-98`. Visual delta in §7. |
| Batch 1 | `SCR-AUTH-03` | `/verify-email` | `FR-10/16` | Public (proof) | `1280 / 768 / 360` | Redeem proof and set password. `AUTH-04/05` show success/unusable proof. Visual delta in §7. |
| Batch 1 | `SCR-ACC-01` | `/account/profile` | `FR-10` | Customer | `1280 / 768 / 360` | Editable name/optional phone and read-only email. Visual delta in §7. |
| Batch 1 | `SCR-ACC-02` | `/account/bookings` | `FR-10` | Customer | `1280 / 768 / 360` | `COMMON-01/04` (empty history CTA), `360 px` stacked cards |
| **Batch 2:** Booking & Payment | `SCR-BKG-01` | `/showtimes/:showtimeId/seats` | `FR-03`, `FR-04`, `FR-05` | Guest / Customer | `1280 / 768 / 360` | `SEAT-01..10`, `SEAT-07` (isolated seat), `SEAT-08/09` (conflict/stale), `CHECKOUT-06` (10-min expiry) |
| Batch 2 | `SCR-BKG-02` | `/checkout/:bookingId/concessions` | `FR-04`, `FR-05`, `FR-13` | Guest / Customer | `1280 / 768 / 360` | `CHECKOUT-01/03` (empty combo safe continuation) |
| Batch 2 | `SCR-BKG-03` | `/checkout/:bookingId/review` | `FR-04`, `FR-05`, `FR-06` | Guest / Customer | `1280 / 768 / 360` | `UF-05` Guest contact vs `UF-04` Customer prefill, `CHECKOUT-02/04` (contact/pricing error), `BR-84` lock notice |
| Batch 2 | `SCR-BKG-04` | `/checkout/:bookingId/payment` | `FR-04`, `FR-05`, `FR-07` | Guest / Customer | `1280 / 768 / 360` | `PAYMENT-01/02`, `CHECKOUT-05` locked read-only summary, simulation notice |
| Batch 2 | `SCR-BKG-05` | `/checkout/:bookingId/result` | `FR-04`, `FR-07`, `FR-08` | Guest / Customer | `1280 / 768 / 360` | `PAYMENT-03` (unknown), `PAYMENT-04` (retry), `PAYMENT-07` + `BOOKING-04/05` (email issue), `PAYMENT-08` (separate reversal) |
| **Batch 3:** Lookup, QR & Cancel | `SCR-BKG-06` | `/booking-lookup` | `FR-06/09` | Guest / Customer | `1280 / 768 / 360` | Code summary and OTP (`BOOKING-01/02/12/13`). Visual delta in §7. |
| Batch 3 | `SCR-BKG-07` | `/bookings/:bookingId` | `FR-06`, `FR-08`, `FR-09` | Guest / Customer | `1280 / 768 / 360` | `BOOKING-04/08/11`, `PAYMENT-09/10`, masked PII (`SEC-08`), QR quiet area |
| Batch 3 | `SCR-BKG-08` | *(Modal on `SCR-BKG-07`)* | `FR-09` | Guest / Customer | `1280 / 768 / 360` | `BOOKING-06` (whole-booking cancellation confirmation overlay) |
| **Batch 4:** Operations & Check-in | `SCR-OPS-01` | `/operations/showtimes` | `FR-14`, `FR-17` | Staff / Manager / Admin | `1280 / 768` | `OPERATIONS-01`; Manager cluster view + Admin system-wide view (no check-in) |
| Batch 4 | `SCR-OPS-02` | `/operations/showtimes/new`, `/:id/edit` | `FR-14` | Manager / Admin | `1280 / 768` | `OPERATIONS-02/03` (`BR-57` overlap conflict); Manager cluster vs Admin all-cluster |
| Batch 4 | `SCR-OPS-03` | `/operations/showtimes/:showtimeId` | `FR-14`, `FR-17` | Staff / Manager / Admin | `1280 / 768` | `OPERATIONS-05/06`; lifecycle controls for M/A; check-in CTA hidden for Admin |
| Batch 4 | `SCR-OPS-04` | `/operations/showtimes/:showtimeId/check-in` | `FR-17` | Staff / Manager | `1280 / 768` | `ADMISSION-01/04` (admitted, no undo), `ADMISSION-07` (duplicate), `ADMISSION-05/06/08` (invalid/cancelled), `ADMISSION-09` (cutoff) |
| Batch 4 | `SCR-OPS-05` | `/operations/bookings` | `FR-15` | Manager / Admin | `1280 / 768` | `OPERATIONS-01`; Manager cluster read-only + Admin system-wide with cluster filter |
| Batch 4 | `SCR-OPS-06` | `/operations/bookings/:bookingId` | `FR-15` | Manager / Admin | `1280 / 768` | Manager read-only. `DEC-02` adds Admin whole cancellation with a required reason and separate refund feedback. Visual delta in §7. |
| Batch 4 | `SCR-OPS-07` | `/operations/reports` | `FR-18` | Manager / Admin | `1280 / 768` | `REPORT-01`–`04`, accessible chart/table, and approved `BR-94`–`BR-97` definitions. Visual delta in §7. |
| **Batch 5:** Admin Config | `SCR-ADM-01` | `/admin/cinemas` | `FR-11` | Admin | `1280 / 768` | `OPERATIONS-01` (9-item Admin sidebar, no Delete) |
| Batch 5 | `SCR-ADM-02` | `/admin/cinemas/new`, `/:id/edit` | `FR-11` | Admin | `1280 / 768` | `OPERATIONS-02/04` |
| Batch 5 | `SCR-ADM-03` | `/admin/cinemas/:cinemaId/rooms` | `FR-11` | Admin | `1280 / 768` | `OPERATIONS-01`, cluster breadcrumbs, no Delete |
| Batch 5 | `SCR-ADM-04` | `/admin/cinemas/:cinemaId/rooms/new`, `/:id/edit` | `FR-11` | Admin | `1280 / 768` | `OPERATIONS-02/04`, link to `SCR-ADM-05` |
| Batch 5 | `SCR-ADM-05` | `/admin/rooms/:roomId/seat-map` | `FR-03`, `FR-11` | Admin | `1280 / 768` | `OPERATIONS-02` (incomplete Couple pair error), segments/aisles, keyboard cues (`UI-04`) |
| Batch 5 | `SCR-ADM-06` | `/admin/genres` | `FR-12` | Admin | `1280 / 768` | `OPERATIONS-01/02/04`, approved entry form and list (`DEC-01`) |
| Batch 5 | `SCR-ADM-07` | `/admin/movies` | `FR-12` | Admin | `1280 / 768` | `OPERATIONS-01`, `2:3` poster thumbnails, no Delete |
| Batch 5 | `SCR-ADM-08` | `/admin/movies/new`, `/:id/edit` | `FR-12` | Admin | `1280 / 768` | `OPERATIONS-02/04`, existing-genre multi-select, no media-upload module |
| Batch 5 | `SCR-ADM-09` | `/admin/prices` | `FR-13` | Admin | `1280 / 768` | `OPERATIONS-01/03` (`BR-83` conflict warning badge) |
| Batch 5 | `SCR-ADM-10` | `/admin/prices/new`, `/:id/edit` | `FR-13` | Admin | `1280 / 768` | `OPERATIONS-02/03/04`, generic criteria (`Accommodated`), `BR-24/84` snapshot note |
| Batch 5 | `SCR-ADM-11` | `/admin/combos` | `FR-13` | Admin | `1280 / 768` | `OPERATIONS-01`, VND unit prices, no Delete |
| Batch 5 | `SCR-ADM-12` | `/admin/combos/new`, `/:id/edit` | `FR-13` | Admin | `1280 / 768` | `OPERATIONS-02/04`, snapshot protection note, no inventory module |
| Batch 5 | `SCR-ADM-13` | `/admin/users` | `FR-16` | Admin | `1280 / 768` | User list and Staff/Manager invitation entry. Visual delta in §7. |
| Batch 5 | `SCR-ADM-14` | `/admin/users/new`, `/admin/users/:userId` | `FR-16` | Admin | `1280 / 768` | Invite or assign one role/cluster. Show role/scope session revocation. Visual delta in §7. |
| **Batch 6:** System & Errors | `SCR-SYS-01` | `/forbidden`, `/*`, route errors | `SEC-03`/`05`/`08` *(cross-cutting)* | Any caller | `1280 / 768 / 360` | `COMMON-05/12`, `AUTH-07/09` (`401`, `403`, `404`, `500` variants; Public + Operational shells) |

## 5. User flow and role-boundary coverage

### 5.1 Interactive prototype flow coverage ([User Flows §2–3](user-flows.md#2-five-mandatory-composite-business-workflows))

| Workflow / Flow | Prototype Path Realized in Figma | Overlays, Guards & Recovery Verified |
| --- | --- | --- |
| `UC-01` (`UF-08`) | `SCR-ADM-01` ↔ `02` → `03` ↔ `04` → `05` → `06` → `07` ↔ `08` → `09` ↔ `10` → `11` ↔ `12` → `13` ↔ `14` → `SCR-OPS-01..03 (Admin)` → `SCR-OPS-05..07 (Admin)` | Global 9-item Admin sidebar navigation; sign-out returns to `SCR-AUTH-01` |
| `UC-02` (`UF-01`, `UF-02`) | `SCR-PUB-01` → `SCR-AUTH-01` → `SCR-AUTH-02` → `[AUTH-02]` → `SCR-AUTH-03 [AUTH-04]` → `SCR-AUTH-01` → `SCR-PUB-01 [Customer]` / `SCR-ACC-02` ↔ `SCR-ACC-01` → `SCR-BKG-07` | Context-aware `Back` from `SCR-BKG-07`; sign-out returns to `SCR-PUB-01` (Guest) |
| `UC-03` (`UF-03`, `UF-04`, `UF-06`) | `SCR-PUB-01` → `SCR-PUB-02` → `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03 (Customer)` → `SCR-BKG-04` → `SCR-BKG-05` → `SCR-BKG-07` | Reversible `Back` before `SCR-BKG-04`; **locked `Back` (`CHECKOUT-05`)** once at `SCR-BKG-04` |
| `UC-04` (`UF-03`, `UF-05`–`07`) | `SCR-PUB-01` → `SCR-PUB-02` → `SCR-BKG-01` → `SCR-BKG-02` → `SCR-BKG-03 (Guest)` → `SCR-BKG-04` → `SCR-BKG-05` → `SCR-BKG-07` (+ Header `Tra cứu vé` → `SCR-BKG-06` → `SCR-BKG-07` → `SCR-BKG-08` → `SCR-BKG-07 [BOOKING-08]`) | `SCR-BKG-08` configured as centered **`Open overlay`** with `50%` dimmed backdrop; `PAYMENT-04` retry returns to `SCR-BKG-04`; `PAYMENT-08` routes to `SCR-BKG-01` |
| `UC-05` (`UF-09`, `UF-10`) | `SCR-OPS-01` → `SCR-OPS-02` → `SCR-OPS-03` → `SCR-OPS-04` (cycling `ADMISSION-04/07/05/09` states) → `SCR-OPS-03` (+ Sidebar to `SCR-OPS-05` → `06` & `SCR-OPS-07`) | Manager cluster scope preserved; no check-in undo action; no Admin booking mutations |
| `UF-11` | `SCR-SYS-01` (`404`, `403`, `401`, `500`) | Safe return links to `SCR-PUB-01`, `SCR-AUTH-01`, `SCR-OPS-01`, or `Back`; no `403` auto-redirect loop |

### 5.2 Role-scoped navigation and security surface ([`SEC-03`/`04`/`08`](requirement.md#6-yêu-cầu-bảo-mật-bắt-buộc), [Sitemap §2](sitemap.md#2-sections-and-navigation-rules), [Actor Analysis](actor-analysis.md#role-permission-matrix))

- **Customer vs Guest:** Authenticated Customer sees `Phim`, `Hồ sơ`, `Lịch sử vé`, `Đăng xuất`; Guest sees `Phim`, `Tra cứu vé`, `Đăng nhập`.
- **Operational vs Public:** Staff/Manager/Admin browsing `SCR-PUB-01/02` receive no checkout CTA.
- **Staff vs Manager vs Admin:** Staff sidebar contains only `Suất chiếu` (entry to `SCR-OPS-04`); Manager sidebar contains `Suất chiếu`, `Đặt chỗ`, `Báo cáo` (plus `SCR-OPS-04` check-in); Admin sidebar contains 9 configuration/operational entries with **no `SCR-OPS-04` check-in link/button** anywhere.

## 6. Design review and acceptance checklist

Aligned with [ui-traceability.md §8](ui-traceability.md#8-design-coverage-checklist-for-13-wireframes--figma-review) and [design-system.md §12](design-system.md#12-requirement-traceability-and-acceptance-checklist). Complete these checks before final sign-off and Frontend handoff:

### 6.1 Prototype & layout verification

- [x] All `37` `SCR-*` screens exist on Figma `Desktop 1280 px` and `Tablet 768 px`; all `16` customer-facing screens exist on `Mobile 360 px`.
- [x] All `3` primary Desktop Figma Flow Starting Points (covering `UC-01`–`UC-05`) run end-to-end in `Present` mode with zero dead-ends or broken overlays (`SCR-BKG-08` cancellation modal verified); `UF-11` error recovery (`SCR-SYS-01`) and `360 / 768 px` responsive layouts (including Mobile Filter Sheet & Tablet Drawers) are verified on canvas (`Page 01` / `Page 02`).
- [x] No page-wide horizontal scrolling at `360 / 768 / 1280 px`; wide tables (`OPS`, `ADM`, `ACC-02`) and seat maps (`SCR-BKG-01`, `SCR-ADM-05`) use contained scroll regions (`Clip content` on `768 px` / `360 px`); mobile sticky summary never overlaps interactive seats or primary CTAs.
- [x] Role navigation boundaries hold across every header/sidebar instance (no check-in on Admin; no bookings/reports on Staff; no Back-to-edit from `SCR-BKG-04`).
- [x] Exceptional UI states (`COMMON-04/05/06/11/12`, `AUTH-01/02/04/05/06`, `SEAT-07/08/09`, `CHECKOUT-02/03/04/06/07`, `PAYMENT-03/04/07/08`, `BOOKING-04/05/06/08/11`, `ADMISSION-04/05/06/07/08/09`, `OPERATIONS-02/03`, `REPORT-03/04`) are visibly represented.
- [x] Visual, accessibility, and localization baseline ([`UI-01`/`04`/`05`](requirement.md#9-giao-diện-và-khả-năng-sử-dụng), [`ARC-07`](requirement.md#52-ràng-buộc-kiến-trúc-và-api)): Light Mode tokens only, `>= 44 × 44 px` touch targets, `2 px #1D4ED8` focus-ring variant documented, visible labels with inline error slots, non-color seat cues, `2:3` poster aspect ratios, QR quiet area preserved, `SCR-OPS-07` chart paired with equivalent data table, Vietnamese copy with diacritics (`Inter`/`Roboto`), VND (`95.000 ₫`), `DD/MM/YYYY`, and 24-hour times.
- [x] Security & Phase 0 scope guardrails ([`SEC-08`](requirement.md#6-yêu-cầu-bảo-mật-bắt-buộc), [AGENTS.md](../AGENTS.md)): Masked PII on `SCR-BKG-07`, simulated payment notice (no real card fields) on `SCR-BKG-04`, no stack traces on `SCR-SYS-01`, and no unapproved `Escalated` actions ([`DEC-01`–`DEC-08`](ui-traceability.md#7-team-decisions-needed-in-repo-sign-off)).

### 6.2 Review sign-off

| Review Gate | Reviewer(s) | Status | Date | Notes |
| --- | --- | --- | --- | --- |
| High-fidelity design & Figma prototype walkthrough | Owner (Self-reviewed) | **Approved** | 2026-12-10 | Self-verified across 37 screens (`1280 / 768 px`), 16 customer `360 px` screens, and 3 primary Prototype flows (`UC-01`–`UC-05`); `DEC-01`–`DEC-08` retained safely per Phase 0 |
| Frontend handoff readiness | Owner (Self-reviewed) | **Approved** | 2026-12-10 | Live Figma file, `Page 00`–`02`, Prototype, and Stitch URLs linked in §2; ready for team PR review and Frontend implementation |

## 7. Unresolved decisions and safe prototype treatment

[ui-traceability.md §7](ui-traceability.md#7-team-decisions-needed-in-repo-sign-off) records approval status. The table distinguishes approved behavior from the existing visual artifact and lists the corresponding visual updates.

| ID | Topic & Affected Screens | Upstream Status | Current Safe Representation in Figma Prototype | Handoff Impact When Team Decides |
| --- | --- | --- | --- | --- |
| `DEC-01` | Genre entry and listing ([`FR-12`](requirement.md#3-yêu-cầu-chức-năng-bắt-buộc), `SCR-ADM-06`) | `Approved` (`BR-105`) | Entry form and paginated genre list | Existing genre frame matches the approved behavior. Genre assignment stays in the movie editor. |
| `DEC-02` | Admin booking cancellation (`FR-15`, `UC-20`, `SCR-OPS-06`) | `Approved` (`BR-93`) | Existing prototype shows detail inspection. | Add Admin-only whole cancellation with required `Lý do hủy`, confirmation, and separate refund status. Manager view remains read-only. |
| `DEC-03` | Email verification and profile (`SCR-AUTH-02/03`, `SCR-ACC-01`) | `Approved` (`BR-98`–`BR-99`) | Existing registration/result and profile frames predate the policy. | Move password setup to verification, add resend and expose approved name/phone edits. |
| `DEC-04` | Account invitations and scope changes (`SCR-ADM-13/14`) | `Approved` (`BR-100`–`BR-101`) | Existing frames show user list and assignment. | Add invite/resend for Staff/Manager and warn that role/cluster changes end current sessions. |
| `DEC-05` | Booking lookup (`SCR-BKG-06/07/08`) | `Approved` (`BR-102`–`BR-103`) | Existing frames show code input and QR detail. | Add limited summary and email OTP step, and hide QR/cancel when authorization expires. |
| `DEC-06` | Configuration archive and layout publication ([`FR-11`–`FR-13`](requirement.md#3-yêu-cầu-chức-năng-bắt-buộc), `SCR-ADM-01`–`05`, `07/08`, `11/12`) | `Approved` (`BR-106`–`BR-108`) | Existing lists and editors predate archive/restore. | Add status/filter, archive confirmation, restore and showtime-conflict feedback. Show the new-showtimes-only layout notice and the archived combo review path in `SCR-BKG-02/03`. |
| `DEC-07` | Couple ticket QR cardinality ([Domain Model §6](domain-model.md#6-modeling-assumptions), `SCR-BKG-07`, `SCR-OPS-04`) | **`Approved`** (`DEC-07` Option A) | Flexible QR ticket card list (`SCR-BKG-07`) and audience seat rows (`SCR-OPS-04`) already accommodate 1 QR per pair | Confirm **1 QR ticket per Couple pair** during Frontend/Core binding |
| `DEC-08` | Report formulas (`FR-18`, `SCR-OPS-07`) | `Approved` (`BR-94`–`BR-97`) | Existing metric banner and chart/table regions provide space for definitions. | Apply local showtime-date labels, gross/net VND, completed/pending refunds, net tickets, and physical-seat occupancy. |
| `DEC-09` | Account recovery and credential changes (`SCR-AUTH-01`, `SCR-ACC-01`, signed-in shell) | `Approved` (`BR-109`–`BR-111`) | Existing forms predate the credential workflows. | Add reset request and redemption, password change, and two mailbox confirmations for email change. Show sign-in again after a successful credential change. |
| `DEC-10` | Retry and manual reconciliation (`PAYMENT-09/11`) | `Approved` (System Architecture §5.4) | Existing pending/unknown status feedback represents unverified outcomes. | Retain pending status until verified completion. Operator recovery uses the deployment workflow. |

**Additional open design/implementation notes carried forward ([Design System §12](design-system.md#12-requirement-traceability-and-acceptance-checklist), [ui-traceability.md §6](ui-traceability.md#6-missing-coverage-inconsistencies-and-resolution-register)):**
- **Brand identity.** The prototype uses descriptive titles (`Cinema Booking` and `Cinema Operations`) until branding assets are chosen. Its `2:3` poster slots use the Cloudinary delivery and fallback policy in [System Architecture §9.2](system-architecture.md#92-cloud-topology-and-samesitestrict-compatibility).
- **Price-table dimensions ([Business Rules §4](business-rules.md#4-ticket-and-concession-pricing)):** `SCR-ADM-09/10` use generic criteria slots plus `OPERATIONS-03` conflict warnings without hardcoding unapproved pricing dimensions.
- **Pre-payment hold revision ([State Analysis §11](state-models.md#11-upstream-gaps-and-proposed-decisions), `CHECKOUT-08`) & unverified refunds (`PAYMENT-09/11`):** UI re-reads authoritative server hold ownership and keeps refund status separate from booking cancellation status.

## 8. Frontend handoff notes

- **Token mapping ([Design System §11](design-system.md#11-tailwind-and-shadcnui-conventions)):** Map Figma Color Styles on [Page 00](https://www.figma.com/design/D5iljSJ4KMfNIpmyCyVhQO/CinemaBookingSystem-UI?node-id=0-1&t=joISNEl8qEEYpH1K-1) directly to shared `Tailwind CSS 4` / `shadcn/ui` CSS variables (`--background`, `--foreground`, `--card`, `--primary`, `--secondary`, `--muted`, `--border`, `--input`, `--ring`, `--destructive`, plus semantic alert variants).
- **Non-wireframe frontend responsibilities ([ui-traceability.md §5.2](ui-traceability.md#52-frontend-non-wireframe-requirements)):** Figma covers static/interactive layouts and documented UI states; runtime architecture remains governed by [System Architecture §7.3](system-architecture.md#73-frontend-architecture--routes-components-flux-and-state-placement) and [ui-traceability.md §5.2](ui-traceability.md#52-frontend-non-wireframe-requirements):
  - Client SPA ([`ARC-01`](requirement.md#52-ràng-buộc-kiến-trúc-và-api)) with no secrets in `VITE_*` (`ARC-06`) and 15-minute access token stored in memory only ([`SEC-01`/`02`/`05`](requirement.md#6-yêu-cầu-bảo-mật-bắt-buộc)).
  - `TanStack Query 5` caching/invalidation and WebSocket real-time seat sync with bounded REST polling fallback ([`PERF-05`](requirement.md#8-yêu-cầu-hiệu-năng), [`EXT-01`](requirement.md#11-tính-năng-mở-rộng-không-bắt-buộc), [`AD-05`](system-architecture.md#13-architectural-decisions-summary)).
  - Runtime micro-states (`COMMON-02` skeletons, `COMMON-03` background refresh cues, `COMMON-07` pending submit spinners, live keyboard focus rings, and `aria-live` announcements without per-second timer chatter) implemented via shared `shadcn/ui` components ([UI States §4](ui-states.md#4-common-shared-states), [Design System §9](design-system.md#9-feedback-accessibility-and-motion)).

## 9. Pending high-fidelity extension additions (`EXT-01`–`EXT-04`)

The live Stitch/Figma export documented in §2 (2026-12-10) covers the **37 baseline screens** only. Before Frontend implementation of the opted-in extensions (`EXT-01`–`EXT-04`), the following delta frames/components must be added to Figma (refer to [Screen Specification §12](screen-specification.md#12-in-scope-extension-screen-deltas-ext-01ext-04) and [UI States §16](ui-states.md#16-extension-ui-states-ext-01ext-04)):

- **`EXT-01` (`SCR-BKG-01`):** WebSocket live-sync / polling-fallback status indicator (`EXT-SEAT-01/02`).
- **`EXT-02` (`SCR-BKG-04/05`).** Add configured VNPAY Sandbox alongside simulation, a redirect notice and the pending-IPN result state.
- **`EXT-03` (Storefront Shell).** Add the discovery assistant drawer for Gemini 3.1 Flash-Lite with Vietnamese suggestions and a regular-filter fallback.
- **`EXT-04` (`SCR-AUTH-01/02`, `SCR-ACC-01`, `/auth/google/callback`) — Specification completed in §9.1 (Issue #75):** Reuses the approved baseline auth and profile screen layouts; see §9.1 below for the exact responsive delta, Vietnamese copy, and `EXT-AUTH-01`–`03` state specification. (Visual Figma frames on `D5iljSJ4KMfNIpmyCyVhQO` remain a manual sync outside automated repo tooling.)

### 9.1 Completed design delta specification — `EXT-04` (Google sign-in and explicit linking, Issue #75)

Reuses baseline `PublicShell`, `Card`, `Button`, `Input`, `Label`, `Badge`, `Alert`, and `Toast` components (`Design System §11`) across `1280 px` (Desktop), `768 px` (Tablet), and `360 px` (Mobile) with zero horizontal overflow (`UI-03`) and keyboard-accessible focus rings (`UI-04`):

| Surface / Route | Baseline reused | Delta components & layout (`1280 / 768 / 360 px`) | Covered states & recovery |
| --- | --- | --- | --- |
| `SCR-AUTH-01` (`/sign-in`) | Auth card (`max-w-md`, single-column form) | When `OAU-00` reports `{ enabled: true }`, add an accessible divider (`Hoặc`) and full-width outline `Button` **`Tiếp tục với Google`** (Google `G` SVG mark + Vietnamese label + loading state `Đang chuyển sang Google...`) below the primary `Đăng nhập` form. Hide cleanly when `enabled: false`. | `EXT-AUTH-01` (pending redirect / unavailable error), `COMMON-07/11`, `AUTH-06` |
| `SCR-AUTH-02` (`/register`) | Registration card (`max-w-md`, full name + email form) | Reuse the same `GoogleSignInButton` component (`Tiếp tục với Google`) below the registration form when `OAU-00` reports `{ enabled: true }` (hidden in the post-registration `AUTH-02` check-email panel). | `EXT-AUTH-01`, `COMMON-07/11`, `AUTH-01/02` |
| `/auth/google/callback` (new lazy route in `PublicShell`) | Centered feedback card (`max-w-md`, matching `SCR-AUTH-03` / `SCR-SYS-01`) | Strips `?code`/`?state`/`?error` from the address bar before submitting to `OAU-03`. Renders: (1) centered spinner + `role="status" aria-live="polite"` **`Đang xác thực với Google...`**; (2) cancellation alert (`Đã hủy xác thực Google`) with primary recovery button (`Quay lại đăng nhập` for Guest, `Quay lại hồ sơ` for signed-in Customer); (3) generic ineligible/collision error (`Không thể đăng nhập bằng Google`) guiding existing sign-in or `BR-98` registration; (4) link conflict/revoked alert confirming the signed-in profile remains intact with `Quay lại hồ sơ` / `Đăng nhập lại`. Full-width stacked action buttons on `360 px`, inline flex row on `768/1280 px`. | `EXT-AUTH-01`, `EXT-AUTH-02`, `AUTH-07/08`, `COMMON-05/11` |
| `SCR-ACC-01` (`/account/profile`) | Account profile stack (`max-w-2xl`, matching `Địa chỉ email đăng nhập` and `Đổi mật khẩu` cards) | Add **`Tài khoản Google`** card containing: status `Badge` (**`Đã liên kết Google`** with `Asia/Ho_Chi_Minh` timestamp when linked, or **`Chưa liên kết Google`**); explanatory helper copy (`BR-104`: đổi email trên Google không đổi email đăng nhập cục bộ, không hỗ trợ hủy liên kết); when `googleAccount.canLink` is `true`, button **`Liên kết Google`** expanding an inline password confirmation form (`Mật khẩu hiện tại` with show/hide toggle, submit **`Tiếp tục xác nhận với Google`**, cancel `Hủy`, integrated with `COMMON-09` unsaved-edit blocker and mutually exclusive with open email-change form). Hide linking form for Google-only, already-linked, or when Google OAuth is disabled. Show success `Toast` upon return from `/auth/google/callback`. | `EXT-AUTH-02`, `EXT-AUTH-03`, `COMMON-06/07/08/09/11`, `AUTH-08` |
