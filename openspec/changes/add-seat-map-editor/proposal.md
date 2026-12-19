## Why

Admin needs a keyboard-accessible editor for arranging seats and reviewing publication conflicts. This covers #32 (T-032-05) under #27, doc/requirement.md FR-11 and doc/use-cases.md UC-16.

## What Changes

- Load and edit a room layout.
- Validate seat geometry and discard changes.
- Publish safely and recover from conflicts.
- Connect the Admin UI to ADM-09/10 for SCR-ADM-05 under doc/api-design.md §5.1 and doc/business-rules.md BR-01/07/15/87/88/107.

## Capabilities

### New Capabilities

- `seat-map-editor`: Edit seat maps in the Admin UI.

### Modified Capabilities

## Impact

Develop with §5.1 fixtures alongside T-032-03. Use the T-032-04 room link and real T-032-03 publication for acceptance. Reuse #20 authorization and #21 CI. Scope ends at venue configuration. Scheduling, customer reservations, pricing and payment belong to separate issues.
