# Design System Specification — Cinema Ticket Booking System

Deliverable for [UI-01 — Design System Specification](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/12).

## 1. Purpose, source, and decision status

Source: [Software Requirements](requirement.md), especially section 5.1,
ARC-07, and UI-01 through UI-06 in section 9.

This document defines shared visual foundations, reusable components, states,
accessibility conventions, and Vietnamese formatting for the customer and
operational interfaces. It does not define new screens, permissions, or business
policies. Detailed screen/state/flow specifications remain downstream work.

**Required:** Responsive review at 360, 768, and 1280 px; operational interfaces
usable from tablet widths; Vietnamese content; WCAG AA contrast; keyboard-usable
primary functions; labelled forms with adjacent errors; image alternatives;
consistent feedback/formatting; reusable Tailwind and shadcn/ui components.

**Proposed visual baseline:** All colors, font sizes, spacing, radii, layouts,
and interaction details below are design choices for team review. The requirements
do not establish a brand, palette, logo, or dark theme. This specification does
not claim the application or accessibility checks are implemented.

## 2. Brand direction and visual hierarchy

Use a clean cinema identity: red primary actions, neutral light surfaces, readable
dark text, and movie artwork as the main visual content. Use the descriptive
project name until the team chooses its public brand and logo. Do not invent a
final logo or depend on a paid font/artwork asset.

- Give each page a clear title and each task a prominent primary action.
- Group related information into aligned sections with consistent spacing.
- Keep selected seats, showtime, contact information, and total price easy to find.
- Use compact but readable tables/forms for Staff, Manager, and Admin operations.
- Use explicit destructive labels such as “Hủy đặt vé” rather than an ambiguous
  primary action; show relevant terms before confirmation.
- Use one visual language across roles. Visual prominence does not grant permission.

## 3. Color system

### 3.1 Foundation tokens

| Token | Proposed value | Usage / foreground pairing |
| --- | --- | --- |
| `background` | `#F8FAFC` | Page surface; use `foreground` |
| `foreground` | `#0F172A` | Main text |
| `card` | `#FFFFFF` | Cards, dialogs, panels |
| `card-foreground` | `#0F172A` | Text on card surfaces |
| `primary` | `#B91C1C` | Primary actions; use `primary-foreground` |
| `primary-hover` | `#991B1B` | Hover/pressed primary actions; retain white text |
| `primary-foreground` | `#FFFFFF` | Text/icons on primary surfaces |
| `secondary` | `#E2E8F0` | Secondary action surfaces |
| `secondary-foreground` | `#0F172A` | Text on secondary surfaces |
| `muted` | `#F1F5F9` | Subtle panels and placeholders |
| `muted-foreground` | `#475569` | Supporting text on light surfaces |
| `border` / `input` | `#64748B` | Essential control boundaries on light surfaces |
| `border-subtle` | `#E2E8F0` | Decorative dividers; never the sole essential control boundary |
| `ring` | `#1D4ED8` | Visible keyboard focus on light surfaces |
| `destructive` | `#B91C1C` | Destructive actions; use white foreground |
| `destructive-foreground` | `#FFFFFF` | Text/icons on destructive surfaces |

### 3.2 Semantic feedback tokens

| Meaning | Background | Foreground | Example |
| --- | --- | --- | --- |
| Success | `#DCFCE7` | `#166534` | “Cập nhật thành công” |
| Warning | `#FEF3C7` | `#92400E` | “Thời gian giữ ghế sắp hết” |
| Error | `#FEE2E2` | `#991B1B` | “Không thể hoàn tất thao tác” |
| Information | `#DBEAFE` | `#1E40AF` | “Vui lòng kiểm tra email” |

Always combine semantic color with readable text and, where useful, an icon.
An error message is not automatically a destructive button. Links inside prose
are underlined so they remain identifiable without color.

Validate final color combinations, hover states, overlays, and focus indicators
against the required WCAG AA contrast before acceptance. Token definitions alone
do not establish whole-interface accessibility. Dark mode is not part of this
baseline and needs its own palette/contrast review if later introduced.

## 4. Typography

