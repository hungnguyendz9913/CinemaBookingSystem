## Context

#32 / T-032-04 covers SCR-ADM-01–04 in UC-16 (BP-01). Develop against §5.1 fixtures alongside T-032-01/02. Integrate their Core routes before acceptance and link persisted rooms to T-032-05.

## Goals / Non-Goals

Manage venues in the Admin UI using ADM-01–08 under doc/api-design.md §§2, 5.1 and 11.3. Scheduling and customer checkout remain outside this change.

## Decisions

Reuse OpsAdminShell, protected routes, shared UI and authenticated requests per doc/system-architecture.md §7.3 and authorization-and-navigation-shells. Follow UF-08, doc/ui-states.md OPERATIONS and doc/design-system.md §9.

Use the existing /admin/cinemas sidebar entry, nested rooms routes and new/edit forms from doc/screen-specification.md. Preserve query and page context. Verify the stored room parent against the URL and keep field errors adjacent.

## Risks / Trade-offs

Stale list data can conceal a conflict. Refresh after confirmed mutations and preserve the form on 409. Show effective readiness separately from archive status.

## Verification

Use Vitest for form and state logic, React Testing Library for every scenario and Playwright on Compose for the complete Admin journey and denied access. Core integration tests belong to T-032-01/02. Apply doc/requirement.md §§5–7 and doc/system-architecture.md §§9.4 and 10.3.
