## Why

Guests and Customers need to see current seat availability and reserve seats safely when several people choose the same showtime. DEV-04-01 builds on the seat inventory introduced by DEV-02-02 to deliver seat selection and reservation under FR-03–05 and UC-10.

## What Changes

- Deliver `SCR-BKG-01` for Guest and Customer selection of Regular, VIP and Couple units, with an accessible seat map, server-based hold timer and recovery from conflicts or connection loss.
- Implement Core's approved `BKG-01` seat snapshot and `BKG-02` hold creation and replacement, including Guest checkout bootstrap, ownership, concurrency, quotas and expiry.
- Publish committed availability changes over Core's `/ws` as `seatAvailabilityChanged`, with snapshot recovery and bounded REST polling under API design §6.5 and EXT-01.
- Integrate the authorized booking read (`BKG-04`) and the handoff to `SCR-BKG-02` through DEV-04-02. DEV-01-03 supplies shared price resolution for indicative seat prices. DEV-02-01 owns public discovery. Concessions, checkout pricing, payment and ticket issuance are outside DEV-04-01.

## Capabilities

### New Capabilities

- `seat-reservation-and-synchronization` covers authoritative public availability, authorized transactional holds, live seat updates and the seat selection screen.

### Modified Capabilities

## Impact

- Start the implementation branch from `feat/showtime-scheduling` at `956a058` (DEV-02-02, PR #52) and reuse its pinned layout, Core inventory and booking tables. Rebase onto `main` after the upstream PR merges and repeat integration verification. See [DEV-04-01 #40](https://github.com/hungnguyendz9913/CinemaBookingSystem/issues/40) and [PR #52](https://github.com/hungnguyendz9913/CinemaBookingSystem/pull/52).
- Core owns booking, expiry and synchronization in `core_db`. The SPA uses the approved contracts and existing shell and session conventions. See `doc/api-design.md` §§2, 6, 11.5 and 11.8, `doc/system-architecture.md` AD-02 and AD-05, `doc/business-rules.md` BR-01–17, BR-56, BR-61–63 and BR-85–88, and `doc/screen-specification.md` SCR-BKG-01.
- Approved contracts and seeded showtimes support development before all integrations land. Verify the actual pricing, booking-read and discovery handoffs before marking those checks complete.
