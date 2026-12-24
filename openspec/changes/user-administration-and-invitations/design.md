# Design

## Context

This contract was approved for T-039-01 on 2026-12-24. [API design §§1 and 9](../../../doc/api-design.md) reserves administrative provisioning for a separate contract. The merged #20 foundation supplies live session checks, Customer verification, encrypted outbox and Notification intake. The current verification service authorizes Customer proofs only, and Notification validates a strict `email_verification` payload. Venue operations ADM-01/03 already provide cluster status and display data. Issue #43 supplies the shared notification boundary, the multi-template job schema, the Core relay and the Notification renderer registry.

FR-16, UC-21 and the System administration section of actor-analysis.md authorize system-wide Admin management. The role cardinality in domain-model.md and users/account_tokens constraints in database-design.md §2.2 govern scope. Architecture §§4, 5.2–5.4 and 6.1 and AD-01/03/04/06/10 govern ownership, transport, proof handling and shared schemas.

## Goals / Non-Goals

- Add only the Admin operations needed by SCR-ADM-13/14 and reuse the inherited activation request and Notification transport.
- Keep account and invitation state authoritative in Core, and mail acceptance and delivery in Notification.
- Leave Customer profile, Google Sign-In, operator bootstrap, dynamic permissions and browser-facing mail delivery tracking outside the change.

## Decisions

### Admin API in api-design.md §5.5

Paths are relative to `/api/v1`. Use the common contract in api-design.md §2 for identifiers, errors, pagination, PATCH semantics and idempotency. Every operation requires an authenticated Admin with a live session and returns `Cache-Control: no-store`. Admin access spans all Cinema Clusters. Filters narrow results, and never grant scope. Guests receive `401`. Other authenticated roles receive `403 AUTH_FORBIDDEN`. Apply authorization before account lookup, writes or replay. For private responses and logs follow SEC-08.

~~~text
UserRole = enum(customer, staff, manager, admin)
StaffRole = enum(staff, manager)
UserStatus = enum(pending, active, locked)
InvitationSummary = {status: enum(pending, expired), expiresAt: Instant}
AdminUser = {id: Id, fullName: string, email: string, role: UserRole,
             cinemaClusterId: Nullable<Id>, status: UserStatus,
             emailVerified: boolean, invitation: Nullable<InvitationSummary>}
InviteUser = {fullName: string, email: string, role: StaffRole, cinemaClusterId: Id}
AdminUserPatch = {fullName?: string, role?: UserRole,
                  cinemaClusterId?: Nullable<Id>, isLocked?: boolean}
~~~

| ID | Method and path | Request | Success |
| --- | --- | --- | --- |
| `ADM-25` | `GET /admin/users` | Page, optional `q: string`, `role: UserRole`, `cinemaClusterId: Id`, `status: UserStatus` | `200 Page<AdminUser>` |
| `ADM-26` | `GET /admin/users/{userId}` | Path ID | `200 AdminUser` |
| `ADM-27` | `POST /admin/users/invitations` | Key and `InviteUser` | `201 AdminUser` with pending invitation |
| `ADM-28` | `POST /admin/users/{userId}/invitations/resend` | Key and empty JSON object | `202 AdminUser` with replacement invitation accepted for delivery |
| `ADM-29` | `PATCH /admin/users/{userId}` | Key and `AdminUserPatch` | `200 AdminUser` reflecting the committed account |

**Reads and examples.** Combine filters with AND. The trimmed 1–100 character `q` is a case-insensitive substring of `fullName` or normalized `email`. Sort by lowercased `fullName`, then ID ascending. A valid cluster filter with no accounts returns an empty page, and may retrieve accounts still assigned to archived clusters. Example query `?q=linh&role=staff&status=pending&page=1&pageSize=20`. In the following examples, `userId` and `clusterId` represent fixture UUIDs.

~~~json
{"items":[{"id":"userId","fullName":"Nguyễn An","email":"an@example.test","role":"staff","cinemaClusterId":"clusterId","status":"pending","emailVerified":false,"invitation":{"status":"pending","expiresAt":"2026-12-25T10:00:00Z"}}],"page":1,"pageSize":20,"totalItems":1}
~~~

Detail returns the same object as an item from the list. Derive status with priority `locked`, then `active` for verified email, then `pending` for unverified email. For the invitation summary, use the current unused, unrevoked operational proof for an unlocked pending Staff/Manager. At `now >= expiresAt`, use `expired` if retained under the established proof cleanup policy. Return `null` if there is no such record. A pending account can request resend even if proof cleanup has removed an expired record. The summary conveys proof lifetime and has no SMTP delivery state.

**Writes and examples.** Invitation request `{"fullName":"Nguyễn An","email":"an@example.test","role":"staff","cinemaClusterId":"clusterId"}` returns the example list item with `201`. Resend `{}` returns that account with a fresh expiry and `202`. Role/cluster edit `{"role":"manager","cinemaClusterId":"clusterId"}` returns the committed Manager account with `200`. For each write send JSON and an `Idempotency-Key` under §2.1. Use `Location: /api/v1/admin/users/{userId}` on creation.

