# electronic-ticket-presentation Specification

## Purpose

Defines the `SCR-BKG-05` ticket and email delivery status presentation inside the shared booking result screen and the reusable `SCR-BKG-07` electronic ticket and QR presentation components under `FR-08`, `UC-13`, `UF-06`, and `DEC-07`.

## Requirements

### Requirement: Display independent ticket issuance and email delivery status on SCR-BKG-05

The booking result screen (`SCR-BKG-05`, `/checkout/:bookingId/result`) SHALL display Core-verified ticket availability, issued ticket count, and email delivery status separately from booking and payment state without rendering QR codes or duplicating the `DEV-04-03` result shell (`FR-08`, `BR-66`, `BOOKING-04/05`, `PAYMENT-07`, Screen Specification `SCR-BKG-05`).

#### Scenario: Confirmed booking displays ticket count and email delivery progression
- **WHEN** `BKG-04` reports a confirmed booking with `tickets.available = true`, `tickets.count > 0`, and `emailStatus` of `not_queued`, `queued`, `submitted`, or `unknown`
- **THEN** `SCR-BKG-05` displays the issued ticket status and count alongside the Vietnamese email delivery label, keeps `Xem vé điện tử & Mã QR` linked only when the detail route is registered, offers bounded status recheck while delivery is pending or unknown, and never renders a QR code on `SCR-BKG-05`

#### Scenario: Email delivery failure reassures that issued tickets remain valid
- **WHEN** `BKG-04` reports `status = "confirmed"`, `tickets.available = true`, and `tickets.emailStatus = "failed"`
- **THEN** `SCR-BKG-05` displays `Gửi email thất bại` alongside an independent `BOOKING-05` notice confirming that the booking and issued tickets remain valid and viewable on the ticket detail page, with no unapproved resend or export action

#### Scenario: Unconfirmed booking shows no issued ticket or QR claim
- **WHEN** `BKG-04` reports `pending`, `expired`, or `tickets.available = false`
- **THEN** `SCR-BKG-05` does not claim tickets are issued and does not offer an active QR ticket link

### Requirement: Provide reusable electronic ticket and QR presentation components for SCR-BKG-07

The web frontend SHALL provide reusable, Vietnamese, responsive (`1280` / `768` / `360`) electronic ticket presentation components for `DEV-04-05` to mount inside `SCR-BKG-07` (`/bookings/:bookingId`) without creating a duplicate `/bookings/:bookingId` route (`FR-08`, `BR-29/46/66`, `DEC-07`, Screen Specification `SCR-BKG-07`, UI Prototype `§7`).

#### Scenario: Authorized valid single and Couple tickets render scannable QR codes with quiet zones
- **WHEN** the electronic ticket section receives authorized confirmed booking details containing `valid` Regular, VIP, and Couple tickets
- **THEN** it renders one ticket card per ticket — displaying **1 QR code** for each Couple pair alongside both seat labels — with a high-contrast QR quiet zone, an accessible label, a human-readable ticket identifier alternative, localized showtime details (`DD/MM/YYYY`, 24-hour time), and Vietnamese ticket status badge

#### Scenario: Checked-in, cancelled, and unauthorized states protect QR presentation
- **WHEN** a ticket has status `checked_in`, a ticket or booking is `cancelled` (`BOOKING-08`), or booking authorization is missing or expired (`BOOKING-13`)
- **THEN** `checked_in` tickets clearly indicate prior admission, `cancelled` tickets hide or visibly invalidate the QR code so it cannot appear usable for admission, and unauthorized states suppress all QR codes while providing safe recovery navigation to `/booking-lookup`

#### Scenario: Loading, empty, error, and email-failure states render clean recovery feedback
- **WHEN** the electronic ticket section is loading, receives zero issued tickets, encounters a fetch error, or displays `emailStatus = "failed"` on valid tickets (`BOOKING-05`)
- **THEN** it renders an accessible loading skeleton, an empty-state explanation, an error alert with a retry action (`>= 44×44 px` touch target), or an independent email-failure notice that preserves valid QR display, with zero unapproved resend or download/export buttons
