# Tasks

For every RED step, record the test names, exact commands and observed assertion failures before editing production code. A setup error does not count. Rerun the same tests in GREEN and record the actual results. Record regressions and commands in REFACTOR, and leave any blocked step open with its blocker. Test requirements follow requirement.md §7 and Architecture §10.3.

## 1. Contract review (T-039-01)

- [x] 1.1 Obtain team approval for ADM-25–29, the inherited `verifyEmailAndSetPassword` extension and the S2S-06 `operational_invitation` variant in design.md. Record the review reference and resolution for BR-101 replacement timing, rate limits, permitted security transitions and pending-account recovery.
  - Approval recorded in this session on 2026-12-24. The requester approved the draft, including automatic replacement within the existing issuance budget and the documented pending-account and security transitions.
- [x] 1.2 Publish the approved definitions in doc/api-design.md in sync with the OpenSpec deltas. Check examples, operation inventory, role matrix, issue #43 ownership and endpoint totals against the approved review. Run `openspec validate user-administration-and-invitations --strict` before implementing.
  - Published in api-design.md §§3, 4.3, 5.5, 7.2 and 8. Strict validation passed.

## 2. User list and detail (T-039-02)

- [ ] 2.1 RED. Add Vitest query/DTO tests, Core Supertest cases for filtered/paged reads, valid and missing detail, unknown filters, all role guards and safe response fields, plus React Testing Library checks for list and detail access, loading, empty and recovery states. Run and record failures.
- [ ] 2.2 GREEN. Implement ADM-25/26, shared validation, React routes in the existing Admin shell, list/detail states and documented response allowlists. Generate Core OpenAPI for these operations and rerun 2.1.
- [ ] 2.3 REFACTOR. Rerun Core unit and isolated integration suites and Web tests after cleanup. Check deterministic sort, isolation and generated OpenAPI. Record results.

## 3. Invitation delivery compatibility (T-039-03)

- [ ] 3.1 RED. Add unit tests for the invitation variant, safe link, expiry and escaping. Add Notification Supertest tests for valid intake, duplicate delivery, conflicting payload, caller authentication, invalid template input and existing verification compatibility. Run and record failures.
- [ ] 3.2 GREEN. Extend S2S-06 validation and rendering with `operational_invitation` under the existing S2S, SMTP and payload cleanup guarantees. Generate Notification OpenAPI and rerun 3.1.
- [ ] 3.3 REFACTOR. Rerun Notification unit and isolated integration suites and verify generated OpenAPI and unchanged verification delivery behavior. Record results.

## 4. Invitation, resend and activation (T-039-03)

- [ ] 4.1 RED. Add Vitest policy tests, Core Supertest cases for invite and resend success, duplicate email, inactive cluster, invalid roles, rate boundaries, idempotent/concurrent writes and activation versus resend. Include valid and expired proof redemption, wrong password input, old proof invalidation, Customer resend isolation and sign-in with the assigned role/cluster. Add React Testing Library invitation, resend and activation recovery cases and a Compose/Mailpit Playwright journey from Admin invite through invitee sign-in. Run and record failures.
- [ ] 4.2 GREEN. Implement ADM-27/28 and the verification extension, including durable issuance history, atomic Core outbox `operational_invitation.requested` and needed replay migrations. Integrate the Admin form with ADM-01/03 and reuse SCR-AUTH-03. Generate Core OpenAPI and rerun 4.1.
- [ ] 4.3 REFACTOR. Rerun Core unit and isolated integration suites, Web tests, and the Playwright invitation journey alongside authentication regressions. Verify migrations and local/test fixtures on the isolated stack. Record results.

## 5. Account updates and revocation (T-039-04)

- [ ] 5.1 RED. Add Vitest account transition tests, Core Supertest coverage for safe name edits, authorized role/cluster/lock changes, invalid combinations, final-Admin and self-edit guards, pending proof replacement and rate failures, and old token and refresh-family rejection. Exercise concurrency with activation, refresh and another Admin update. Add React Testing Library assignment, warning and validation tests, and Playwright coverage for a session ending after an Admin edit. Run and record failures.
- [ ] 5.2 GREEN. Implement ADM-29, role and cluster guards, atomic revocation and pending invitation behavior approved in 1.1, and SCR-ADM-14 feedback. Generate Core OpenAPI and rerun 5.1.
- [ ] 5.3 REFACTOR. Rerun the affected Core, Web and Playwright suites, including existing Admin permissions and authentication coverage. Record results and verify the contract and migration as part of the feature.

## 6. Integrated verification

- [ ] 6.1 Verify shared Core, Notification and Web behavior with `pnpm test`, `pnpm run test:integration core`, `pnpm run test:integration notification` and `pnpm run test:e2e`. Check Admin at 768 and 1280 px and activation at 360, 768 and 1280 px.
- [ ] 6.2 Verify lint, typecheck, build, security and coverage gates required by CI. Regenerate and lint Core and Notification OpenAPI using their workspace scripts and check the generated exit status and diff against the approved contracts. Record the CI evidence and any blocked checks.