- Reuse #20 name and email validation, including a trimmed full name of 2–150 characters without control characters and normalized, valid email of up to 255 characters. Reject extra fields and empty PATCH bodies. Edit allowlist is full name, role, cluster and lock flag. Reject changes to email, credentials and verification flags.
- Validate the final role/cluster tuple after merging with the stored record. Staff and Manager require one cluster. Customer and Admin require explicit `null` to clear a previously assigned cluster when moving to either role. New operational role or cluster assignments require an active cluster. Existing assignments to an archived cluster retain their scope under BR-106. Reject an operational role for a verified account without a local password, consistent with database-design.md §2.2.
- Account edit guards. Existing activated accounts may change between the four approved roles when credential and cluster checks pass. Pending Staff/Managers may change between those two roles. Other pending accounts keep their current role and provisioning flow. Reject changing your own role, cluster or lock state and reject a security edit that would remove the last verified, unlocked Admin. A name-only edit, or a write that leaves security fields equal to their current values, does not revoke sessions. An effective role, cluster or lock toggle increments session version and revokes all refresh families.
- Pending-account transitions. For an unlocked pending Staff/Manager, a role or cluster change commits with a replacement under BR-101. The replacement uses the same issuance budget as invite and resend. If that budget is exhausted, return `429` before altering the assignment. A lock revokes unused operational proofs and suppresses pending unsent deliveries. Unlocking allows an explicit resend. Reject reassignment while locked or bundled with a lock toggle on a pending operational account. For a retained assignment in a cluster archived after issuance, resend and activation continue under BR-106.

| HTTP result | Trigger |
| --- | --- |
| `400 BAD_REQUEST` | Malformed JSON or incorrect content type under the common perimeter |
| `401`, `403` | Inherited #20 access-token/session errors or `AUTH_FORBIDDEN` |
| `404 RESOURCE_NOT_FOUND` | Valid target user ID with no record, on detail, resend or edit |
| `409 CONFLICT` | Duplicate normalized address, account ineligible for resend, invalid stored-state transition, self security edit, or attempted removal of the final eligible Admin |
| `409 OPERATION_PENDING`, `409 IDEMPOTENCY_CONFLICT` | Same scoped key still running, or same key with a different canonical input under §2.1 |
| `413` | Request exceeds the common perimeter body limit |
| `422 VALIDATION_ERROR` | Invalid param, field, query, key, role/cluster tuple, missing/inactive cluster for a new assignment or required local credential absent. Use safe field details. |
| `429 RATE_LIMIT_EXCEEDED` | Issuance cooldown, rolling budget or IP limit with `Retry-After` |
| `500` | Sanitized error. Client refetches or retries with the same key if outcome is uncertain. |

### Proof and notification extensions for api-design.md §§4 and 7.2

Keep inherited `verifyEmailAndSetPassword` on `POST /auth/verify-email`. Request remains `{token: string, password: string}` and successful `200` remains `{message: string}`. Use SCR-AUTH-03 at the configured SPA origin with `/verify-email#token=<proof>`. Clear the fragment into memory before submitting. No activation on page load. Use the #20 8–72 UTF-8 byte password constraints and identity checks. A valid operational proof must match its pending, unlocked Staff/Manager account. Read role and scope from Core under lock. Unknown, expired, used, revoked or ineligible proof uses the inherited `400 AUTH_VERIFICATION_INVALID`. Password validation retains `422` without consuming proof. Use the existing IP limit and `429` response. Activation never issues session credentials. Keep public registration and resend on the Customer path.

Use existing S2S-06 with the additive `operational_invitation` template and Core outbox event `operational_invitation.requested`. Existing §7.2 notification envelope and S2S authentication apply. The new variant requires a non-null `userId` and the following strict payload.

~~~text
OperationalInvitationData = {fullName: string, activationUrl: string, expiresInHours: 24}
OperationalInvitationJob = {deliveryId: Id, templateType: "operational_invitation",
                            recipientEmail: string, userId: Id, sendBefore: Instant,
                            data: OperationalInvitationData}
~~~

Allow only the configured origin, `/verify-email`, a nonempty `#token=` proof and no query string or URL user information. Match `sendBefore` to the Core proof expiry. Preserve existing validation, error envelope, `202 {deliveryId,status:"queued"}`, scopes and caller authentication. Apply Notification's existing malformed/invalid input responses, `401` invalid credentials, `403` scope mismatch and `409` conflicting payload digest under the same delivery ID. Intake deduplicates by sender service and delivery ID. Retry with original IDs and fresh transport credentials. SMTP retries reuse the same proof and delivery ID. Preserve expiry, retry and encrypted payload cleanup under Architecture §5.4 and DEC-10. S2S-07, where available, needs no invitation-specific response fields. Queue acceptance means the delivery was durably enqueued. A message already in transit may arrive after supersession, and its old proof remains unusable.