Use `system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
Verify Vietnamese diacritics on supported operating systems; allow fallbacks
without changing layout meaning.

| Role | Proposed size | Weight | Line height |
| --- | --- | --- | --- |
| Page title | 28 px mobile; 32 px from tablet | 700 | 1.25 |
| Section heading | 24 px | 600 | 1.3 |
| Card heading | 20 px | 600 | 1.4 |
| Body and input text | 16 px | 400 | 1.5 |
| Label / button | 14–16 px | 600 | 1.5 |
| Helper text / metadata | 14 px | 400 | 1.5 |

Implement sizes in relative units with a 16 px reference base; respect browser
text scaling. Preserve heading hierarchy independently of visual size. Do not
clip diacritics with fixed text heights. Wrap long titles/labels; if table text
is truncated, provide an accessible way to read its full value.

## 5. Spacing, surfaces, and icons

Use the spacing scale `4, 8, 12, 16, 24, 32, 48, 64 px` consistently.

| Item | Proposed convention |
| --- | --- |
| Label-to-field / icon-to-text gap | 8 px |
| Related controls | 12–16 px |
| Card padding | 16 px mobile; 24 px when space permits |
| Section separation | 24–48 px |
| Page gutters | 16 px mobile; 24 px tablet; 32 px desktop |
| Main content maximum width | 1200 px, centered; usable width excludes gutters |
| Control radius | 8 px |
| Card / dialog radius | 12 px |
| Badge radius | Full/pill |
| Standard icon | 20 px; 16 px for supporting metadata; 24 px for prominent actions |

Use borders for normal grouping and restrained shadows for elevated overlays.
Use a consistent icon style; icons supplement text rather than replacing essential
instructions. Icon-only actions have accessible names and proposed 44 × 44 px
interaction areas. Reserve movie-poster dimensions, with a consistent proposed
2:3 aspect ratio, to avoid layout shifts; provide a fallback when artwork fails.

## 6. Responsive layout

Required review widths are **360, 768, and 1280 px**. The proposed responsive
thresholds below map layout changes to those widths; 360 px is a required test
viewport, not a minimum-width CSS rule.

| Width | Customer interface | Operational interface |
| --- | --- | --- |
| Below 768 px | Single-column forms/checkout; compact navigation; filters in a sheet; movie grid adapts to readable cards | Provide usable navigation where practical; full operational acceptance begins at tablet width |
| 768–1279 px | Expanded navigation, flexible grids, summary beside content only when readable | Collapsible sidebar, readable forms and paginated tables |
| 1280 px and above | Wider discovery grid; optional side summary during booking | Persistent sidebar and multi-column working area |

Use mobile-first base styles with explicit 768 px and 1280 px responsive rules.
Do not infer the tablet threshold from a framework preset with a different width.
Keep grid column counts flexible so text and controls remain readable.

- Avoid page-wide horizontal scrolling; contain wide tables and seat maps in
  clearly labelled scroll regions where needed.
- Keep booking totals/actions reachable without covering content or keyboard focus.
- Let dialogs fit the viewport and scroll internally when content is long.
- Preserve information hierarchy and all essential actions across layouts.
- Check zoom/text scaling and long Vietnamese content, not just empty mockups.

## 7. Reusable component inventory

| Group | Components | Required design behavior |
| --- | --- | --- |
| Actions | Button, icon button, link | Clear hierarchy, keyboard focus, disabled/loading handling |
| Forms | Label, input, password input, select, checkbox, radio group, field error | Label associations, help text, required indication, invalid state |
| Navigation | Header, sidebar, tabs, breadcrumbs, pagination | Current location, responsive layout, keyboard operation |
| Feedback | Alert, toast, spinner, skeleton, empty state | Distinct loading/empty/error/success messages; meaningful recovery |
| Overlays | Dialog, confirmation dialog, sheet | Accessible title, focus management, explicit close/cancel behavior |
| Content | Card, badge, data table | Consistent padding, readable status text, sorting/filtering/pagination where applicable |
| Discovery | Movie card, search/autocomplete, filter controls, showtime option | Poster fallback, format/time labels, keyboard selection |
| Booking | Seat map/control, combo selector, summary, reservation timer | Clear selection/availability, quantities, server totals, authoritative deadline |
| Ticket operations | Ticket card, QR display, scan-result feedback | Readable booking reference, current status, accessible result messages |
| Reports | Metric card, chart, accessible summary | Labelled axes/units, distinguishable series, textual explanation |

Component selection does not authorize a new screen or role capability. Reuse
the inventory for approved functions and refine it with later screen analysis.

### 7.1 Variants and states

| Component | Variants | States / presentation |
| --- | --- | --- |
| Button | Primary, secondary, outline, ghost, destructive; compact/default sizes | Default, hover, focus-visible, pressed, disabled, loading |
| Input / select | Default and invalid | Empty, filled, focus-visible, invalid, disabled; read-only where applicable |
| Checkbox / radio | Standard labelled control | Checked/selected, unchecked, focus-visible, disabled, invalid |
| Card | Standard, selectable | Default, selected, focus-visible when interactive |
| Badge / alert | Neutral, success, warning, error, information | Icon/text plus semantic colors; never color-only |
| Data region | List, table, grid, chart | Loading, populated, empty, failed; preserve existing results during refresh when appropriate |
| Dialog / sheet | Informational, form, confirmation | Open/closed, submitting, validation failure; safe focus return |

Disabled controls retain understandable labels and a reason where needed.
Loading buttons preserve their width, identify the pending action, and prevent
duplicate submission. A visually disabled style alone must not leave an action
operable. Selected and keyboard-focused are distinct states.

## 8. Cinema and booking presentation

### 8.1 Seat map

Seat type and availability are separate dimensions. Regular, VIP, and Couple
use labelled legends, shape/grouping, or text markers; VIP color is not an
availability signal. Show row/seat identifiers and the screen orientation.

| Display state | Proposed appearance | Accessible description |
| --- | --- | --- |
| Available | White surface, essential border, dark label | “Ghế A1, thường, còn trống” |
| User selection / own hold | Primary surface, white label, selection marker | Identify both selection and server-confirmed hold status |
| Held by another reservation | Warning surface, dark label, clock/pattern marker | “Đang được giữ”; unavailable to select |
| Booked | Secondary surface, dark supporting label, lock/slash marker | “Đã đặt”; unavailable to select |

Local selection must not be presented as a successful hold until the server
accepts it. A pending selection shows progress; a rejected hold removes the
false confirmation and explains that availability changed. Display server state
continuously and provide clear feedback when selected seats become unavailable.

Proposed keyboard pattern: one tab entry to the seat group, arrow-key movement
between seats, and Enter/Space to select an eligible unit. Announce unavailable
seat status and prevent its activation. Couple units have an unambiguous paired
label and are not represented as independently bookable halves where the business
policy treats them as one unit. Confirm that policy in the business analysis.

### 8.2 Summary, timer, and results

- Show movie, cinema/room, date/time, format, selected seat labels, optional combos,
  quantities, subtotals, and total in a consistent summary.
- Prefilled Customer information remains reviewable; Guest checkout clearly
  supports entering contact information without registration.
- Use the server-provided reservation deadline. Do not invent a duration in this
  design system or imply that refresh/retry extends the hold.
- Explain expired holds with a reselection action. After payment starts, reflect
  the server's rules on locked contents; visual controls cannot override them.
- Distinguish payment processing, confirmed booking, email-delivery problems,
  cancellation, and outstanding versus completed refunds. Unknown outcomes must
  not be styled as confirmed success or definitive failure.
- Show QR and human-readable booking reference together. QR artwork is an
  exception to decorative image cropping: preserve its quiet area and readability.
- Check-in feedback states success or a specific permitted failure explanation;
  duplicate/invalid scans must not look like a successful admission.

The display labels above are presentation conventions, not new persisted business
states. Eligibility, permissions, amounts, and final outcomes remain server-owned.

## 9. Feedback, accessibility, and motion

- Use semantic HTML, logical headings, landmarks, and meaningful image alternatives.
  Decorative icons/images are hidden from assistive technology.
- Every form control has an associated label; errors appear beside the field and
  are programmatically associated. Use text as well as color for required/errors.
- Keep keyboard focus visible. Proposed baseline: a 2 px focus outline with 2 px
  offset, using a contrasting separator where the control's surface requires it.
- Give icon-only controls accessible names. Do not make essential instructions
  available only through hover tooltips.
- Dialogs receive focus on opening, keep focus within a modal while open, and
  restore it on closing. Preserve input when validation fails.
- Provide accessible loading/result announcements without announcing every seat
  polling update or every timer second. Announce meaningful expiry/conflict events.
- Empty data and service failure use different messages. Offer retry only when
  safe; uncertain payment outcomes should be checked rather than blindly paid again.
- Confirm destructive/irreversible actions with specific Vietnamese labels and
  relevant consequences. A toast alone is insufficient for a blocking failure.
- Proposed touch-target baseline is 44 × 44 px. Respect reduced-motion preferences;
  keep optional transitions brief, approximately 150–200 ms, and avoid flashing.

WCAG AA contrast and keyboard usability are required by UI-04. Specific sizes,
motion durations, and interaction patterns here are proposed implementation
conventions; verify their actual behavior rather than assuming compliance.

## 10. Vietnamese content and formatting

Use Vietnamese with diacritics for user-facing copy. Keep messages concise and
actionable, with consistent terminology such as “Suất chiếu”, “Ghế”, “Mã đặt chỗ”,
and “Tổng cộng”. Use English for code identifiers, endpoint names, and JSON fields
as required by ARC-07. Do not translate an identifier by changing its stored value.

| Data | Convention | Example |
| --- | --- | --- |
| Currency | Shared `Intl.NumberFormat`, locale `vi-VN`, currency `VND` | `95.000 ₫` |
| Date | Shared `Intl.DateTimeFormat`, two-digit day/month and numeric year | `20/12/2026` |
| Time | Shared `Intl.DateTimeFormat`, 24-hour clock | `19:30` |
| Display time zone | Explicit `Asia/Ho_Chi_Minh` for timestamp formatting | Same showtime across browser time zones |
| Reservation countdown | Derived from authoritative deadline and server-time information | Label remaining time and announce expiry |

Formatter output may contain locale spacing characters; do not manually build
prices by concatenating separators or currency symbols. Format timestamps using
the configured time zone, not the viewer's implicit browser zone. Date-only input
semantics must be handled consistently with API contracts.

Mask personal information according to the authorized server response on booking
lookup. UI copy must not expose raw tokens, stack traces, or internal errors.

## 11. Tailwind and shadcn/ui conventions

Use the required Tailwind CSS 4 and locally owned, reusable shadcn/ui components.
Centralize semantic CSS variables and map them to shared component/theme values.
Use token names such as `background`, `foreground`, `primary`, `muted`, `border`,
`input`, `ring`, and `destructive` consistently across components.

- Define spacing, type, radius, responsive thresholds, and feedback pairs in one
  shared theme rather than scattering arbitrary values across screens.
- Wrap common component variants centrally; use semantic variants instead of
  duplicating action-specific class strings on every page.
- Build custom cinema controls with the same foundations and accessible behavior.
- Preserve component accessibility behavior while customizing appearance.
- Keep semantic status colors separate from button hierarchy and seat type styling.
- Use Flexbox/Grid and mobile-first responsive utilities for layout.
- The application/theme setup must use the actual Tailwind 4 and shadcn/ui
  integration conventions chosen during implementation; this document is not a
  generated configuration file or a claim that dependencies are installed.

## 12. Requirement traceability and acceptance checklist

| Requirement | Specification coverage |
| --- | --- |
| UI-01 — Hierarchy and consistency | Sections 2–7: prominent actions, typography, alignment, spacing and shared components |
| UI-02 — Feedback and confirmation | Sections 7–9: loading/error/success, duplicate-submission prevention, explicit destructive confirmation |
| UI-03 — Responsive layouts | Section 6: 360/768/1280 review widths and tablet operational layouts |
| UI-04 — Accessibility | Sections 3, 7–9: contrast, labels/errors, keyboard/focus behavior, image alternatives |
| UI-05 — Formatting | Section 10: shared Intl, Vietnamese dates/times, VND and explicit time zone |
| UI-06 — Reusable implementation | Sections 7 and 11: shared components and Tailwind/Flexbox/Grid conventions |
| ARC-07 — Language and locale | Sections 8 and 10: Vietnamese content, English identifiers, VND and time zone |
| FR-03–FR-04 — Seats | Section 8.1: visual seat types, availability, synchronization and selection feedback |
| SEC-08 — Data exposure | Section 10: protected lookup information and safe error copy |

Before accepting an implemented interface, verify:

- [ ] Customer layouts work at 360, 768, and 1280 px; operations work from tablet widths.
- [ ] Vietnamese text and diacritics remain readable with long labels and text scaling.
- [ ] Actual text, controls, hover/focus and semantic message pairs meet required contrast.
- [ ] Primary journeys and seat selection work with a keyboard and visible focus.
- [ ] Inputs have labels and associated errors; overlays manage and restore focus.
- [ ] Loading, empty, error, success, selected and disabled states are represented.
- [ ] Seat type/availability remain understandable without color alone.
- [ ] Summary/timer/result displays reflect authoritative server data.
- [ ] Currency/date/time formatting is consistent across browser time zones.
- [ ] Shared components use the central tokens and documented variants.

These are future implementation acceptance checks, not completed test results.
Brand/logo selection and any alternative/dark palette remain open visual decisions.
No upstream inconsistency requiring a document change was identified for this
baseline; proposed visual choices remain distinguishable from required behavior.
