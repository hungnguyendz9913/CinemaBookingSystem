## Why

The review screen links to payment after Core locks the quote, but the web router has no payment or result page. Guest and Customer need to finish UC-12 and recover after an interrupted payment without paying twice ([#42, T-042-05](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/42), FR-07, UF-06).

## What Changes

- Add SCR-BKG-04 at `/checkout/:bookingId/payment` with the locked VND amount, original hold deadline, read-only order and one explicitly simulated payment action.
- Add SCR-BKG-05 at `/checkout/:bookingId/result` with verified booking and attempt states, recheck, conditional retry, previous reversals/refunds and a handoff to issued tickets when available.
- Match the two supplied Vietnamese screen references at 1280 px and adapt them at 768 and 360 px. Cover direct entry, reload, Back, unavailable data and loss of authorization as part of both routes.

## Capabilities

### New Capabilities

- `payment-checkout-ui` — Guest and Customer payment initiation, recovery and presentation of Core's booking result.

### Modified Capabilities

None.

## Impact

Implementation is in `apps/web` and browser journey tests in `e2e`. The SPA consumes Core BKG-04/07/08 under AD-01. The four archived payment changes own processing, attempts, reconciliation and compensation. No service, schema, migration or provider extension is proposed.

Issue #41 supplies locked checkout. DEV-04-04 (#43) owns ticket issuance, email state production and ticket delivery. This change displays available Core projections. The reference image's customer-facing booking code needs an approved read field before it can be displayed. See `doc/api-design.md` §§6.1–6.2, 11 (BKG-04/07/08), `doc/screen-specification.md` SCR-BKG-04/05, and `doc/ui-states.md` PAYMENT-01..12.
