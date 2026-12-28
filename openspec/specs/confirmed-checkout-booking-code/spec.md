# confirmed-checkout-booking-code Specification

## Purpose

Let authorized Guests and Customers retrieve and see the stored booking code on the confirmed checkout result under issue #97 R2.

## Requirements

### Requirement: Return the stored code in the authorized confirmed checkout read

Core SHALL expose `bookingCode` through `BKG-04` for a booking with authoritative status `confirmed`, under UC-03/04/12, BR-34/102, SEC-08 and API Design §§6.4 and 11.5.

#### Scenario: The Customer owner or Guest with a live matching grant reads a confirmed booking
- **WHEN** an authorized Customer owner or a Guest with a live checkout grant for that booking reads a confirmed booking through `BKG-04`
- **THEN** Core returns the booking's stored code in `bookingCode` on the read-specific `CheckoutBooking` response and retains `Cache-Control: no-store`
- **AND** the response omits QR payloads and keeps its existing ticket and email delivery projection

#### Scenario: An authorized checkout is pending, expired or cancelled
- **WHEN** an otherwise authorized `BKG-04` read returns a booking whose current status is pending, expired or cancelled
- **THEN** the response omits `bookingCode`

#### Scenario: The request lacks access to the booking
- **WHEN** the request has a missing or expired credential, a different Customer's session or a Guest grant for another booking
- **THEN** the existing authorization error applies and the response does not disclose the booking code

### Requirement: Show the authoritative code on the confirmed payment result

The Web application SHALL display the `BKG-04` booking code in `SCR-BKG-05` for an authorized confirmed booking under UC-12/13 and the checkout result rules in Screen Specification.

#### Scenario: Confirmation provides a code while ticket and email delivery are pending or available
- **WHEN** `BKG-04` reports `confirmed` and supplies `bookingCode`
- **THEN** the “Mã đặt chỗ” row renders the supplied value as text regardless of separately displayed ticket and email states
- **AND** a reload or recheck with valid access shows the same stored code without placing it in the URL

#### Scenario: A confirmed response does not yet provide the field
- **WHEN** an older compatible API response indicates a confirmed booking without `bookingCode`
- **THEN** the result shows the existing accessible unavailable state for the code while preserving the confirmed booking presentation

#### Scenario: The latest result is not confirmed or has lost access
- **WHEN** the authoritative read is pending, expired, cancelled or denied
- **THEN** the screen does not display a booking code from an attempt response, URL, or previously revealed checkout result
