## Context

#32 / T-032-05 covers SCR-ADM-05 in UC-16 (BP-01). Develop with §5.1 fixtures alongside T-032-03. Use the T-032-04 room link and real T-032-03 publication for acceptance.

## Goals / Non-Goals

Edit seat maps in the Admin UI using ADM-09/10 under doc/api-design.md §§2, 5.1 and 11.3. Scheduling and customer checkout remain outside this change.

## Decisions

Reuse OpsAdminShell, protected routes, shared UI and authenticated requests per doc/system-architecture.md §7.3 and authorization-and-navigation-shells. Follow UF-08, doc/ui-states.md OPERATIONS and doc/design-system.md §9.

Keep the loaded layout separate from the editable draft. Offer keyboard alternatives to pointer actions and announce paired slots. Bind the intent key to the submitted snapshot and retain it through uncertain responses.

## Risks / Trade-offs

A stale editor can discard another publication. Explain the conflict, preserve local edits and require explicit reload before publishing against the new version.

## Verification

Use Vitest for form and state logic, React Testing Library for every scenario and Playwright on Compose for the complete Admin journey and denied access. Core integration tests belong to T-032-03. Apply doc/requirement.md §§5–7 and doc/system-architecture.md §§9.4 and 10.3.
