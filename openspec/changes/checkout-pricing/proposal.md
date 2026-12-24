## Why

Issue #41 (DEV-04-02, epic #30) connects the hold from #40 to a reviewed booking for UC-11. Guests and Customers need a price they can verify before payment. FR-04/05/06/13 and BR-21–24, BR-73/74, BR-81–84 and BR-108 govern that boundary.

## What Changes

- Implement BKG-03 through BKG-06 and wire the #34 resolver into BKG-01.
- Add SCR-BKG-02 and SCR-BKG-03 with optional concessions, contact validation and a read-only lock.
- Store concession snapshots and the confirmation replay in Core. Preserve the original deadline.

## Capabilities

### New Capabilities

- `checkout-pricing` covers owner reads, repricing, review and lock.

### Modified Capabilities

No change to the existing hold contract.

## Impact

Core, shared Zod schemas, REST documentation and the public React shell change. Payment execution, tickets, lookup and cancellation remain separate issues.
