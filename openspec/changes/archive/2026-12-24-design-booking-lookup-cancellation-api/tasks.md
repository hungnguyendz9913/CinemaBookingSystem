## 1. Resolve contract decisions

- [x] 1.1 Verify the operation inventory against `BKG-04`, `S2S-03/04/05/06`, the #43 ticket capabilities and `SCR-BKG-06/07/08`. Record the reused fields and operations alongside the new contracts.
  - Verified that `BKG-01..08` are already assigned, `BKG-04` carries ticket availability/count/email status, #43 persists the ticket QR and provides the presentation components, and `S2S-03/04/05/06` already cover the reuse boundaries recorded in the design.
- [x] 1.2 Review the access matrix for unauthenticated lookup, Customer ownership, Guest OTP access and live Guest checkout grants. Record the selected Guest QR path, the rules for multiple supplied credentials and the separate OTP requirement for Guest cancellation.
  - Selected the matching live checkout grant for detail and valid QR only on a confirmed Guest booking. The code path and Guest cancellation require OTP. Recorded against FR-06/08/09, SEC-03/08 and BR-102. Team approval remains in 3.2.

## 2. Write the reviewable API supplement

- [x] 2.1 Draft the summary, OTP issuance and OTP verification contracts in `doc/api-design.md`. Cover methods, paths, strict request/response schemas, safe errors, redaction, `Cache-Control`, throttling and BR-103 expiry and resend boundaries. Confirm the `booking_lookup_otp` envelope, deduplication identity and send deadline.
- [x] 2.2 Draft authorized detail and whole-booking cancellation contracts. Include the masked detail and QR matrix, cancellation response, replay and conflicting-key outcomes, G-07 rechecks, shared lock order, and the representation of pending and verified refund via `S2S-03/04/05`.
  - Drafted API Design §§6.6 and 11.9 with the selected access rule from 1.2.

## 3. Verify, approve and hand off

- [x] 3.1 Check the endpoint inventory and schema examples against the approved API Design structure and FR-06/08/09, BR-36–42, BR-102/103 and DEC-10. Trace positive and negative examples to the OpenSpec scenarios, including stale and cross-booking grants, replay, cancellation versus check-in and uncertain refund.
  - Parsed all nine JSON examples with Node and checked identifier binding, OTP expiry, public summary fields, Couple ticket cardinality, locked totals and refund state. Reviewed the negative examples and state guards against the listed OpenSpec scenarios.
- [x] 3.2 Obtain and record team approval of the contract supplement and Guest QR decision. Reflect the approved outcomes in the design and spec before downstream implementation uses the contracts.
  - Recorded team approval as confirmed by the user in the change discussion. API Design §§6.6 and 11.9, design and spec reflect the approved Guest QR decision.
- [x] 3.3 Run `openspec validate design-booking-lookup-cancellation-api --strict` and verify the handoff to `T-044-02` through `T-044-06`. Record the downstream unit, integration, component and E2E checks. Verify this change's diff is documentation-only.
  - Strict validation passed. The design maps all five downstream changes to their approved contracts and QA scenarios. The working diff contains only the API document and OpenSpec artifacts.
  - After the approved screen audit, verified all ten JSON examples with Node, including the unchanged public summary, both authorized detail states, the retained total and QR omission after cancellation. `openspec validate --strict` and `git diff --check` passed. The design records the acceptance criteria for summary, OTP, detail refresh, cancellation confirmation and refund display under T-044-05/06.
