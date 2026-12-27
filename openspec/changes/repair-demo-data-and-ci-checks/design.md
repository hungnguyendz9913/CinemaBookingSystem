# Design

## Seat inventory

`06_demo_showtime_inventory.js` runs after every other seed. Knex runs seeds in file name order. The booking fixtures add seats to the pinned layouts and insert booked rows with conflict-ignore, so filling inventory earlier would leave sold seats available. One `INSERT ... SELECT ... ON CONFLICT DO NOTHING` covers fresh and existing databases. It is limited to `DEMO_SHOWTIME_IDS`, because showtimes created through the application already have inventory and the reporting fixtures insert their own.

Only `draft` and `on_sale` showtimes that have not started are filled. Reports count every inventory row as capacity (BR-97), so filling past showtimes would change the occupancy of the reporting fixtures.

## Seed persistence

Demo clusters and rooms use `ON CONFLICT (id) DO NOTHING`, including `is_active`, so archiving also survives. `roles` keeps its merge because the application owns those rows.

## Movie page snapshot

`listPublicMovies` uses the repeatable-read, read-only transaction already used by cinema, room and report lists. Queries run in sequence on its connection. Filters, sorting and the empty-page result are unchanged.

## CI

`generate.js --check` compares in memory, ignores CRLF differences and never writes. It runs inside `check:openapi`, so local and CI checks match. `test:performance` runs unconditionally. It needs no k6 or live stack.
