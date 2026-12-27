## ADDED Requirements

### Requirement: One snapshot per movie page
`PUB-01` SHALL read its total, page, genres and upcoming showtimes from one database snapshot. Filtering, sorting and empty pages SHALL be unchanged.

#### Scenario: Movie archived between reads
- **WHEN** another connection archives a movie after the count and before the page is read
- **THEN** the response contains the total and items from before the change, and the next request contains both from after it.
