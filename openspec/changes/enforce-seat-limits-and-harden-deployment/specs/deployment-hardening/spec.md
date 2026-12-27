## ADDED Requirements

### Requirement: SPA browser protection and compression

Web Nginx SHALL send a CSP, frame protection and `nosniff` on static responses and SHALL compress JS and CSS (SEC-08, PERF-02).

#### Scenario: Locations with their own headers
- **WHEN** a browser opens `/`, `/reset-password` or `/auth/google/callback`
- **THEN** the protection headers are present and existing cache and referrer policies are preserved.

#### Scenario: Proxied responses
- **WHEN** Core answers an API or SSR request through Nginx
- **THEN** the response carries only Core's policy.

#### Scenario: Compressed assets behind a proxy
- **WHEN** a client or upstream proxy accepting gzip requests a JS or CSS asset
- **THEN** Nginx returns it with gzip encoding and `Vary: Accept-Encoding`.

### Requirement: Client attribution behind trusted proxies

Core SHALL limit clients independently when `TRUST_PROXY_HOPS` matches the proxy chain and SHALL ignore client-supplied forwarding values (SEC-06, QAS-12).

#### Scenario: Two clients behind the edge proxy
- **WHEN** one client exhausts its limit while varying `X-Forwarded-For`
- **THEN** that client is limited and another client is not.

### Requirement: Safe internal error logs

Backend services SHALL log SQLSTATE and constraint identifiers for database failures and SHALL NOT log row values, credentials, authentication codes, tokens or personal data (SEC-09, OPS-02).

#### Scenario: Unique constraint failure
- **WHEN** an insert containing an email violates a unique constraint
- **THEN** the log contains the SQLSTATE and constraint name without the email, and the client receives the generic error.

### Requirement: Payment production credentials

Payment SHALL refuse to start in production with a known development credential and SHALL name the variable without its value (OPS-01, SEC-09).

#### Scenario: Development key in production
- **WHEN** `NODE_ENV=production` and a credential matches a development default in PEM or DER form
- **THEN** configuration parsing fails.

#### Scenario: Incomplete result relay in production
- **WHEN** `NODE_ENV=production` and a result relay setting is missing
- **THEN** configuration parsing fails and names the setting. Development remains valid without the relay.
