# Spec Delta

## ADDED Requirements

### Requirement: Google OAuth sign-in synchronizes sessions across browser tabs without Web Storage
Per `EXT-04`, `BR-104`, `SEC-01`, `SEC-02`, and `AVS-04`, when a browser tab establishes a Customer session via `OAU-03` (`POST /api/v1/auth/google/callback`, `purpose = 'sign_in'`), Core SHALL issue a standard refresh token family and 15-minute access JWT, and the SPA SHALL apply and broadcast the session across sibling tabs using the same Web Lock and generation coordination as `POST /api/v1/auth/login` with zero Web Storage usage.

#### Scenario: Google sign-in in one tab updates sibling tabs and clears prior identity cache
- **WHEN** Tab A completes `OAU-03` (`purpose = 'sign_in'`) for Customer B while Tab B holds an unauthenticated state or a different account's cached views
- **THEN** Core issues a new refresh family cookie and 15-minute access JWT without revoking unrelated existing families, Tab A applies the session via coordinated login and broadcasts `SESSION_AUTHENTICATED`, Tab B clears private cached data if identity changed and synchronizes to Customer B, and both `localStorage` and `sessionStorage` remain empty
