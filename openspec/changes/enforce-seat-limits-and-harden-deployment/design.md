# Design

## Decisions

1. **One shared rule.** `packages/shared` owns the limit and the count, as it does for isolated seats. Core counts slots from the inventory it has locked, so clients cannot understate a Couple. The check runs before any write inside the existing transaction, so a rejected replacement leaves the hold, version and deadline unchanged (BR-05–17, API design §6.3). It reuses `422 INVALID_SEAT_SELECTION`. Quotas, locking order, replay and expiry are unchanged. Accepted holds replay as before.
2. **Trust stays at one hop.** The VM Caddyfile sends `/api`, `/share` and `/ws` directly to Core. A default of two would be wrong there and spoofable in local Compose. The value remains configurable and documented per route.
3. **Headers by owner.** Static Nginx locations include one snippet because `add_header` is not inherited once a location declares its own. Proxied locations omit it so Core keeps one policy for API, SSR and Swagger. The CSP permits Cloudinary images and uploads. Same-origin `connect-src` covers `/ws`. Google sign-in is a top-level navigation. Inline styles stay allowed, matching Core. `upgrade-insecure-requests` is omitted because local Compose uses HTTP.
4. **Allowlisted error logs.** One serializer keeps SQLSTATE and schema identifiers and drops PostgreSQL messages, details and stack headers, which quote values. A code is logged only with database or system error evidence, because `code` can also be an OAuth or one-time code. Knex no longer interpolates bindings into messages.
5. **Payment credentials.** Keys are normalized before comparison so PEM and DER forms are both caught. Errors name variables and never values. Production requires the complete result relay, and the production overlay requires the matching values for both services. It stays optional elsewhere. Base Compose sets Payment to development, like the other services, because its image defaults to production.

## Test layers

| Behavior | Layers |
| --- | --- |
| Seat limit | Shared unit, Core integration on PostgreSQL, React component |
| Client attribution | Core integration with HTTP proxies, manual Caddy and Nginx containers |
| Headers and compression | Playwright on Compose |
| Logs and Payment configuration | Unit in each service, Core integration with a real constraint failure |