Extend #43's existing S2S-06 request union and renderer registry with the invitation variant. Core stores new invitations in the shared encrypted `{recipientEmail, data}` format. The relay also accepts legacy #20 verification rows and earlier invitation rows with a top-level proof URL. Preserve the existing ticket, confirmation and credential notification behavior, canonical replay digests and S2S-07 status responses.

### Transaction, data and UI design

- Core owns users, proofs, refresh families and outbox under Architecture §4. Serialize activation, resend and update on the target user and check active-cluster eligibility transactionally with cluster status changes. Serialize edits that can change the number of eligible Admins. Bind a proof to the current assignment by revoking it in the same transaction as any security edit that makes it stale.
- Implement command replay scoped by Admin ID, operation and target. Compare canonical validated input and store the original response metadata without proof, session data or duplicated email payload in logs. Retain receipts for 24 hours and expire them per §2.1. Check replay before issuance budgets. Retain durable issuance history for the BR-98 window, serialize checks per normalized email, and apply IP controls before generating a new proof. Define active boundary as issuance at least 60 seconds after the previous send and fewer than five sends in the preceding rolling hour.
- Use one transaction for account create/edit, refresh revocation and version bump when applicable, proof issuance/revocation, pending outbox supersession and the replay receipt. Refresh and password sign-in must synchronize with the user mutation so no refresh family for the old scope survives. Reuse existing role, email uniqueness and cluster foreign key constraints. Add only migration pieces required by replay, filter performance, invitation outbox/template compatibility or updated reason constraints. Use existing seed conventions for local/test Staff and Manager fixtures, including two clusters for scope testing. Preserve existing account and booking data.
- Reuse the Admin shell, existing list and form patterns, shared validation and TanStack Query invalidation after confirmed writes. Load cluster choices via ADM-01 with `status=active`, and existing assignments via the existing venue data from ADM-01/03. Changed filters reset pagination. SCR-ADM-13/14 follow UF-08 and COMMON/OPERATIONS-01/02/04/07, covering loading, empty, invalid, saving, success, failure and ambiguous outcome states. Render Vietnamese UI at 768 and 1280 px for Admin, and verify shared SCR-AUTH-03 at 360, 768 and 1280 px per requirement.md §9 and ui-prototype.md §4. Resending refreshes invitation metadata and keeps any unsaved account edits. Use the existing fragment flow and generic recovery copy in AUTH-03/04/05. The target uses AUTH-08 when its session ends. Match the issue-linked prototype subject to the DEC-04 behavior updates already recorded in ui-prototype.md §7.

## Risks / Trade-offs

- BR-101 directs reissue on a pending role or scope change. Architecture §6.1, SCR-ADM-14 and OPERATIONS-07 describe possible or Admin-initiated reissue. The approved ADM-29 contract issues the replacement atomically and returns `429` without altering the account when the issuance budget is exhausted. The differing descriptions in the upstream screen and architecture remain recorded here.
- The scope of existing account edits is described as “permitted” in UC-21 and #39. The approved field allowlist, pending-role restrictions, self-edit and final-Admin guards and lock/unlock behavior make these limits explicit in the API.
- Notification status and template support can differ across deployed revisions. Confirm the S2S variant and rollout with #43, before Core sends production invitation jobs.

## Migration Plan

1. Review the five new Admin operations and the inherited verification and Notification extensions. Record approval in T-039-01 and sync api-design.md scope, screen matrix, operation and error descriptions, §7.2 template inventory, examples and totals with the approved OpenSpec deltas. Proposed browser Admin count is 29 and Core subtotal is 53. Overall HTTP inventory rises to 61. Existing verification stays among the inherited #20 operations, and S2S-06 adds a variant without increasing the route count.
2. Deploy additive migrations and Notification support first. Then deploy Core issuance and activation, and finally the Admin SPA screens.
3. For rollback, stop new invitation issuance first. Keep activation and Notification compatibility until previously issued links expire or are consumed. Preserve durable account and audit state and coordinate cleanup of any undeliverable invitations.

## Verification

Use requirement.md §§5–7 and Architecture §§7.1, 9.4 and 10.3. Unit tests cover at least eight cases per changed module. Integration tests use isolated Core and Notification databases, stub their peers and cover each main endpoint's success and error cases, one-use and concurrent operations, old access and refresh rejection, template compatibility and redaction. React Testing Library covers screens and the reused activation path. Playwright on Compose with Mailpit covers Admin invite/resend, invitee activation and sign-in, and a role/cluster or lock update ending the target session. Run the existing auth and notification regressions and verify generated OpenAPI against both services. See tasks.md for RED, GREEN and REFACTOR evidence requirements.
